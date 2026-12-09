import { EngineError } from '@ure/core';
import type { TextureImageData } from './types';

/**
 * Spec-compliant KTX 2.0 texture container parser, builder, and pluggable transcoder contract
 * (URE-TD-001 §15, ADR-0010). Pure ES2022, zero DOM or WASM runtime coupling.
 */

const KTX2_MAGIC = [
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
] as const;

export const VK_FORMAT_UNDEFINED = 0;
export const VK_FORMAT_R8G8B8A8_UNORM = 37;
export const VK_FORMAT_R8G8B8A8_SRGB = 43;
export const VK_FORMAT_BC7_UNORM_BLOCK = 145;
export const VK_FORMAT_ETC2_R8G8B8A8_UNORM_BLOCK = 151;
export const VK_FORMAT_ASTC_4x4_UNORM_BLOCK = 157;

export type Ktx2Supercompression = 'none' | 'basis-lz' | 'zstd' | 'zlib';
export type Ktx2FormatClass =
  'rgba8' | 'srgb-rgba8' | 'basis-universal' | 'bc7' | 'etc2' | 'astc' | 'unknown';

export interface Ktx2MipLevel {
  readonly levelIndex: number;
  readonly width: number;
  readonly height: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly uncompressedByteLength: number;
  readonly data: Uint8Array;
}

export interface Ktx2Container {
  readonly id: string;
  readonly vkFormat: number;
  readonly formatClass: Ktx2FormatClass;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly layerCount: number;
  readonly faceCount: number;
  readonly levelCount: number;
  readonly supercompression: Ktx2Supercompression;
  readonly levels: readonly Ktx2MipLevel[];
  readonly totalBytes: number;
}

/** Pluggable transcoder hook for Basis Universal / ETC2 / BC7 / ASTC compressed KTX2 payloads. */
export interface IKtx2Transcoder {
  readonly name: string;
  transcodeToRgba8(container: Ktx2Container, levelIndex?: number): TextureImageData;
}

function classifyVkFormat(
  vkFormat: number,
  supercompression: Ktx2Supercompression,
): Ktx2FormatClass {
  if (vkFormat === VK_FORMAT_R8G8B8A8_UNORM) return 'rgba8';
  if (vkFormat === VK_FORMAT_R8G8B8A8_SRGB) return 'srgb-rgba8';
  if (vkFormat === VK_FORMAT_UNDEFINED || supercompression === 'basis-lz') return 'basis-universal';
  if (vkFormat === VK_FORMAT_BC7_UNORM_BLOCK || vkFormat === 146) return 'bc7';
  if (vkFormat >= 147 && vkFormat <= 152) return 'etc2';
  if (vkFormat >= 157 && vkFormat <= 184) return 'astc';
  return 'unknown';
}

function parseSupercompression(code: number): Ktx2Supercompression {
  if (code === 1) return 'basis-lz';
  if (code === 2) return 'zstd';
  if (code === 3) return 'zlib';
  return 'none';
}

function readUint64AsNumber(view: DataView, byteOffset: number): number {
  const lo = view.getUint32(byteOffset, true);
  const hi = view.getUint32(byteOffset + 4, true);
  return hi * 4294967296 + lo;
}

