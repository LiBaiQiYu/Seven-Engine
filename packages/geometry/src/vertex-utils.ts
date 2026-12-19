import {
  type IndexArray,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexAttributeDesc,
  type VertexBufferData,
} from './types';

export interface ExtendedVertexInputs {
  readonly positions: ArrayLike<number>;
  readonly normals?: ArrayLike<number> | undefined;
  readonly uvs?: ArrayLike<number> | undefined;
  /** 4 floats per vertex (`tx, ty, tz, handedness`). */
  readonly tangents?: ArrayLike<number> | undefined;
  /** 4 floats per vertex (`r, g, b, a`). */
  readonly colors?: ArrayLike<number> | undefined;
  /** 2 floats per vertex (`u1, v1`). */
  readonly uv1?: ArrayLike<number> | undefined;
}

/** Pack extended interleaved `float32` vertex attributes (POS/NRM/UV0/TANGENT/COLOR_0/TEXCOORD_1). */
export function createExtendedVertexBuffer(inputs: ExtendedVertexInputs): VertexBufferData {
  const { positions, normals, uvs, tangents, colors, uv1 } = inputs;
  const vertexCount = Math.floor(positions.length / 3);
  const hasN = normals !== undefined && normals.length >= vertexCount * 3;
  const hasUv0 = uvs !== undefined && uvs.length >= vertexCount * 2;
  const hasTan = tangents !== undefined && tangents.length >= vertexCount * 4;
  const hasCol = colors !== undefined && colors.length >= vertexCount * 4;
  const hasUv1 = uv1 !== undefined && uv1.length >= vertexCount * 2;

  const floatsPerVertex =
    3 + (hasN ? 3 : 0) + (hasUv0 ? 2 : 0) + (hasTan ? 4 : 0) + (hasCol ? 4 : 0) + (hasUv1 ? 2 : 0);
  const strideBytes = floatsPerVertex * 4;
  const data = new Float32Array(vertexCount * floatsPerVertex);
  const attributes: VertexAttributeDesc[] = [
    {
      semantic: 'POSITION',
      location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
      components: 3,
      type: 'float32',
      strideBytes,
      offsetBytes: 0,
    },
  ];
  let off = 3;
  const nOff = off;
  if (hasN) {
    attributes.push({
      semantic: 'NORMAL',
      location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
      components: 3,
      type: 'float32',
      strideBytes,
      offsetBytes: off * 4,
    });
    off += 3;
  }
  const uv0Off = off;
  if (hasUv0) {
    attributes.push({
      semantic: 'TEXCOORD_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
      components: 2,
      type: 'float32',
      strideBytes,
      offsetBytes: off * 4,
    });
    off += 2;
  }
  const tanOff = off;
  if (hasTan) {
    attributes.push({
      semantic: 'TANGENT',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TANGENT,
      components: 4,
      type: 'float32',
      strideBytes,
      offsetBytes: off * 4,
    });
    off += 4;
  }
  const colOff = off;
  if (hasCol) {
    attributes.push({
      semantic: 'COLOR_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.COLOR_0,
      components: 4,
      type: 'float32',
      strideBytes,
      offsetBytes: off * 4,
    });
    off += 4;
  }
  const uv1Off = off;
  if (hasUv1) {
    attributes.push({
      semantic: 'TEXCOORD_1',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_1,
      components: 2,
      type: 'float32',
      strideBytes,
      offsetBytes: off * 4,
    });
  }

  for (let i = 0; i < vertexCount; i++) {
    const dst = i * floatsPerVertex;
    data[dst] = positions[i * 3] ?? 0;
    data[dst + 1] = positions[i * 3 + 1] ?? 0;
    data[dst + 2] = positions[i * 3 + 2] ?? 0;
    if (hasN && normals) {
      data[dst + nOff] = normals[i * 3] ?? 0;
      data[dst + nOff + 1] = normals[i * 3 + 1] ?? 1;
      data[dst + nOff + 2] = normals[i * 3 + 2] ?? 0;
    }
    if (hasUv0 && uvs) {
      data[dst + uv0Off] = uvs[i * 2] ?? 0;
      data[dst + uv0Off + 1] = uvs[i * 2 + 1] ?? 0;
    }
    if (hasTan && tangents) {
      data[dst + tanOff] = tangents[i * 4] ?? 1;
      data[dst + tanOff + 1] = tangents[i * 4 + 1] ?? 0;
      data[dst + tanOff + 2] = tangents[i * 4 + 2] ?? 0;
      data[dst + tanOff + 3] = tangents[i * 4 + 3] ?? 1;
    }
    if (hasCol && colors) {
      data[dst + colOff] = colors[i * 4] ?? 1;
      data[dst + colOff + 1] = colors[i * 4 + 1] ?? 1;
      data[dst + colOff + 2] = colors[i * 4 + 2] ?? 1;
      data[dst + colOff + 3] = colors[i * 4 + 3] ?? 1;
    }
    if (hasUv1 && uv1) {
      data[dst + uv1Off] = uv1[i * 2] ?? 0;
      data[dst + uv1Off + 1] = uv1[i * 2 + 1] ?? 0;
    }
  }
  return { data, vertexCount, strideBytes, attributes };
}

