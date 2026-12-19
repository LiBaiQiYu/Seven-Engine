import { type AABB, type Matrix4, type Ray, Vector3 } from '@ure/math';
import type { MeshPrimitive } from './mesh';

/**
 * Oriented Bounding Box defined by center, three orthonormal local axes, and half-extents.
 */
export class OBB {
  public readonly center = new Vector3();
  public readonly halfExtents = new Vector3();
  public readonly axisX = new Vector3(1, 0, 0);
  public readonly axisY = new Vector3(0, 1, 0);
  public readonly axisZ = new Vector3(0, 0, 1);

  /** Build an OBB transforming a local `AABB` by a rigid/scaled 4x4 matrix. */
  public static fromAABBAndMatrix(aabb: AABB, matrix: Matrix4, out: OBB = new OBB()): OBB {
    const localCenter = aabb.getCenter(new Vector3());
    const localHalf = aabb.getSize(new Vector3()).scale(0.5);
    matrix.transformPoint(localCenter, out.center);

    const e = matrix.elements;
    const xLen = Math.hypot(e[0] ?? 0, e[1] ?? 0, e[2] ?? 0) || 1;
    const yLen = Math.hypot(e[4] ?? 0, e[5] ?? 0, e[6] ?? 0) || 1;
    const zLen = Math.hypot(e[8] ?? 0, e[9] ?? 0, e[10] ?? 0) || 1;
    out.axisX.set((e[0] ?? 0) / xLen, (e[1] ?? 0) / xLen, (e[2] ?? 0) / xLen);
    out.axisY.set((e[4] ?? 0) / yLen, (e[5] ?? 0) / yLen, (e[6] ?? 0) / yLen);
    out.axisZ.set((e[8] ?? 0) / zLen, (e[9] ?? 0) / zLen, (e[10] ?? 0) / zLen);
    out.halfExtents.set(localHalf.x * xLen, localHalf.y * yLen, localHalf.z * zLen);
    return out;
  }

  /** Ray-OBB slab intersection returning hit distance `>= 0` or `null`. */
  public intersectRay(ray: Ray): number | null {
    const px = this.center.x - ray.origin.x;
    const py = this.center.y - ray.origin.y;
    const pz = this.center.z - ray.origin.z;
    const axes = [this.axisX, this.axisY, this.axisZ] as const;
    const half = [this.halfExtents.x, this.halfExtents.y, this.halfExtents.z] as const;
    let tMin = -Infinity;
    let tMax = Infinity;
    for (let i = 0; i < 3; i++) {
      const a = axes[i] ?? this.axisX;
      const h = half[i] ?? 0;
      const e = a.x * px + a.y * py + a.z * pz;
      const f = a.x * ray.direction.x + a.y * ray.direction.y + a.z * ray.direction.z;
      if (Math.abs(f) > 1e-8) {
        let t1 = (e + h) / f;
        let t2 = (e - h) / f;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax || tMax < 0) return null;
      } else if (-e - h > 0 || -e + h < 0) {
        return null;
      }
    }
    return tMin >= 0 ? tMin : tMax >= 0 ? tMax : null;
  }
}