/** Parse a binary KTX 2.0 `ArrayBuffer` into structured header metadata and mip-level slices. */
export function parseKtx2(buffer: ArrayBuffer, id: string = 'ktx2-texture'): Ktx2Container {
  if (buffer.byteLength < 80) {
    throw new EngineError('Invalid KTX2 binary: shorter than 80-byte KTX 2.0 header.', {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    if (bytes[i] !== KTX2_MAGIC[i]) {
      throw new EngineError(`Invalid KTX2 magic identifier at byte ${i}.`, {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
      });
    }
  }

  const view = new DataView(buffer);
  const vkFormat = view.getUint32(12, true);
  const pixelWidth = Math.max(1, view.getUint32(20, true));
  const pixelHeight = Math.max(1, view.getUint32(24, true));
  const pixelDepth = Math.max(1, view.getUint32(28, true));
  const layerCount = Math.max(1, view.getUint32(32, true));
  const faceCount = Math.max(1, view.getUint32(36, true));
  const levelCount = Math.max(1, view.getUint32(40, true));
  const supercompression = parseSupercompression(view.getUint32(44, true));

  const levelTableEnd = 80 + levelCount * 24;
  if (buffer.byteLength < levelTableEnd) {
    throw new EngineError('Truncated KTX2 binary: level index table exceeds buffer length.', {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  const levels: Ktx2MipLevel[] = [];
  for (let lvl = 0; lvl < levelCount; lvl++) {
    const off = 80 + lvl * 24;
    const byteOffset = readUint64AsNumber(view, off);
    const byteLength = readUint64AsNumber(view, off + 8);
    const uncompressedByteLength = readUint64AsNumber(view, off + 16);
    if (byteOffset + byteLength > buffer.byteLength) {
      throw new EngineError(`Truncated KTX2 mip level ${lvl}.`, {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
      });
    }
    levels.push({
      levelIndex: lvl,
      width: Math.max(1, pixelWidth >> lvl),
      height: Math.max(1, pixelHeight >> lvl),
      byteOffset,
      byteLength,
      uncompressedByteLength,
      data: new Uint8Array(buffer, byteOffset, byteLength),
    });
  }

  return {
    id,
    vkFormat,
    formatClass: classifyVkFormat(vkFormat, supercompression),
    width: pixelWidth,
    height: pixelHeight,
    depth: pixelDepth,
    layerCount,
    faceCount,
    levelCount,
    supercompression,
    levels,
    totalBytes: buffer.byteLength,
  };
}

/** Extract CPU `TextureImageData` from an uncompressed RGBA8 KTX2 container or via `IKtx2Transcoder`. */
export function ktx2ToTextureImageData(
  container: Ktx2Container,
  levelIndex: number = 0,
  transcoder?: IKtx2Transcoder,
): TextureImageData {
  const level = container.levels[levelIndex];
  if (!level) {
    throw new EngineError(`KTX2 "${container.id}" has no mip level ${levelIndex}.`, {
      code: 'CONFIGURATION_INVALID',
      moduleName: 'assets',
    });
  }
  if (
    container.supercompression === 'none' &&
    (container.formatClass === 'rgba8' || container.formatClass === 'srgb-rgba8')
  ) {
    return {
      id: `${container.id}:mip${levelIndex}`,
      width: level.width,
      height: level.height,
      format: 'rgba8',
      data: new Uint8Array(level.data),
    };
  }
  if (transcoder) {
    return transcoder.transcodeToRgba8(container, levelIndex);
  }
  throw new EngineError(
    `KTX2 "${container.id}" uses compressed format "${container.formatClass}" (${container.supercompression}); supply an IKtx2Transcoder.`,
    { code: 'MODULE_SERVICE_ERROR', moduleName: 'assets' },
  );
}

/** Build a valid KTX 2.0 binary container from uncompressed RGBA8 mip-0 pixel bytes (for tests & tooling). */
export function buildKtx2Container(
  width: number,
  height: number,
  rgbaPixels: Uint8Array,
  options?: {
    readonly vkFormat?: number | undefined;
    readonly supercompression?: number | undefined;
  },
): ArrayBuffer {
  const vkFormat = options?.vkFormat ?? VK_FORMAT_R8G8B8A8_UNORM;
  const supercompression = options?.supercompression ?? 0;
  const headerAndIndexBytes = 80 + 24; // 80-byte header + 1 level index entry
  const totalBytes = headerAndIndexBytes + rgbaPixels.byteLength;
  const out = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(out);
  const view = new DataView(out);

  for (let i = 0; i < KTX2_MAGIC.length; i++) bytes[i] = KTX2_MAGIC[i] ?? 0;
  view.setUint32(12, vkFormat, true);
  view.setUint32(16, 1, true); // typeSize
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  view.setUint32(28, 0, true); // pixelDepth
  view.setUint32(32, 0, true); // layerCount
  view.setUint32(36, 1, true); // faceCount
  view.setUint32(40, 1, true); // levelCount
  view.setUint32(44, supercompression, true);

  // Level 0 index entry (offset=80)
  view.setUint32(80, headerAndIndexBytes, true);
  view.setUint32(84, 0, true);
  view.setUint32(88, rgbaPixels.byteLength, true);
  view.setUint32(92, 0, true);
  view.setUint32(96, rgbaPixels.byteLength, true);
  view.setUint32(100, 0, true);

  bytes.set(rgbaPixels, headerAndIndexBytes);
  return out;
}
