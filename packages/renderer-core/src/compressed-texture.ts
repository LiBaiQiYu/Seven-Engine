import {
  type CapabilityProfile,
  type CandidateSpec,
  type SelectionLedger,
  selectBestCandidate,
} from './candidate-selector';
import type { CompressedTextureFormat, TextureFormat } from './handles';

export const COMPRESSED_TEXTURE_CAPABILITY: Readonly<Record<CompressedTextureFormat, string>> = {
  bc7: 'texture-compression-bc',
  'astc-4x4': 'texture-compression-astc',
  'etc2-rgba8': 'texture-compression-etc2',
};

export function isCompressedTextureFormat(
  format: TextureFormat | undefined,
): format is CompressedTextureFormat {
  return format === 'bc7' || format === 'astc-4x4' || format === 'etc2-rgba8';
}

/** Block size in bytes for 4x4 compressed formats (BC7, ASTC 4x4, and ETC2 RGBA8 are all 16 B/block). */
export function compressedBlockBytes(format: CompressedTextureFormat): number {
  switch (format) {
    case 'bc7':
    case 'astc-4x4':
    case 'etc2-rgba8':
      return 16;
  }
}

/** Required tightly-packed byte length for a 2D compressed mip level. */
export function compressedTextureByteLength(
  format: CompressedTextureFormat,
  width: number,
  height: number,
): number {
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  return blocksX * blocksY * compressedBlockBytes(format);
}

/**
 * Encode a 4x4 solid RGBA8 block into a valid 16-byte BC7 Mode 6 block.
 * Mode 6 uses 7-bit endpoints + 1-bit p-bit (exact 8-bit reconstruction when channels share LSB).
 */
export function encodeSolidBc7Block(
  r: number,
  g: number,
  b: number,
  a: number = 255,
  out: Uint8Array = new Uint8Array(16),
  offset: number = 0,
): Uint8Array {
  // Use even values (pBit = 0) or odd values (pBit = 1) via shared LSB from red channel for exact match.
  const pBit = r & 1;
  const r7 = (r >>> 1) & 0x7f;
  const g7 = (g >>> 1) & 0x7f;
  const b7 = (b >>> 1) & 0x7f;
  const a7 = (a >>> 1) & 0x7f;

  // Pack little-endian 128-bit stream:
  // bits 0..6: mode 6 = 0b1000000 (0x40)
  // bits 7..62: r0(7), r1(7), g0(7), g1(7), b0(7), b1(7), a0(7), a1(7)
  // bits 63..64: p0(1), p1(1)
  // bits 65..127: 63 zero index bits (all texels select endpoint 0)
  out.fill(0, offset, offset + 16);
  let bitPos = 0;
  const writeBits = (val: number, count: number) => {
    for (let i = 0; i < count; i++) {
      if ((val >>> i) & 1) {
        const byteIdx = offset + (bitPos >>> 3);
        out[byteIdx] = (out[byteIdx] ?? 0) | (1 << (bitPos & 7));
      }
      bitPos++;
    }
  };
  writeBits(0x40, 7);
  writeBits(r7, 7);
  writeBits(r7, 7);
  writeBits(g7, 7);
  writeBits(g7, 7);
  writeBits(b7, 7);
  writeBits(b7, 7);
  writeBits(a7, 7);
  writeBits(a7, 7);
  writeBits(pBit, 1);
  writeBits(pBit, 1);
  return out;
}

/**
 * Encode a 4x4 solid RGBA8 block into a valid 16-byte ASTC 4x4 void-extent block (exact 8-bit match).
 */
export function encodeSolidAstc4x4Block(
  r: number,
  g: number,
  b: number,
  a: number = 255,
  out: Uint8Array = new Uint8Array(16),
  offset: number = 0,
): Uint8Array {
  // Void-extent header: bits 0..8 = 0x1FC, bit 9 = 0 (LDR), bits 10..11 = 3, bits 12..63 = all 1s.
  out[offset] = 0xfc;
  out[offset + 1] = 0xfd;
  out[offset + 2] = 0xff;
  out[offset + 3] = 0xff;
  out[offset + 4] = 0xff;
  out[offset + 5] = 0xff;
  out[offset + 6] = 0xff;
  out[offset + 7] = 0xff;
  // UNORM16 R, G, B, A (exact 8-bit expansion: c * 257 = (c << 8) | c)
  const writeU16 = (byteOff: number, c: number) => {
    const u = c & 0xff;
    out[offset + byteOff] = u;
    out[offset + byteOff + 1] = u;
  };
  writeU16(8, r);
  writeU16(10, g);
  writeU16(12, b);
  writeU16(14, a);
  return out;
}