export interface ConvexHullResult {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * Deterministic 3D convex hull via incremental horizon expansion (robust for point clouds & mesh bounds).
 */
export function computeConvexHull(input: MeshPrimitive | ArrayLike<number>): ConvexHullResult {
  const pts: [number, number, number][] = [];
  if (input instanceof Object && 'vertices' in input) {
    const posAttr = input.vertices.attributes.find((a) => a.semantic === 'POSITION');
    if (posAttr) {
      const sf = input.vertices.strideBytes / 4;
      const off = posAttr.offsetBytes / 4;
      const d = input.vertices.data;
      for (let i = 0; i < input.vertexCount; i++) {
        pts.push([d[i * sf + off] ?? 0, d[i * sf + off + 1] ?? 0, d[i * sf + off + 2] ?? 0]);
      }
    }
  } else {
    for (let i = 0; i + 2 < input.length; i += 3) {
      pts.push([input[i] ?? 0, input[i + 1] ?? 0, input[i + 2] ?? 0]);
    }
  }
  if (pts.length < 4) return { vertices: new Float32Array(0), indices: new Uint32Array(0) };

  const sub = (a: readonly number[], b: readonly number[]) => [
    (a[0] ?? 0) - (b[0] ?? 0),
    (a[1] ?? 0) - (b[1] ?? 0),
    (a[2] ?? 0) - (b[2] ?? 0),
  ];
  const cross = (a: readonly number[], b: readonly number[]) => [
    (a[1] ?? 0) * (b[2] ?? 0) - (a[2] ?? 0) * (b[1] ?? 0),
    (a[2] ?? 0) * (b[0] ?? 0) - (a[0] ?? 0) * (b[2] ?? 0),
    (a[0] ?? 0) * (b[1] ?? 0) - (a[1] ?? 0) * (b[0] ?? 0),
  ];
  const dot = (a: readonly number[], b: readonly number[]) =>
    (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);

  let i0 = 0;
  for (let i = 1; i < pts.length; i++) {
    if ((pts[i]?.[0] ?? 0) < (pts[i0]?.[0] ?? 0)) i0 = i;
  }
  let i1 = i0;
  let bestD = -1;
  for (let i = 0; i < pts.length; i++) {
    const v = sub(pts[i] ?? [0, 0, 0], pts[i0] ?? [0, 0, 0]);
    const d2 = dot(v, v);
    if (d2 > bestD) {
      bestD = d2;
      i1 = i;
    }
  }
  if (bestD < 1e-12) return { vertices: new Float32Array(0), indices: new Uint32Array(0) };

  const e01 = sub(pts[i1] ?? [0, 0, 0], pts[i0] ?? [0, 0, 0]);
  let i2 = i0;
  let bestArea = -1;
  for (let i = 0; i < pts.length; i++) {
    const c = cross(e01, sub(pts[i] ?? [0, 0, 0], pts[i0] ?? [0, 0, 0]));
    const a2 = dot(c, c);
    if (a2 > bestArea) {
      bestArea = a2;
      i2 = i;
    }
  }
  if (bestArea < 1e-12) return { vertices: new Float32Array(0), indices: new Uint32Array(0) };

  const nBase = cross(e01, sub(pts[i2] ?? [0, 0, 0], pts[i0] ?? [0, 0, 0]));
  let i3 = i0;
  let bestVol = -1;
  for (let i = 0; i < pts.length; i++) {
    const v = Math.abs(dot(nBase, sub(pts[i] ?? [0, 0, 0], pts[i0] ?? [0, 0, 0])));
    if (v > bestVol) {
      bestVol = v;
      i3 = i;
    }
  }
  if (bestVol < 1e-9) return { vertices: new Float32Array(0), indices: new Uint32Array(0) };

  const p0 = pts[i0] ?? [0, 0, 0];
  const p1 = pts[i1] ?? [0, 0, 0];
  const p2 = pts[i2] ?? [0, 0, 0];
  const p3 = pts[i3] ?? [0, 0, 0];
  const cx = (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25;
  const cy = (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25;
  const cz = (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25;
  const centroid = [cx, cy, cz];

  interface Face {
    a: number;
    b: number;
    c: number;
    n: number[];
    d: number;
  }
  const makeFace = (a: number, b: number, c: number): Face => {
    const pa = pts[a] ?? [0, 0, 0];
    const pb = pts[b] ?? [0, 0, 0];
    const pc = pts[c] ?? [0, 0, 0];
    let n = cross(sub(pb, pa), sub(pc, pa));
    const l = Math.hypot(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0) || 1;
    n = [(n[0] ?? 0) / l, (n[1] ?? 0) / l, (n[2] ?? 0) / l];
    if (dot(n, sub(pa, centroid)) < 0) {
      n = [-(n[0] ?? 0), -(n[1] ?? 0), -(n[2] ?? 0)];
      return { a, b: c, c: b, n, d: dot(n, pa) };
    }
    return { a, b, c, n, d: dot(n, pa) };
  };

  let faces: Face[] = [
    makeFace(i0, i1, i2),
    makeFace(i0, i1, i3),
    makeFace(i1, i2, i3),
    makeFace(i2, i0, i3),
  ];

  const eps = 1e-6;
  for (let pi = 0; pi < pts.length; pi++) {
    if (pi === i0 || pi === i1 || pi === i2 || pi === i3) continue;
    const p = pts[pi] ?? [0, 0, 0];
    const visible: boolean[] = faces.map((f) => dot(f.n, p) - f.d > eps);
    if (!visible.some(Boolean)) continue;

    const edgeCount = new Map<string, [number, number]>();
    const addEdge = (u: number, v: number) => {
      const rev = `${v}:${u}`;
      if (edgeCount.has(rev)) edgeCount.delete(rev);
      else edgeCount.set(`${u}:${v}`, [u, v]);
    };
    const nextFaces: Face[] = [];
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      if (!f) continue;
      if (visible[fi]) {
        addEdge(f.a, f.b);
        addEdge(f.b, f.c);
        addEdge(f.c, f.a);
      } else {
        nextFaces.push(f);
      }
    }
    for (const [u, v] of edgeCount.values()) {
      nextFaces.push(makeFace(u, v, pi));
    }
    faces = nextFaces;
  }

  const vertMap = new Map<number, number>();
  const outVerts: number[] = [];
  const outIdx: number[] = [];
  const remap = (orig: number): number => {
    const found = vertMap.get(orig);
    if (found !== undefined) return found;
    const p = pts[orig] ?? [0, 0, 0];
    const idx = outVerts.length / 3;
    outVerts.push(p[0], p[1], p[2]);
    vertMap.set(orig, idx);
    return idx;
  };
  for (const f of faces) {
    outIdx.push(remap(f.a), remap(f.b), remap(f.c));
  }
  return { vertices: new Float32Array(outVerts), indices: new Uint32Array(outIdx) };
}
