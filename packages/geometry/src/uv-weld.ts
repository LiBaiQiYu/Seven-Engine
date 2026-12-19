import type { IndexArray, VertexBufferData } from './types';

/** Compute box-projected UVs using the dominant normal axis at each vertex. */
export function computeBoxUV(buffer: VertexBufferData, scale: number = 1): Float32Array {
  const vc = buffer.vertexCount;
  const out = new Float32Array(vc * 2);
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return out;
  const nrmAttr = buffer.attributes.find((a) => a.semantic === 'NORMAL');
  const sf = buffer.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const nOff = nrmAttr ? nrmAttr.offsetBytes / 4 : -1;
  const d = buffer.data;
  for (let i = 0; i < vc; i++) {
    const x = (d[i * sf + pOff] ?? 0) * scale;
    const y = (d[i * sf + pOff + 1] ?? 0) * scale;
    const z = (d[i * sf + pOff + 2] ?? 0) * scale;
    const nx = nOff >= 0 ? Math.abs(d[i * sf + nOff] ?? 0) : 0;
    const ny = nOff >= 0 ? Math.abs(d[i * sf + nOff + 1] ?? 1) : 1;
    const nz = nOff >= 0 ? Math.abs(d[i * sf + nOff + 2] ?? 0) : 0;
    if (ny >= nx && ny >= nz) {
      out[i * 2] = x;
      out[i * 2 + 1] = z;
    } else if (nx >= nz) {
      out[i * 2] = z;
      out[i * 2 + 1] = y;
    } else {
      out[i * 2] = x;
      out[i * 2 + 1] = y;
    }
  }
  return out;
}

/** Compute planar UV coordinates projected onto `xy`, `xz`, or `yz`. */
export function computePlanarUV(
  buffer: VertexBufferData,
  plane: 'xy' | 'xz' | 'yz' = 'xz',
  scaleU: number = 1,
  scaleV: number = scaleU,
): Float32Array {
  const vc = buffer.vertexCount;
  const out = new Float32Array(vc * 2);
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return out;
  const sf = buffer.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const d = buffer.data;
  for (let i = 0; i < vc; i++) {
    const x = d[i * sf + pOff] ?? 0;
    const y = d[i * sf + pOff + 1] ?? 0;
    const z = d[i * sf + pOff + 2] ?? 0;
    out[i * 2] = (plane === 'yz' ? z : x) * scaleU;
    out[i * 2 + 1] = (plane === 'xz' ? z : y) * scaleV;
  }
  return out;
}

/** Compute cylindrical UV coordinates around the Y axis. */
export function computeCylindricalUV(
  buffer: VertexBufferData,
  scaleU: number = 1,
  scaleV: number = 1,
): Float32Array {
  const vc = buffer.vertexCount;
  const out = new Float32Array(vc * 2);
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return out;
  const sf = buffer.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const d = buffer.data;
  for (let i = 0; i < vc; i++) {
    const x = d[i * sf + pOff] ?? 0;
    const y = d[i * sf + pOff + 1] ?? 0;
    const z = d[i * sf + pOff + 2] ?? 0;
    out[i * 2] = (Math.atan2(x, z) / (Math.PI * 2) + 0.5) * scaleU;
    out[i * 2 + 1] = y * scaleV;
  }
  return out;
}

/** Scale and offset a `TEXCOORD_0` or `TEXCOORD_1` array in-place or into a new `Float32Array`. */
export function scaleUV(
  uvs: ArrayLike<number>,
  scaleU: number,
  scaleV: number,
  offsetU: number = 0,
  offsetV: number = 0,
): Float32Array {
  const out = new Float32Array(uvs.length);
  for (let i = 0; i + 1 < uvs.length; i += 2) {
    out[i] = (uvs[i] ?? 0) * scaleU + offsetU;
    out[i + 1] = (uvs[i + 1] ?? 0) * scaleV + offsetV;
  }
  return out;
}

/** Weld vertices whose quantized float attributes match within `tolerance`, returning compacted buffer + remapped indices. */
export function weldVertices(
  buffer: VertexBufferData,
  indices?: IndexArray,
  tolerance: number = 1e-5,
): { readonly vertices: VertexBufferData; readonly indices: Uint32Array } {
  const vc = buffer.vertexCount;
  const sf = buffer.strideBytes / 4;
  const inv = tolerance > 0 ? 1 / tolerance : 1e5;
  const map = new Map<string, number>();
  const remap = new Uint32Array(vc);
  const kept: number[] = [];

  for (let i = 0; i < vc; i++) {
    const base = i * sf;
    let key = '';
    for (let k = 0; k < sf; k++) {
      key += (k ? ',' : '') + Math.round((buffer.data[base + k] ?? 0) * inv);
    }
    const existing = map.get(key);
    if (existing !== undefined) {
      remap[i] = existing;
    } else {
      const next = kept.length;
      map.set(key, next);
      remap[i] = next;
      kept.push(i);
    }
  }

  const outData = new Float32Array(kept.length * sf);
  for (let i = 0; i < kept.length; i++) {
    const src = (kept[i] ?? 0) * sf;
    outData.set(buffer.data.subarray(src, src + sf), i * sf);
  }
  const srcLen = indices ? indices.length : vc;
  const outIndices = new Uint32Array(srcLen);
  for (let i = 0; i < srcLen; i++) {
    const orig = indices ? (indices[i] ?? 0) : i;
    outIndices[i] = remap[orig] ?? 0;
  }
  return {
    vertices: {
      data: outData,
      vertexCount: kept.length,
      strideBytes: buffer.strideBytes,
      attributes: buffer.attributes,
    },
    indices: outIndices,
  };
}
