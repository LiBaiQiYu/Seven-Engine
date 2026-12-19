import { MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

/**
 * Recompute normals splitting vertices across edges sharper than `creaseAngleRad`
 * (hard-edge / smoothing-group support for CAD & industrial models).
 */
export function computeCreasedNormals(
  prim: MeshPrimitive,
  creaseAngleRad: number = Math.PI / 4,
  id: string = prim.id,
): MeshPrimitive {
  if (prim.topology !== 'triangles' || prim.triangleCount === 0) return prim;
  const buf = prim.vertices;
  const posAttr = buf.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return prim;
  const uvAttr = buf.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  const sf = buf.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const uOff = uvAttr ? uvAttr.offsetBytes / 4 : -1;
  const d = buf.data;
  const idx = prim.indices;
  const triCount = prim.triangleCount;
  const cosLimit = Math.cos(Math.max(0, Math.min(Math.PI, creaseAngleRad)));

  const getVi = (k: number) => (idx ? (idx[k] ?? 0) : k);
  const faceN = new Float32Array(triCount * 3);
  const vertTris: number[][] = Array.from({ length: buf.vertexCount }, () => []);

  for (let t = 0; t < triCount; t++) {
    const i0 = getVi(t * 3);
    const i1 = getVi(t * 3 + 1);
    const i2 = getVi(t * 3 + 2);
    const p0 = i0 * sf + pOff;
    const p1 = i1 * sf + pOff;
    const p2 = i2 * sf + pOff;
    const abx = (d[p1] ?? 0) - (d[p0] ?? 0);
    const aby = (d[p1 + 1] ?? 0) - (d[p0 + 1] ?? 0);
    const abz = (d[p1 + 2] ?? 0) - (d[p0 + 2] ?? 0);
    const acx = (d[p2] ?? 0) - (d[p0] ?? 0);
    const acy = (d[p2 + 1] ?? 0) - (d[p0 + 1] ?? 0);
    const acz = (d[p2 + 2] ?? 0) - (d[p0 + 2] ?? 0);
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    faceN[t * 3] = nx;
    faceN[t * 3 + 1] = ny;
    faceN[t * 3 + 2] = nz;
    vertTris[i0]?.push(t);
    vertTris[i1]?.push(t);
    vertTris[i2]?.push(t);
  }

  const outPos: number[] = [];
  const outNrm: number[] = [];
  const outUv: number[] | undefined = uvAttr ? [] : undefined;
  const outIdx: number[] = [];

  for (let t = 0; t < triCount; t++) {
    const fx = faceN[t * 3] ?? 0;
    const fy = faceN[t * 3 + 1] ?? 1;
    const fz = faceN[t * 3 + 2] ?? 0;
    for (let c = 0; c < 3; c++) {
      const vi = getVi(t * 3 + c);
      let sx = 0;
      let sy = 0;
      let sz = 0;
      const adj = vertTris[vi] ?? [];
      for (const nt of adj) {
        const nx = faceN[nt * 3] ?? 0;
        const ny = faceN[nt * 3 + 1] ?? 1;
        const nz = faceN[nt * 3 + 2] ?? 0;
        if (fx * nx + fy * ny + fz * nz >= cosLimit) {
          sx += nx;
          sy += ny;
          sz += nz;
        }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      const po = vi * sf + pOff;
      outPos.push(d[po] ?? 0, d[po + 1] ?? 0, d[po + 2] ?? 0);
      outNrm.push(sx / l, sy / l, sz / l);
      if (outUv && uOff >= 0) {
        const uo = vi * sf + uOff;
        outUv.push(d[uo] ?? 0, d[uo + 1] ?? 0);
      }
      outIdx.push(t * 3 + c);
    }
  }
  const vBuf = createInterleavedVertexBuffer(outPos, outNrm, outUv);
  return new MeshPrimitive({
    id,
    vertices: vBuf,
    indices: createIndexArray(outIdx, vBuf.vertexCount),
    topology: 'triangles',
  });
}

/** One-level uniform midpoint triangle subdivision (4x triangle count, smooth vertex positions). */
export function subdivideMeshMidpoint(prim: MeshPrimitive, id: string = prim.id): MeshPrimitive {
  if (prim.topology !== 'triangles' || prim.triangleCount === 0) return prim;
  const buf = prim.vertices;
  const posAttr = buf.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr) return prim;
  const nrmAttr = buf.attributes.find((a) => a.semantic === 'NORMAL');
  const uvAttr = buf.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  const sf = buf.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const nOff = nrmAttr ? nrmAttr.offsetBytes / 4 : -1;
  const uOff = uvAttr ? uvAttr.offsetBytes / 4 : -1;
  const d = buf.data;
  const idx = prim.indices;
  const getVi = (k: number) => (idx ? (idx[k] ?? 0) : k);

  const pos: number[] = [];
  const nrm: number[] | undefined = nrmAttr ? [] : undefined;
  const uvs: number[] | undefined = uvAttr ? [] : undefined;
  for (let i = 0; i < buf.vertexCount; i++) {
    const p = i * sf + pOff;
    pos.push(d[p] ?? 0, d[p + 1] ?? 0, d[p + 2] ?? 0);
    if (nrm && nOff >= 0) {
      const n = i * sf + nOff;
      nrm.push(d[n] ?? 0, d[n + 1] ?? 1, d[n + 2] ?? 0);
    }
    if (uvs && uOff >= 0) {
      const u = i * sf + uOff;
      uvs.push(d[u] ?? 0, d[u + 1] ?? 0);
    }
  }

  const edgeCache = new Map<string, number>();
  const midpoint = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}:${hi}`;
    const cached = edgeCache.get(key);
    if (cached !== undefined) return cached;
    const vIdx = pos.length / 3;
    pos.push(
      ((pos[a * 3] ?? 0) + (pos[b * 3] ?? 0)) * 0.5,
      ((pos[a * 3 + 1] ?? 0) + (pos[b * 3 + 1] ?? 0)) * 0.5,
      ((pos[a * 3 + 2] ?? 0) + (pos[b * 3 + 2] ?? 0)) * 0.5,
    );
    if (nrm) {
      const nx = (nrm[a * 3] ?? 0) + (nrm[b * 3] ?? 0);
      const ny = (nrm[a * 3 + 1] ?? 0) + (nrm[b * 3 + 1] ?? 0);
      const nz = (nrm[a * 3 + 2] ?? 0) + (nrm[b * 3 + 2] ?? 0);
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm.push(nx / l, ny / l, nz / l);
    }
    if (uvs) {
      uvs.push(
        ((uvs[a * 2] ?? 0) + (uvs[b * 2] ?? 0)) * 0.5,
        ((uvs[a * 2 + 1] ?? 0) + (uvs[b * 2 + 1] ?? 0)) * 0.5,
      );
    }
    edgeCache.set(key, vIdx);
    return vIdx;
  };

  const outIdx: number[] = [];
  for (let t = 0; t < prim.triangleCount; t++) {
    const a = getVi(t * 3);
    const b = getVi(t * 3 + 1);
    const c = getVi(t * 3 + 2);
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    outIdx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id,
    vertices: vBuf,
    indices: createIndexArray(outIdx, vBuf.vertexCount),
    topology: 'triangles',
  });
}
