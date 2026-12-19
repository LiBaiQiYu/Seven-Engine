import { TWO_PI } from '@ure/math';
import type { Vec2Point } from './earcut';
import { MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface LatheOptions {
  readonly segments?: number | undefined;
  readonly phiStart?: number | undefined;
  readonly phiLength?: number | undefined;
  readonly id?: string | undefined;
}

/** Revolve a 2D `(radius, y)` profile around the `+Y` axis (matching Three.js `LatheGeometry`). */
export function createLatheGeometry(
  profile: readonly Vec2Point[],
  options: LatheOptions = {},
): MeshPrimitive {
  if (profile.length < 2) {
    return new MeshPrimitive({
      id: options.id ?? 'lathe',
      vertices: createInterleavedVertexBuffer([], [], []),
      indices: new Uint16Array(0),
      topology: 'triangles',
    });
  }
  const seg = Math.max(3, Math.floor(options.segments ?? 24));
  const phiStart = options.phiStart ?? 0;
  const phiLength = options.phiLength ?? TWO_PI;
  const pLen = profile.length;

  const profileNormals: Vec2Point[] = [];
  for (let j = 0; j < pLen; j++) {
    const a = profile[Math.max(0, j - 1)] ?? [0, 0];
    const b = profile[Math.min(pLen - 1, j + 1)] ?? [0, 0];
    const dr = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dr, dy) || 1;
    // Outward normal for bottom-to-top profile
    profileNormals.push([dy / len, -dr / len]);
  }

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const phi = phiStart + u * phiLength;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let j = 0; j < pLen; j++) {
      const pt = profile[j] ?? [0, 0];
      const pn = profileNormals[j] ?? [1, 0];
      const r = Math.max(0, pt[0]);
      pos.push(r * sinP, pt[1], r * cosP);
      nrm.push(pn[0] * sinP, pn[1], pn[0] * cosP);
      uvs.push(u, j / (pLen - 1));
    }
  }

  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < pLen - 1; j++) {
      const a = i * pLen + j;
      const b = (i + 1) * pLen + j;
      const c = b + 1;
      const d = a + 1;
      idx.push(a, b, d, b, c, d);
    }
  }

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'lathe',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}

export interface LoftOptions {
  /** Close each section ring back to vertex 0 (default `true`). */
  readonly closed?: boolean | undefined;
  readonly id?: string | undefined;
}

/** Loft a sequence of equal-length 3D cross-section rings into a continuous triangle surface. */
export function createLoftGeometry(
  sections: readonly (readonly (readonly [number, number, number])[])[],
  options: LoftOptions = {},
): MeshPrimitive {
  const sCount = sections.length;
  const rCount = sections[0]?.length ?? 0;
  const closed = options.closed ?? true;
  if (sCount < 2 || rCount < 2) {
    return new MeshPrimitive({
      id: options.id ?? 'loft',
      vertices: createInterleavedVertexBuffer([], [], []),
      indices: new Uint16Array(0),
      topology: 'triangles',
    });
  }

  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const ringCols = closed ? rCount + 1 : rCount;

  for (let s = 0; s < sCount; s++) {
    const ring = sections[s] ?? [];
    const v = s / (sCount - 1);
    for (let r = 0; r < ringCols; r++) {
      const pt = ring[r % rCount] ?? [0, 0, 0];
      pos.push(pt[0], pt[1], pt[2]);
      uvs.push(r / (ringCols - 1), v);
    }
  }

  for (let s = 0; s < sCount - 1; s++) {
    for (let r = 0; r < ringCols - 1; r++) {
      const a = s * ringCols + r;
      const b = a + 1;
      const c = a + ringCols;
      idx.push(a, b, c + 1, a, c + 1, c);
    }
  }

  const nrm = new Float32Array((pos.length / 3) * 3);
  const triCount = Math.floor(idx.length / 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] ?? 0;
    const i1 = idx[t * 3 + 1] ?? 0;
    const i2 = idx[t * 3 + 2] ?? 0;
    const abx = (pos[i1 * 3] ?? 0) - (pos[i0 * 3] ?? 0);
    const aby = (pos[i1 * 3 + 1] ?? 0) - (pos[i0 * 3 + 1] ?? 0);
    const abz = (pos[i1 * 3 + 2] ?? 0) - (pos[i0 * 3 + 2] ?? 0);
    const acx = (pos[i2 * 3] ?? 0) - (pos[i0 * 3] ?? 0);
    const acy = (pos[i2 * 3 + 1] ?? 0) - (pos[i0 * 3 + 1] ?? 0);
    const acz = (pos[i2 * 3 + 2] ?? 0) - (pos[i0 * 3 + 2] ?? 0);
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const vi of [i0, i1, i2]) {
      nrm[vi * 3] = (nrm[vi * 3] ?? 0) + nx;
      nrm[vi * 3 + 1] = (nrm[vi * 3 + 1] ?? 0) + ny;
      nrm[vi * 3 + 2] = (nrm[vi * 3 + 2] ?? 0) + nz;
    }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const len = Math.hypot(nrm[i] ?? 0, nrm[i + 1] ?? 0, nrm[i + 2] ?? 0);
    if (len > 1e-8) {
      nrm[i] = (nrm[i] ?? 0) / len;
      nrm[i + 1] = (nrm[i + 1] ?? 0) / len;
      nrm[i + 2] = (nrm[i + 2] ?? 0) / len;
    } else {
      nrm[i + 1] = 1;
    }
  }

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'loft',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}
