import { describe, expect, it } from 'vitest';
import { replaySelectionLedger } from '../src/candidate-selector';
import {
  compressedBlockBytes,
  compressedTextureByteLength,
  encodeSolidAstc4x4Block,
  encodeSolidBc7Block,
  encodeSolidEtc2Rgba8Block,
  isCompressedTextureFormat,
  selectCompressedTextureFormat,
} from '../src/compressed-texture';

describe('compressed-texture contract (P10 / ADR-0095)', () => {
  it('computes exact 4x4 block byte sizes and identifies compressed formats', () => {
    expect(isCompressedTextureFormat('bc7')).toBe(true);
    expect(isCompressedTextureFormat('astc-4x4')).toBe(true);
    expect(isCompressedTextureFormat('etc2-rgba8')).toBe(true);
    expect(isCompressedTextureFormat('rgba8')).toBe(false);
    expect(compressedBlockBytes('bc7')).toBe(16);
    expect(compressedTextureByteLength('bc7', 64, 64)).toBe(4096);
    expect(compressedTextureByteLength('astc-4x4', 64, 64)).toBe(4096);
    expect(compressedTextureByteLength('etc2-rgba8', 5, 5)).toBe(64);
  });

  it('encodes valid 16-byte BC7 Mode 6, ASTC 4x4 void-extent, and ETC2 RGBA8 blocks', () => {
    const bc7 = encodeSolidBc7Block(200, 120, 40, 254);
    expect(bc7.byteLength).toBe(16);
    expect((bc7[0] ?? 0) & 0x7f).toBe(0x40); // Mode 6 tag

    const astc = encodeSolidAstc4x4Block(200, 120, 40, 255);
    expect(astc.byteLength).toBe(16);
    expect(astc[0]).toBe(0xfc);
    expect(astc[8]).toBe(200);
    expect(astc[10]).toBe(120);
    expect(astc[12]).toBe(40);
    expect(astc[14]).toBe(255);

    const etc2 = encodeSolidEtc2Rgba8Block(200, 120, 40, 255);
    expect(etc2.byteLength).toBe(16);
    expect(etc2[0]).toBe(255);
  });

  it('selects BC7 on desktop, ASTC on mobile, and cleanly falls back to RGBA8 LKG when unsupported', () => {
    const desktop = selectCompressedTextureFormat({
      backend: 'webgpu',
      device: 'nvidia lovelace',
      features: ['webgpu', 'texture-compression-bc'],
    });
    expect(desktop.format).toBe('bc7');
    expect(desktop.vramCompressionRatio).toBe(4);
    expect(replaySelectionLedger(desktop.ledger).ok).toBe(true);

    const mobile = selectCompressedTextureFormat({
      backend: 'webgl2',
      device: 'Mobile GPU',
      features: ['webgl2', 'texture-compression-astc', 'texture-compression-etc2'],
    });
    expect(mobile.format).toBe('astc-4x4');
    expect(mobile.vramCompressionRatio).toBe(4);
    expect(replaySelectionLedger(mobile.ledger).ok).toBe(true);

    const fallback = selectCompressedTextureFormat({
      backend: 'webgl2',
      device: 'Legacy GPU',
      features: ['webgl2'],
    });
    expect(fallback.format).toBe('rgba8');
    expect(fallback.vramCompressionRatio).toBe(1);
    expect(
      fallback.ledger.evaluations.filter((e) => e.status === 'rejected-capability'),
    ).toHaveLength(3);
    expect(replaySelectionLedger(fallback.ledger).ok).toBe(true);
  });
});
