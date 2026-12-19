import {
  CsgBspNode,
  type CsgPolygon,
  type CsgVertex,
  cloneCsgPolygon,
  computeCsgPlane,
} from './csg-bsp';
import { Mesh, MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export type CsgOp = 'union' | 'subtract' | 'intersect';

export interface CsgOptions {
  /** Coplanar/splitting plane tolerance in world units (default `1e-5`). */
  readonly epsilon?: number | undefined;
  /** Output mesh ID (defaults to `<op>-mesh`). */
  readonly id?: string | undefined;
  /** Output mesh name (defaults to `<op>`). */
  readonly name?: string | undefined;
  /** Recompute flat triangle normals instead of preserving interpolated input normals. */
  readonly recomputeNormals?: boolean | undefined;
}

const DEFAULT_CSG_EPSILON = 1e-5;
const MIN_TRI_AREA_SQ = 1e-22;

interface CsgBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

function computePolygonBounds(polygons: readonly CsgPolygon[]): CsgBounds | null {
  if (polygons.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of polygons) {
    for (const v of p.vertices) {
      const [x, y, z] = v.pos;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function boundsDisjoint(a: CsgBounds, b: CsgBounds, eps: number): boolean {
  return (
    a.maxX + eps < b.minX ||
    b.maxX + eps < a.minX ||
    a.maxY + eps < b.minY ||
    b.maxY + eps < a.minY ||
    a.maxZ + eps < b.minZ ||
    b.maxZ + eps < a.minZ
  );
}

function readPrimitivePolygons(prim: MeshPrimitive): CsgPolygon[] {
  if (prim.topology !== 'triangles') return [];
  const { vertices, indices } = prim;
  const posAttr = vertices.attributes.find((a) => a.semantic === 'POSITION');
  if (!posAttr || posAttr.type !== 'float32' || posAttr.components < 3) return [];
  const nrmAttr = vertices.attributes.find((a) => a.semantic === 'NORMAL');
  const uvAttr = vertices.attributes.find((a) => a.semantic === 'TEXCOORD_0');
  const hasNrm = Boolean(nrmAttr && nrmAttr.type === 'float32' && nrmAttr.components >= 3);
  const hasUv = Boolean(uvAttr && uvAttr.type === 'float32' && uvAttr.components >= 2);
  const sf = vertices.strideBytes / 4;
  const pOff = posAttr.offsetBytes / 4;
  const nOff = hasNrm && nrmAttr ? nrmAttr.offsetBytes / 4 : 0;
  const uOff = hasUv && uvAttr ? uvAttr.offsetBytes / 4 : 0;
  const data = vertices.data;

  const triCount = Math.floor((indices ? indices.length : vertices.vertexCount) / 3);
  const idxAt = (k: number) => (indices ? (indices[k] ?? 0) : k);
  const readPos = (vi: number): readonly [number, number, number] => {
    const base = vi * sf + pOff;
    return [data[base] ?? 0, data[base + 1] ?? 0, data[base + 2] ?? 0];
  };
  const readUv = (vi: number): readonly [number, number] => {
    if (!hasUv) return [0, 0];
    const base = vi * sf + uOff;
    return [data[base] ?? 0, data[base + 1] ?? 0];
  };
  const readNrm = (
    vi: number,
    fallback: readonly [number, number, number],
  ): readonly [number, number, number] => {
    if (!hasNrm) return fallback;
    const base = vi * sf + nOff;
    const nx = data[base] ?? 0;
    const ny = data[base + 1] ?? 0;
    const nz = data[base + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz);
    return len > 1e-12 ? [nx / len, ny / len, nz / len] : fallback;
  };

  const out: CsgPolygon[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = idxAt(t * 3);
    const i1 = idxAt(t * 3 + 1);
    const i2 = idxAt(t * 3 + 2);
    const p0 = readPos(i0);
    const p1 = readPos(i1);
    const p2 = readPos(i2);
    const stubVerts: CsgVertex[] = [
      { pos: p0, normal: [0, 1, 0], uv: [0, 0] },
      { pos: p1, normal: [0, 1, 0], uv: [0, 0] },
      { pos: p2, normal: [0, 1, 0], uv: [0, 0] },
    ];
    const plane = computeCsgPlane(stubVerts);
    if (!plane) continue;
    const fn = plane.normal;
    out.push({
      plane,
      vertices: [
        { pos: p0, normal: readNrm(i0, fn), uv: readUv(i0) },
        { pos: p1, normal: readNrm(i1, fn), uv: readUv(i1) },
        { pos: p2, normal: readNrm(i2, fn), uv: readUv(i2) },
      ],
    });
  }
  return out;
}

function targetToPolygons(target: Mesh | MeshPrimitive): CsgPolygon[] {
  if (target instanceof MeshPrimitive) {
    return readPrimitivePolygons(target);
  }
  const out: CsgPolygon[] = [];
  for (const prim of target.primitives) {
    const polys = readPrimitivePolygons(prim);
    for (const p of polys) out.push(p);
  }
  return out;
}

function runBooleanPolygons(
  op: CsgOp,
  aInput: readonly CsgPolygon[],
  bInput: readonly CsgPolygon[],
  epsilon: number,
): CsgPolygon[] {
  const eps = Math.max(1e-9, epsilon);
  const aBounds = computePolygonBounds(aInput);
  const bBounds = computePolygonBounds(bInput);

  if (!aBounds && !bBounds) return [];
  if (!aBounds) return op === 'union' ? bInput.map(cloneCsgPolygon) : [];
  if (!bBounds) return op === 'intersect' ? [] : aInput.map(cloneCsgPolygon);

  if (boundsDisjoint(aBounds, bBounds, eps)) {
    if (op === 'intersect') return [];
    if (op === 'subtract') return aInput.map(cloneCsgPolygon);
    return [...aInput.map(cloneCsgPolygon), ...bInput.map(cloneCsgPolygon)];
  }

  const a = CsgBspNode.fromPolygons(aInput.map(cloneCsgPolygon), eps);
  const b = CsgBspNode.fromPolygons(bInput.map(cloneCsgPolygon), eps);

  if (op === 'union') {
    a.clipTo(b, eps);
    b.clipTo(a, eps);
    b.invert();
    b.clipTo(a, eps);
    b.invert();
    a.build(b.allPolygons(), eps);
    return a.allPolygons();
  }

  if (op === 'subtract') {
    a.invert();
    a.clipTo(b, eps);
    b.clipTo(a, eps);
    b.invert();
    b.clipTo(a, eps);
    b.invert();
    a.build(b.allPolygons(), eps);
    a.invert();
    return a.allPolygons();
  }

  // intersect
  a.invert();
  b.clipTo(a, eps);
  b.invert();
  a.clipTo(b, eps);
  b.clipTo(a, eps);
  a.build(b.allPolygons(), eps);
  a.invert();
  return a.allPolygons();
}

function polygonsToPrimitive(
  polygons: readonly CsgPolygon[],
  id: string,
  recomputeNormals: boolean,
): MeshPrimitive | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let cursor = 0;

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const v0 = verts[0];
    if (!v0) continue;
    const fn = poly.plane.normal;
    for (let i = 1; i < verts.length - 1; i++) {
      const v1 = verts[i];
      const v2 = verts[i + 1];
      if (!v1 || !v2) continue;
      const abx = v1.pos[0] - v0.pos[0];
      const aby = v1.pos[1] - v0.pos[1];
      const abz = v1.pos[2] - v0.pos[2];
      const acx = v2.pos[0] - v0.pos[0];
      const acy = v2.pos[1] - v0.pos[1];
      const acz = v2.pos[2] - v0.pos[2];
      const cx = aby * acz - abz * acy;
      const cy = abz * acx - abx * acz;
      const cz = abx * acy - aby * acx;
      if (cx * cx + cy * cy + cz * cz <= MIN_TRI_AREA_SQ) continue;

      for (const v of [v0, v1, v2]) {
        positions.push(v.pos[0], v.pos[1], v.pos[2]);
        const n = recomputeNormals ? fn : v.normal;
        normals.push(n[0], n[1], n[2]);
        uvs.push(v.uv[0], v.uv[1]);
        indices.push(cursor++);
      }
    }
  }

  if (cursor === 0) return null;
  const vertexBuffer = createInterleavedVertexBuffer(positions, normals, uvs);
  return new MeshPrimitive({
    id,
    vertices: vertexBuffer,
    indices: createIndexArray(indices, vertexBuffer.vertexCount),
    topology: 'triangles',
  });
}

function polygonsSignedVolume(polygons: readonly CsgPolygon[]): number {
  let sum6 = 0;
  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const a = verts[0];
    if (!a) continue;
    const [ax, ay, az] = a.pos;
    for (let i = 1; i < verts.length - 1; i++) {
      const b = verts[i];
      const c = verts[i + 1];
      if (!b || !c) continue;
      const [bx, by, bz] = b.pos;
      const [cx, cy, cz] = c.pos;
      sum6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
  }
  return sum6 / 6;
}

/**
 * Compute signed volume of a closed triangle `Mesh` or `MeshPrimitive` using the divergence theorem
 * in Float64 (`> 0` for outward CCW winding).
 */
export function computeMeshSignedVolume(target: Mesh | MeshPrimitive): number {
  return polygonsSignedVolume(targetToPolygons(target));
}

/**
 * Immutable solid wrapper for chaining multiple CSG boolean operations without repeated
 * Float32 <-> Float64 conversions.
 */
export class CsgSolid {
  public readonly polygons: readonly CsgPolygon[];
  public readonly epsilon: number;

  private constructor(polygons: readonly CsgPolygon[], epsilon: number) {
    this.polygons = polygons;
    this.epsilon = epsilon;
  }

  public static fromMesh(mesh: Mesh, epsilon: number = DEFAULT_CSG_EPSILON): CsgSolid {
    return new CsgSolid(targetToPolygons(mesh), Math.max(1e-9, epsilon));
  }

  public static fromPrimitive(
    primitive: MeshPrimitive,
    epsilon: number = DEFAULT_CSG_EPSILON,
  ): CsgSolid {
    return new CsgSolid(targetToPolygons(primitive), Math.max(1e-9, epsilon));
  }

  public static fromPolygons(
    polygons: readonly CsgPolygon[],
    epsilon: number = DEFAULT_CSG_EPSILON,
  ): CsgSolid {
    return new CsgSolid(polygons.map(cloneCsgPolygon), Math.max(1e-9, epsilon));
  }

  public get polygonCount(): number {
    return this.polygons.length;
  }

  public union(other: CsgSolid, epsilon?: number): CsgSolid {
    const eps = epsilon ?? Math.max(this.epsilon, other.epsilon);
    return new CsgSolid(runBooleanPolygons('union', this.polygons, other.polygons, eps), eps);
  }

  public subtract(other: CsgSolid, epsilon?: number): CsgSolid {
    const eps = epsilon ?? Math.max(this.epsilon, other.epsilon);
    return new CsgSolid(runBooleanPolygons('subtract', this.polygons, other.polygons, eps), eps);
  }

  public intersect(other: CsgSolid, epsilon?: number): CsgSolid {
    const eps = epsilon ?? Math.max(this.epsilon, other.epsilon);
    return new CsgSolid(runBooleanPolygons('intersect', this.polygons, other.polygons, eps), eps);
  }

  public computeSignedVolume(): number {
    return polygonsSignedVolume(this.polygons);
  }

  public toPrimitive(
    id: string = 'csg-prim',
    recomputeNormals: boolean = false,
  ): MeshPrimitive | null {
    return polygonsToPrimitive(this.polygons, id, recomputeNormals);
  }

  public toMesh(options: CsgOptions = {}): Mesh {
    const id = options.id ?? 'csg-mesh';
    const name = options.name ?? id;
    const prim = polygonsToPrimitive(
      this.polygons,
      `${id}-prim`,
      options.recomputeNormals ?? false,
    );
    return new Mesh(id, name, prim ? [prim] : []);
  }
}

/** Run a CSG boolean operation (`'union' | 'subtract' | 'intersect'`) on two meshes or primitives. */
export function csgOperation(
  op: CsgOp,
  a: Mesh | MeshPrimitive,
  b: Mesh | MeshPrimitive,
  options: CsgOptions = {},
): Mesh {
  const eps = Math.max(1e-9, options.epsilon ?? DEFAULT_CSG_EPSILON);
  const polys = runBooleanPolygons(op, targetToPolygons(a), targetToPolygons(b), eps);
  const id = options.id ?? `csg-${op}`;
  const name = options.name ?? id;
  const prim = polygonsToPrimitive(polys, `${id}-prim`, options.recomputeNormals ?? false);
  return new Mesh(id, name, prim ? [prim] : []);
}

/** Compute the solid boolean union `A ∪ B` of two closed triangle meshes or primitives. */
export function csgUnion(
  a: Mesh | MeshPrimitive,
  b: Mesh | MeshPrimitive,
  options: CsgOptions = {},
): Mesh {
  return csgOperation('union', a, b, options);
}

/** Compute the solid boolean difference `A - B` of two closed triangle meshes or primitives. */
export function csgSubtract(
  a: Mesh | MeshPrimitive,
  b: Mesh | MeshPrimitive,
  options: CsgOptions = {},
): Mesh {
  return csgOperation('subtract', a, b, options);
}

/** Compute the solid boolean intersection `A ∩ B` of two closed triangle meshes or primitives. */
export function csgIntersect(
  a: Mesh | MeshPrimitive,
  b: Mesh | MeshPrimitive,
  options: CsgOptions = {},
): Mesh {
  return csgOperation('intersect', a, b, options);
}