/** Generate orthogonalized area-weighted tangents (`[tx, ty, tz, handedness]`) from POS/NRM/UV0. */
export function generateTangents(buffer: VertexBufferData, indices?: IndexArray): Float32Array {
  const vc = buffer.vertexCount;
  const out = new Float32Array(vc * 4);
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  const nrmAttr = buffer.attributes.find((a) => a.semantic === 'NORMAL');
  const uvAttr = buffer.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  if (!posAttr || !nrmAttr || !uvAttr) {
    for (let i = 0; i < vc; i++) {
      out[i * 4] = 1;
      out[i * 4 + 3] = 1;
    }
    return out;
  }
  const data = buffer.data;
  const sf = buffer.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const nOff = nrmAttr.offsetBytes / 4;
  const uOff = uvAttr.offsetBytes / 4;
  const tan1 = new Float32Array(vc * 3);
  const tan2 = new Float32Array(vc * 3);
  const triCount = Math.floor((indices ? indices.length : vc) / 3);
  const idxAt = (k: number) => (indices ? (indices[k] ?? 0) : k);

  for (let t = 0; t < triCount; t++) {
    const i0 = idxAt(t * 3);
    const i1 = idxAt(t * 3 + 1);
    const i2 = idxAt(t * 3 + 2);
    const p0 = i0 * sf + pOff;
    const p1 = i1 * sf + pOff;
    const p2 = i2 * sf + pOff;
    const u0 = i0 * sf + uOff;
    const u1 = i1 * sf + uOff;
    const u2 = i2 * sf + uOff;
    const x1 = (data[p1] ?? 0) - (data[p0] ?? 0);
    const y1 = (data[p1 + 1] ?? 0) - (data[p0 + 1] ?? 0);
    const z1 = (data[p1 + 2] ?? 0) - (data[p0 + 2] ?? 0);
    const x2 = (data[p2] ?? 0) - (data[p0] ?? 0);
    const y2 = (data[p2 + 1] ?? 0) - (data[p0 + 1] ?? 0);
    const z2 = (data[p2 + 2] ?? 0) - (data[p0 + 2] ?? 0);
    const s1 = (data[u1] ?? 0) - (data[u0] ?? 0);
    const t1 = (data[u1 + 1] ?? 0) - (data[u0 + 1] ?? 0);
    const s2 = (data[u2] ?? 0) - (data[u0] ?? 0);
    const t2 = (data[u2 + 1] ?? 0) - (data[u0 + 1] ?? 0);
    const denom = s1 * t2 - s2 * t1;
    if (Math.abs(denom) < 1e-12) continue;
    const r = 1 / denom;
    const sdx = (t2 * x1 - t1 * x2) * r;
    const sdy = (t2 * y1 - t1 * y2) * r;
    const sdz = (t2 * z1 - t1 * z2) * r;
    const tdx = (s1 * x2 - s2 * x1) * r;
    const tdy = (s1 * y2 - s2 * y1) * r;
    const tdz = (s1 * z2 - s2 * z1) * r;
    for (const vi of [i0, i1, i2]) {
      tan1[vi * 3] = (tan1[vi * 3] ?? 0) + sdx;
      tan1[vi * 3 + 1] = (tan1[vi * 3 + 1] ?? 0) + sdy;
      tan1[vi * 3 + 2] = (tan1[vi * 3 + 2] ?? 0) + sdz;
      tan2[vi * 3] = (tan2[vi * 3] ?? 0) + tdx;
      tan2[vi * 3 + 1] = (tan2[vi * 3 + 1] ?? 0) + tdy;
      tan2[vi * 3 + 2] = (tan2[vi * 3 + 2] ?? 0) + tdz;
    }
  }

  for (let i = 0; i < vc; i++) {
    const ni = i * sf + nOff;
    const nx = data[ni] ?? 0;
    const ny = data[ni + 1] ?? 1;
    const nz = data[ni + 2] ?? 0;
    const t1x = tan1[i * 3] ?? 0;
    const t1y = tan1[i * 3 + 1] ?? 0;
    const t1z = tan1[i * 3 + 2] ?? 0;
    const dot = nx * t1x + ny * t1y + nz * t1z;
    let tx = t1x - nx * dot;
    let ty = t1y - ny * dot;
    let tz = t1z - nz * dot;
    const len = Math.hypot(tx, ty, tz);
    if (len < 1e-8) {
      if (Math.abs(ny) < 0.9) {
        tx = nz;
        ty = 0;
        tz = -nx;
      } else {
        tx = 1;
        ty = 0;
        tz = 0;
      }
      const fl = Math.hypot(tx, ty, tz) || 1;
      tx /= fl;
      ty /= fl;
      tz /= fl;
      out[i * 4] = tx;
      out[i * 4 + 1] = ty;
      out[i * 4 + 2] = tz;
      out[i * 4 + 3] = 1;
    } else {
      tx /= len;
      ty /= len;
      tz /= len;
      const cx = ny * t1z - nz * t1y;
      const cy = nz * t1x - nx * t1z;
      const cz = nx * t1y - ny * t1x;
      const hand =
        cx * (tan2[i * 3] ?? 0) + cy * (tan2[i * 3 + 1] ?? 0) + cz * (tan2[i * 3 + 2] ?? 0) < 0
          ? -1
          : 1;
      out[i * 4] = tx;
      out[i * 4 + 1] = ty;
      out[i * 4 + 2] = tz;
      out[i * 4 + 3] = hand;
    }
  }
  return out;
}