/**
 * Encode a 4x4 solid RGBA8 block into a valid 16-byte ETC2 RGBA8 (EAC + ETC1 individual) block.
 */
export function encodeSolidEtc2Rgba8Block(
  r: number,
  g: number,
  b: number,
  a: number = 255,
  out: Uint8Array = new Uint8Array(16),
  offset: number = 0,
): Uint8Array {
  // First 8 bytes: EAC alpha (base_codeword = a, multiplier = 0 -> constant alpha = a)
  out.fill(0, offset, offset + 16);
  out[offset] = a & 0xff;
  // Next 8 bytes: ETC1 individual mode (diff=0, flip=0), 4-bit RGB duplicated into both subblocks
  const r4 = (r >>> 4) & 0x0f;
  const g4 = (g >>> 4) & 0x0f;
  const b4 = (b >>> 4) & 0x0f;
  out[offset + 8] = (r4 << 4) | r4;
  out[offset + 9] = (g4 << 4) | g4;
  out[offset + 10] = (b4 << 4) | b4;
  out[offset + 11] = 0x00; // table 0 (+2/-2), diff=0, flip=0
  return out;
}

export interface SelectTextureFormatResult {
  readonly format: CompressedTextureFormat | 'rgba8';
  readonly vramCompressionRatio: number;
  readonly ledger: SelectionLedger;
}

/**
 * Deterministically select the best supported GPU texture format for a device profile
 * using P8 `selectBestCandidate` (ADR-0093 / ADR-0095).
 */
export function selectCompressedTextureFormat(
  profile: CapabilityProfile,
  available: readonly (CompressedTextureFormat | 'rgba8')[] = [
    'bc7',
    'astc-4x4',
    'etc2-rgba8',
    'rgba8',
  ],
  seed: number = 20261217,
): SelectTextureFormatResult {
  const availSet = new Set(available);
  const candidates: CandidateSpec[] = [
    {
      id: 'rgba8',
      revision: 'p10-lkg-uncompressed',
      requiredCapabilities: [],
      isLastKnownGood: true,
    },
  ];
  const measurements = [
    {
      candidateId: 'rgba8',
      revision: 'p10-lkg-uncompressed',
      nonFiniteCount: 0,
      primaryError: 0,
      costMs: 4.0, // relative VRAM bandwidth weight (4 B/texel)
    },
  ];

  const order: readonly { fmt: CompressedTextureFormat; cost: number; err: number }[] = [
    { fmt: 'bc7', cost: 1.0, err: 0.004 },
    { fmt: 'astc-4x4', cost: 1.01, err: 0.004 },
    { fmt: 'etc2-rgba8', cost: 1.05, err: 0.012 },
  ];
  for (const item of order) {
    if (!availSet.has(item.fmt)) continue;
    candidates.push({
      id: item.fmt,
      revision: `p10-${item.fmt}`,
      requiredCapabilities: [COMPRESSED_TEXTURE_CAPABILITY[item.fmt]],
    });
    measurements.push({
      candidateId: item.fmt,
      revision: `p10-${item.fmt}`,
      nonFiniteCount: 0,
      primaryError: item.err,
      costMs: item.cost,
    });
  }

  const ledger = selectBestCandidate({
    algorithm: 'gpu-compressed-texture-format',
    contractVersion: 'P10-v1',
    seed,
    profile,
    policy: { maxPrimaryError: 0.02, maxCostMs: 10 },
    candidates,
    measurements,
  });

  const format = (ledger.selectedId ?? 'rgba8') as CompressedTextureFormat | 'rgba8';
  return {
    format,
    vramCompressionRatio: format === 'rgba8' ? 1 : 4,
    ledger,
  };
}
