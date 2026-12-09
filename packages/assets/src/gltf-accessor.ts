import { EngineError } from '@ure/core';
import type { IndexArray } from '@ure/geometry';

/**
 * Low-level binary UTF-8, Base64, and glTF 2.0 Accessor readers (pure ES2022, zero DOM deps).
 */

export interface GltfBufferViewJson {
  readonly buffer: number;
  readonly byteOffset?: number | undefined;
  readonly byteLength: number;
  readonly byteStride?: number | undefined;
}

export interface GltfAccessorJson {
  readonly bufferView?: number | undefined;
  readonly byteOffset?: number | undefined;
  readonly componentType: number;
  readonly normalized?: boolean | undefined;
  readonly count: number;
  readonly type: string;
}

const COMPONENT_BYTE_SIZE: Readonly<Record<number, number>> = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const TYPE_COMPONENTS: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

export function decodeUtf8(bytes: Uint8Array): string {
  const tdCtor = (globalThis as { TextDecoder?: new () => { decode(b: Uint8Array): string } })
    .TextDecoder;
  if (typeof tdCtor === 'function') {
    return new tdCtor().decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

export function encodeUtf8(text: string): Uint8Array {
  const teCtor = (globalThis as { TextEncoder?: new () => { encode(s: string): Uint8Array } })
    .TextEncoder;
  if (typeof teCtor === 'function') {
    return new teCtor().encode(text);
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function decodeBase64(base64: string): Uint8Array {
  const clean = base64.replace(/[\r\n\s=]/g, '');
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(clean[i] ?? 'A');
    const c1 = B64_ALPHABET.indexOf(clean[i + 1] ?? 'A');
    const c2 = i + 2 < clean.length ? B64_ALPHABET.indexOf(clean[i + 2] ?? 'A') : -1;
    const c3 = i + 3 < clean.length ? B64_ALPHABET.indexOf(clean[i + 3] ?? 'A') : -1;
    const triple =
      ((c0 & 63) << 18) |
      ((c1 & 63) << 12) |
      ((Math.max(0, c2) & 63) << 6) |
      (Math.max(0, c3) & 63);
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (c2 !== -1 && outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (c3 !== -1 && outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

function readScalar(
  view: DataView,
  byteOffset: number,
  componentType: number,
  normalized: boolean,
): number {
  switch (componentType) {
    case 5120: {
      const v = view.getInt8(byteOffset);
      return normalized ? Math.max(v / 127, -1) : v;
    }
    case 5121: {
      const v = view.getUint8(byteOffset);
      return normalized ? v / 255 : v;
    }
    case 5122: {
      const v = view.getInt16(byteOffset, true);
      return normalized ? Math.max(v / 32767, -1) : v;
    }
    case 5123: {
      const v = view.getUint16(byteOffset, true);
      return normalized ? v / 65535 : v;
    }
    case 5125:
      return view.getUint32(byteOffset, true);
    case 5126:
      return view.getFloat32(byteOffset, true);
    default:
      throw new EngineError(`Unsupported glTF accessor componentType ${componentType}.`, {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
      });
  }
}

export function readAccessorAsFloat32(
  accessor: GltfAccessorJson,
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
): Float32Array {
  const numComp = TYPE_COMPONENTS[accessor.type];
  const compSize = COMPONENT_BYTE_SIZE[accessor.componentType];
  if (!numComp || !compSize) {
    throw new EngineError(`Invalid glTF accessor type "${accessor.type}" or componentType.`, {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }
  const out = new Float32Array(accessor.count * numComp);
  if (accessor.bufferView === undefined) {
    return out;
  }

  const bv = bufferViews[accessor.bufferView];
  if (!bv) {
    throw new EngineError(`Missing glTF bufferView index ${accessor.bufferView}.`, {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }
  const buf = buffers[bv.buffer];
  if (!buf) {
    throw new EngineError(`Missing glTF buffer index ${bv.buffer}.`, {
      code: 'MODULE_SERVICE_ERROR',
      moduleName: 'assets',
    });
  }

  const baseOffset = buf.byteOffset + (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : compSize * numComp;
  const view = new DataView(buf.buffer);
  const norm = Boolean(accessor.normalized);

  for (let i = 0; i < accessor.count; i++) {
    const elemStart = baseOffset + i * stride;
    const dstStart = i * numComp;
    for (let c = 0; c < numComp; c++) {
      out[dstStart + c] = readScalar(view, elemStart + c * compSize, accessor.componentType, norm);
    }
  }
  return out;
}

export function readAccessorAsIndices(
  accessor: GltfAccessorJson,
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
  vertexCount: number,
): IndexArray {
  const floats = readAccessorAsFloat32(accessor, bufferViews, buffers);
  const out: IndexArray =
    vertexCount > 65535 || accessor.componentType === 5125
      ? new Uint32Array(accessor.count)
      : new Uint16Array(accessor.count);
  for (let i = 0; i < accessor.count; i++) {
    out[i] = Math.max(0, Math.round(floats[i] ?? 0));
  }
  return out;
}

/** Generate smooth-accumulated vertex normals when a glTF mesh primitive omits `NORMAL`. */
export function computeFallbackNormals(
  positions: Float32Array,
  indices?: IndexArray,
): Float32Array {
  const vertexCount = Math.floor(positions.length / 3);
  const normals = new Float32Array(vertexCount * 3);
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(vertexCount / 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? (indices[t * 3] ?? 0) : t * 3;
    const i1 = indices ? (indices[t * 3 + 1] ?? 0) : t * 3 + 1;
    const i2 = indices ? (indices[t * 3 + 2] ?? 0) : t * 3 + 2;

    const ax = positions[i0 * 3] ?? 0;
    const ay = positions[i0 * 3 + 1] ?? 0;
    const az = positions[i0 * 3 + 2] ?? 0;
    const e1x = (positions[i1 * 3] ?? 0) - ax;
    const e1y = (positions[i1 * 3 + 1] ?? 0) - ay;
    const e1z = (positions[i1 * 3 + 2] ?? 0) - az;
    const e2x = (positions[i2 * 3] ?? 0) - ax;
    const e2y = (positions[i2 * 3 + 1] ?? 0) - ay;
    const e2z = (positions[i2 * 3 + 2] ?? 0) - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    for (const idx of [i0, i1, i2]) {
      normals[idx * 3] = (normals[idx * 3] ?? 0) + nx;
      normals[idx * 3 + 1] = (normals[idx * 3 + 1] ?? 0) + ny;
      normals[idx * 3 + 2] = (normals[idx * 3 + 2] ?? 0) + nz;
    }
  }

  for (let i = 0; i < vertexCount; i++) {
    const x = normals[i * 3] ?? 0;
    const y = normals[i * 3 + 1] ?? 0;
    const z = normals[i * 3 + 2] ?? 0;
    const len = Math.hypot(x, y, z);
    if (len > 1e-6) {
      normals[i * 3] = x / len;
      normals[i * 3 + 1] = y / len;
      normals[i * 3 + 2] = z / len;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }
  }

  return normals;
}