/** Pack normalized floats in `[0, 1]` into compact `Uint8Array` or `Uint16Array` quantized attribute data. */
export function quantizeNormalizedAttribute(
  values: ArrayLike<number>,
  type: 'uint8' | 'uint16',
): Uint8Array | Uint16Array {
  const scale = type === 'uint8' ? 255 : 65535;
  const out = type === 'uint8' ? new Uint8Array(values.length) : new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(0, Math.min(1, values[i] ?? 0));
    out[i] = Math.round(v * scale);
  }
  return out;
}

/** Deduplicated edge-list indices for wireframe rendering (`topology: 'lines'`). */
export function createWireframeIndices(
  indices: IndexArray | undefined,
  vertexCount: number,
): Uint32Array {
  const triCount = Math.floor((indices ? indices.length : vertexCount) / 3);
  const seen = new Set<string>();
  const out: number[] = [];
  const idxAt = (k: number) => (indices ? (indices[k] ?? 0) : k);
  const addEdge = (a: number, b: number) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}:${hi}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(lo, hi);
    }
  };
  for (let t = 0; t < triCount; t++) {
    const a = idxAt(t * 3);
    const b = idxAt(t * 3 + 1);
    const c = idxAt(t * 3 + 2);
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }
  return new Uint32Array(out);
}

/** Remove degenerate zero-area triangles from an index array. */
export function cleanDegenerateTriangles(
  buffer: VertexBufferData,
  indices: IndexArray | undefined,
  areaEpsilon: number = 1e-10,
): Uint32Array {
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return new Uint32Array(0);
  const sf = buffer.strideBytes / 4;
  const off = posAttr.offsetBytes / 4;
  const data = buffer.data;
  const triCount = Math.floor((indices ? indices.length : buffer.vertexCount) / 3);
  const idxAt = (k: number) => (indices ? (indices[k] ?? 0) : k);
  const out: number[] = [];
  const minLenSq = areaEpsilon * areaEpsilon * 4;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxAt(t * 3);
    const i1 = idxAt(t * 3 + 1);
    const i2 = idxAt(t * 3 + 2);
    if (i0 === i1 || i1 === i2 || i2 === i0) continue;
    const p0 = i0 * sf + off;
    const p1 = i1 * sf + off;
    const p2 = i2 * sf + off;
    const abx = (data[p1] ?? 0) - (data[p0] ?? 0);
    const aby = (data[p1 + 1] ?? 0) - (data[p0 + 1] ?? 0);
    const abz = (data[p1 + 2] ?? 0) - (data[p0 + 2] ?? 0);
    const acx = (data[p2] ?? 0) - (data[p0] ?? 0);
    const acy = (data[p2 + 1] ?? 0) - (data[p0 + 1] ?? 0);
    const acz = (data[p2 + 2] ?? 0) - (data[p0 + 2] ?? 0);
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    if (cx * cx + cy * cy + cz * cz > minLenSq) out.push(i0, i1, i2);
  }
  return new Uint32Array(out);
}
