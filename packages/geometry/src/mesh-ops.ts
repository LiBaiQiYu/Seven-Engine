import { Matrix3, type Matrix4, type Ray, Vector3 } from '@ure/math';
import { Mesh, MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';
import type { IndexArray, VertexBufferData } from './types';
import { createExtendedVertexBuffer } from './vertex-utils';

function readF3(
  data: Float32Array,
  strideF: number,
  offF: number,
  i: number,
): [number, number, number] {
  const o = i * strideF + offF;
  return [data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0];
}

function readF2(data: Float32Array, strideF: number, offF: number, i: number): [number, number] {
  const o = i * strideF + offF;
  return [data[o] ?? 0, data[o + 1] ?? 0];
}

function getIndex(indices: IndexArray | undefined, k: number): number {
  return indices ? (indices[k] ?? 0) : k;
}

/**
 * Recompute smooth vertex normals by accumulating area-weighted triangle face normals.
 * Returns a new interleaved `VertexBufferData` preserving `POSITION` and optional `TEXCOORD_0`.
 */
export function computeVertexNormals(
  buffer: VertexBufferData,
  indices?: IndexArray,
): VertexBufferData {
  const posAttr = buffer.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return buffer;
  const uvAttr = buffer.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  const strideF = buffer.strideBytes / 4;
  const posOffF = posAttr.offsetBytes / 4;
  const uvOffF = uvAttr ? uvAttr.offsetBytes / 4 : -1;
  const vc = buffer.vertexCount;
  const positions = new Float32Array(vc * 3);
  const normals = new Float32Array(vc * 3);
  const uvs = uvAttr ? new Float32Array(vc * 2) : undefined;

  for (let i = 0; i < vc; i++) {
    const p = readF3(buffer.data, strideF, posOffF, i);
    positions[i * 3] = p[0];
    positions[i * 3 + 1] = p[1];
    positions[i * 3 + 2] = p[2];
    if (uvs && uvOffF >= 0) {
      const uv = readF2(buffer.data, strideF, uvOffF, i);
      uvs[i * 2] = uv[0];
      uvs[i * 2 + 1] = uv[1];
    }
  }

  const triCount = Math.floor((indices ? indices.length : vc) / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = getIndex(indices, t * 3);
    const i1 = getIndex(indices, t * 3 + 1);
    const i2 = getIndex(indices, t * 3 + 2);
    const ax = positions[i0 * 3] ?? 0;
    const ay = positions[i0 * 3 + 1] ?? 0;
    const az = positions[i0 * 3 + 2] ?? 0;
    const abx = (positions[i1 * 3] ?? 0) - ax;
    const aby = (positions[i1 * 3 + 1] ?? 0) - ay;
    const abz = (positions[i1 * 3 + 2] ?? 0) - az;
    const acx = (positions[i2 * 3] ?? 0) - ax;
    const acy = (positions[i2 * 3 + 1] ?? 0) - ay;
    const acz = (positions[i2 * 3 + 2] ?? 0) - az;
    const fx = aby * acz - abz * acy;
    const fy = abz * acx - abx * acz;
    const fz = abx * acy - aby * acx;
    for (const vi of [i0, i1, i2]) {
      normals[vi * 3] = (normals[vi * 3] ?? 0) + fx;
      normals[vi * 3 + 1] = (normals[vi * 3 + 1] ?? 0) + fy;
      normals[vi * 3 + 2] = (normals[vi * 3 + 2] ?? 0) + fz;
    }
  }

  for (let i = 0; i < vc; i++) {
    const nx = normals[i * 3] ?? 0;
    const ny = normals[i * 3 + 1] ?? 0;
    const nz = normals[i * 3 + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }
  }
  return createInterleavedVertexBuffer(positions, normals, uvs);
}

/**
 * Bake a 4x4 transform into a `MeshPrimitive`.
 * Uses exact inverse-transpose for normals and flips triangle winding automatically when
 * `det(upper3x3(matrix)) < 0` so both WebGL2 and WebGPU CCW culling & shadow passes stay exact.
 */
export function transformMeshPrimitive(
  prim: MeshPrimitive,
  matrix: Matrix4,
  id: string = prim.id,
): MeshPrimitive {
  const buf = prim.vertices;
  const posAttr = buf.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return prim;
  const nrmAttr = buf.attributes.find((a) => a.semantic === 'NORMAL');
  const uvAttr = buf.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  const tanAttr = buf.attributes.find((a) => a.semantic === 'TANGENT');
  const colAttr = buf.attributes.find((a) => a.semantic === 'COLOR_0');
  const uv1Attr = buf.attributes.find((a) => a.semantic === 'TEXCOORD_1');

  const strideF = buf.strideBytes / 4;
  const posOffF = posAttr.offsetBytes / 4;
  const nrmOffF = nrmAttr ? nrmAttr.offsetBytes / 4 : -1;
  const uvOffF = uvAttr ? uvAttr.offsetBytes / 4 : -1;
  const tanOffF = tanAttr ? tanAttr.offsetBytes / 4 : -1;
  const colOffF = colAttr ? colAttr.offsetBytes / 4 : -1;
  const uv1OffF = uv1Attr ? uv1Attr.offsetBytes / 4 : -1;
  const vc = buf.vertexCount;

  const positions = new Float32Array(vc * 3);
  const normals = nrmAttr ? new Float32Array(vc * 3) : undefined;
  const uvs = uvAttr ? new Float32Array(vc * 2) : undefined;
  const tangents = tanAttr ? new Float32Array(vc * 4) : undefined;
  const colors = colAttr ? new Float32Array(vc * 4) : undefined;
  const uv1 = uv1Attr ? new Float32Array(vc * 2) : undefined;

  const upper = new Matrix3().fromMatrix4(matrix);
  const ue = upper.elements;
  const flipWinding = upper.determinant() < 0;
  const normalMat = new Matrix3();
  if (!normalMat.normalFromMatrix4(matrix)) normalMat.identity();
  const ne = normalMat.elements;
  const v = new Vector3();

  for (let i = 0; i < vc; i++) {
    const p = readF3(buf.data, strideF, posOffF, i);
    v.set(p[0], p[1], p[2]);
    matrix.transformPoint(v, v);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;

    if (normals && nrmOffF >= 0) {
      const n = readF3(buf.data, strideF, nrmOffF, i);
      const nx = (ne[0] ?? 1) * n[0] + (ne[3] ?? 0) * n[1] + (ne[6] ?? 0) * n[2];
      const ny = (ne[1] ?? 0) * n[0] + (ne[4] ?? 1) * n[1] + (ne[7] ?? 0) * n[2];
      const nz = (ne[2] ?? 0) * n[0] + (ne[5] ?? 0) * n[1] + (ne[8] ?? 1) * n[2];
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    }

    if (uvs && uvOffF >= 0) {
      const uv = readF2(buf.data, strideF, uvOffF, i);
      uvs[i * 2] = uv[0];
      uvs[i * 2 + 1] = uv[1];
    }

    if (tangents && tanOffF >= 0) {
      const t = readF3(buf.data, strideF, tanOffF, i);
      const tx = (ue[0] ?? 1) * t[0] + (ue[3] ?? 0) * t[1] + (ue[6] ?? 0) * t[2];
      const ty = (ue[1] ?? 0) * t[0] + (ue[4] ?? 1) * t[1] + (ue[7] ?? 0) * t[2];
      const tz = (ue[2] ?? 0) * t[0] + (ue[5] ?? 0) * t[1] + (ue[8] ?? 1) * t[2];
      const len = Math.hypot(tx, ty, tz) || 1;
      const w = buf.data[i * strideF + tanOffF + 3] ?? 1;
      tangents[i * 4] = tx / len;
      tangents[i * 4 + 1] = ty / len;
      tangents[i * 4 + 2] = tz / len;
      tangents[i * 4 + 3] = flipWinding ? -w : w;
    }

    if (colors && colOffF >= 0) {
      const o = i * strideF + colOffF;
      colors[i * 4] = buf.data[o] ?? 1;
      colors[i * 4 + 1] = buf.data[o + 1] ?? 1;
      colors[i * 4 + 2] = buf.data[o + 2] ?? 1;
      colors[i * 4 + 3] = buf.data[o + 3] ?? 1;
    }

    if (uv1 && uv1OffF >= 0) {
      const uv = readF2(buf.data, strideF, uv1OffF, i);
      uv1[i * 2] = uv[0];
      uv1[i * 2 + 1] = uv[1];
    }
  }

  let nextIndices: IndexArray | undefined;
  if (prim.indices) {
    nextIndices =
      prim.indices instanceof Uint32Array
        ? new Uint32Array(prim.indices)
        : new Uint16Array(prim.indices);
    if (flipWinding && prim.topology === 'triangles') {
      for (let i = 0; i + 2 < nextIndices.length; i += 3) {
        const tmp = nextIndices[i + 1] ?? 0;
        nextIndices[i + 1] = nextIndices[i + 2] ?? 0;
        nextIndices[i + 2] = tmp;
      }
    }
  } else if (flipWinding && prim.topology === 'triangles') {
    const seq = new Array<number>(vc);
    for (let i = 0; i < vc; i++) seq[i] = i;
    for (let i = 0; i + 2 < vc; i += 3) {
      const tmp = seq[i + 1] ?? 0;
      seq[i + 1] = seq[i + 2] ?? 0;
      seq[i + 2] = tmp;
    }
    nextIndices = createIndexArray(seq, vc);
  }

  const nextBuf =
    tangents || colors || uv1
      ? createExtendedVertexBuffer({ positions, normals, uvs, tangents, colors, uv1 })
      : createInterleavedVertexBuffer(positions, normals, uvs);
  return new MeshPrimitive({
    id,
    vertices: nextBuf,
    indices: nextIndices,
    topology: prim.topology,
  });
}

/** Merge multiple triangle `MeshPrimitive`s (optionally baking per-item transforms) into one draw primitive. */
export function mergeMeshPrimitives(
  inputs: readonly (
    MeshPrimitive | { readonly primitive: MeshPrimitive; readonly matrix: Matrix4 }
  )[],
  id: string = 'merged',
): MeshPrimitive {
  if (inputs.length === 0) {
    return new MeshPrimitive({
      id,
      vertices: createInterleavedVertexBuffer([], [], []),
      indices: new Uint16Array(0),
      topology: 'triangles',
    });
  }
  const baked = inputs.map((item) =>
    item instanceof MeshPrimitive ? item : transformMeshPrimitive(item.primitive, item.matrix),
  );
  const hasSemantic = (s: string) => (p: MeshPrimitive) =>
    p.vertices.attributes.some((a) => a.semantic === s);
  const allNormals = baked.every(hasSemantic('NORMAL'));
  const allUvs = baked.every(hasSemantic('TEXCOORD_0'));
  const anyTangents = baked.some(hasSemantic('TANGENT'));
  const anyColors = baked.some(hasSemantic('COLOR_0'));
  const anyUv1 = baked.some(hasSemantic('TEXCOORD_1'));

  let totalVerts = 0;
  for (const p of baked) totalVerts += p.vertexCount;

  const positions = new Float32Array(totalVerts * 3);
  const normals = allNormals ? new Float32Array(totalVerts * 3) : undefined;
  const uvs = allUvs ? new Float32Array(totalVerts * 2) : undefined;
  const tangents = anyTangents ? new Float32Array(totalVerts * 4) : undefined;
  const colors = anyColors ? new Float32Array(totalVerts * 4) : undefined;
  const uv1 = anyUv1 ? new Float32Array(totalVerts * 2) : undefined;
  const indices: number[] = [];

  let vBase = 0;
  for (const p of baked) {
    const buf = p.vertices;
    const findOff = (s: string): number => {
      const a = buf.attributes.find((at) => at.semantic === s);
      return a ? a.offsetBytes / 4 : -1;
    };
    const posOffF = findOff('POSITION');
    if (posOffF < 0) continue;
    const strideF = buf.strideBytes / 4;
    const nrmOffF = normals ? findOff('NORMAL') : -1;
    const uvOffF = uvs ? findOff('TEXCOORD_0') : -1;
    const tanOffF = tangents ? findOff('TANGENT') : -1;
    const colOffF = colors ? findOff('COLOR_0') : -1;
    const uv1OffF = uv1 ? findOff('TEXCOORD_1') : -1;

    for (let i = 0; i < p.vertexCount; i++) {
      const dst = vBase + i;
      const d3 = dst * 3;
      const d2 = dst * 2;
      const d4 = dst * 4;
      const pt = readF3(buf.data, strideF, posOffF, i);
      positions[d3] = pt[0];
      positions[d3 + 1] = pt[1];
      positions[d3 + 2] = pt[2];
      if (normals && nrmOffF >= 0) {
        const n = readF3(buf.data, strideF, nrmOffF, i);
        normals[d3] = n[0];
        normals[d3 + 1] = n[1];
        normals[d3 + 2] = n[2];
      }
      if (uvs && uvOffF >= 0) {
        const uv = readF2(buf.data, strideF, uvOffF, i);
        uvs[d2] = uv[0];
        uvs[d2 + 1] = uv[1];
      }
      if (tangents) {
        const o = tanOffF >= 0 ? i * strideF + tanOffF : -1;
        tangents[d4] = o >= 0 ? (buf.data[o] ?? 1) : 1;
        tangents[d4 + 1] = o >= 0 ? (buf.data[o + 1] ?? 0) : 0;
        tangents[d4 + 2] = o >= 0 ? (buf.data[o + 2] ?? 0) : 0;
        tangents[d4 + 3] = o >= 0 ? (buf.data[o + 3] ?? 1) : 1;
      }
      if (colors) {
        const o = colOffF >= 0 ? i * strideF + colOffF : -1;
        colors[d4] = o >= 0 ? (buf.data[o] ?? 1) : 1;
        colors[d4 + 1] = o >= 0 ? (buf.data[o + 1] ?? 1) : 1;
        colors[d4 + 2] = o >= 0 ? (buf.data[o + 2] ?? 1) : 1;
        colors[d4 + 3] = o >= 0 ? (buf.data[o + 3] ?? 1) : 1;
      }
      if (uv1) {
        const o = uv1OffF >= 0 ? i * strideF + uv1OffF : -1;
        uv1[d2] = o >= 0 ? (buf.data[o] ?? 0) : 0;
        uv1[d2 + 1] = o >= 0 ? (buf.data[o + 1] ?? 0) : 0;
      }
    }

    if (p.indices) {
      for (let i = 0; i < p.indices.length; i++) indices.push(vBase + (p.indices[i] ?? 0));
    } else {
      for (let i = 0; i < p.vertexCount; i++) indices.push(vBase + i);
    }
    vBase += p.vertexCount;
  }

  const vertices =
    tangents || colors || uv1
      ? createExtendedVertexBuffer({ positions, normals, uvs, tangents, colors, uv1 })
      : createInterleavedVertexBuffer(positions, normals, uvs);
  return new MeshPrimitive({
    id,
    vertices,
    indices: createIndexArray(indices, totalVerts),
    topology: 'triangles',
  });
}

/** Convenience wrapper returning a single-primitive `Mesh` from merged primitives or transforms. */
export function mergeMeshes(
  id: string,
  name: string,
  inputs: readonly (
    MeshPrimitive | { readonly primitive: MeshPrimitive; readonly matrix: Matrix4 }
  )[],
): Mesh {
  return new Mesh(id, name, [mergeMeshPrimitives(inputs, `${id}_prim`)]);
}

export interface MeshRayHit {
  readonly distance: number;
  readonly primitiveIndex: number;
  readonly triangleIndex: number;
}

/**
 * Möller–Trumbore ray-triangle intersection against a `MeshPrimitive` (or all primitives in a `Mesh`).
 * Expects `localRay` in the mesh's local space and returns the closest hit with `t > 0`.
 */
export function intersectMeshRay(
  target: Mesh | MeshPrimitive,
  localRay: Ray,
  doubleSided: boolean = true,
): MeshRayHit | null {
  const prims = target instanceof Mesh ? target.primitives : [target];
  let bestT = Infinity;
  let bestPrim = -1;
  let bestTri = -1;
  const { x: ox, y: oy, z: oz } = localRay.origin;
  const { x: dx, y: dy, z: dz } = localRay.direction;

  for (let pi = 0; pi < prims.length; pi++) {
    const prim = prims[pi];
    if (!prim || prim.topology !== 'triangles' || prim.vertexCount < 3) continue;
    const posAttr = prim.vertices.attributes.find((a) => a.semantic === 'POSITION');
    if (!posAttr) continue;
    const data = prim.vertices.data;
    const strideF = prim.vertices.strideBytes / 4;
    const posOffF = posAttr.offsetBytes / 4;
    const indices = prim.indices;
    const triCount = prim.triangleCount;

    for (let t = 0; t < triCount; t++) {
      const a0 = getIndex(indices, t * 3) * strideF + posOffF;
      const a1 = getIndex(indices, t * 3 + 1) * strideF + posOffF;
      const a2 = getIndex(indices, t * 3 + 2) * strideF + posOffF;
      const v0x = data[a0] ?? 0;
      const v0y = data[a0 + 1] ?? 0;
      const v0z = data[a0 + 2] ?? 0;
      const e1x = (data[a1] ?? 0) - v0x;
      const e1y = (data[a1 + 1] ?? 0) - v0y;
      const e1z = (data[a1 + 2] ?? 0) - v0z;
      const e2x = (data[a2] ?? 0) - v0x;
      const e2y = (data[a2 + 1] ?? 0) - v0y;
      const e2z = (data[a2 + 2] ?? 0) - v0z;

      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (doubleSided ? Math.abs(det) < 1e-8 : det < 1e-8) continue;

      const invDet = 1 / det;
      const tx = ox - v0x;
      const ty = oy - v0y;
      const tz = oz - v0z;
      const u = (tx * px + ty * py + tz * pz) * invDet;
      if (u < 0 || u > 1) continue;

      const qx = ty * e1z - tz * e1y;
      const qy = tz * e1x - tx * e1z;
      const qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * invDet;
      if (v < 0 || u + v > 1) continue;

      const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
      if (dist > 1e-6 && dist < bestT) {
        bestT = dist;
        bestPrim = pi;
        bestTri = t;
      }
    }
  }
  return bestPrim >= 0
    ? { distance: bestT, primitiveIndex: bestPrim, triangleIndex: bestTri }
    : null;
}
