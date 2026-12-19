import {
  MeshPrimitive,
  type Vec2Point,
  circleLoop2D,
  computeVertexNormals,
  createBoxGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  createRoundedBoxGeometry,
  createTorusGeometry,
  createTubeGeometry,
  extrudeShape2D,
  mergeMeshPrimitives,
  rectLoop2D,
  resamplePolylineUniform,
  roundedRectLoop2D,
  sampleFilletPolyline,
  transformMeshPrimitive,
} from '@ure/geometry';
import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { Material } from '@ure/renderer-core';
import type { AirflowPathDef, Vec3Tuple } from './data';

export const W = 129;
export const H = 318;
export const D = 337;
export const T = 1.2;

/**
 * Reflection matrix converting Three.js model mm coords `(x, y, z)` into mirrored right-handed
 * world-local coords `(-x, y, z)`. `transformMeshPrimitive` flips triangle winding & normal matrix
 * automatically so every runtime draw call has `det > 0` and exact CCW culling/shadows.
 */
const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

function composeTRS(
  px: number,
  py: number,
  pz: number,
  rx: number = 0,
  ry: number = 0,
  rz: number = 0,
  sx: number = 1,
  sy: number = 1,
  sz: number = 1,
): Matrix4 {
  const q = new Quaternion().fromEuler(rx, ry, rz);
  return new Matrix4().compose(new Vector3(px, py, pz), q, new Vector3(sx, sy, sz));
}

function firstPrim(mesh: { readonly primitives: readonly MeshPrimitive[] }): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error('Expected non-empty mesh primitive list');
  return p;
}

const ZERO_V2: Vec2Point = [0, 0];
const ZERO_V3: Vec3Tuple = [0, 0, 0];

function mirrorPrim(prim: MeshPrimitive, localMatrix?: Matrix4): MeshPrimitive {
  if (localMatrix) {
    const combined = new Matrix4().multiplyMatrices(MIRROR_X, localMatrix);
    return transformMeshPrimitive(prim, combined);
  }
  return transformMeshPrimitive(prim, MIRROR_X);
}

/* ---------------- lightweight scene node ---------------- */

export interface GeoNode {
  id: string;
  position: [number, number, number];
  rotation: [number, number, number];
  visible: boolean;
  children: GeoNode[];
  mesh?: {
    primitive: MeshPrimitive;
    material: Material;
    castShadow: boolean;
    receiveShadow: boolean;
    tag?: string;
    route?: { id: string; links: readonly string[] };
  };
  instanced?: {
    id: string;
    primitive: MeshPrimitive;
    material: Material;
    localMatrices: Matrix4[];
    castShadow: boolean;
    receiveShadow: boolean;
  };
  worldMatrix: Matrix4;
  partId?: string;
}

let nodeSeq = 1;
let instSeq = 1;

export function createNode(name: string = 'group'): GeoNode {
  return {
    id: `${name}_${nodeSeq++}`,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    visible: true,
    children: [],
    worldMatrix: new Matrix4(),
  };
}

export function addChild(parent: GeoNode, child: GeoNode | null | undefined): GeoNode {
  if (child) parent.children.push(child);
  return parent;
}

export function grp(...children: (GeoNode | null | undefined)[]): GeoNode {
  const g = createNode('grp');
  for (const c of children) if (c) g.children.push(c);
  return g;
}

export function meshNode(
  primitive: MeshPrimitive,
  material: Material,
  name: string = 'mesh',
): GeoNode {
  const n = createNode(name);
  n.mesh = {
    primitive,
    material,
    castShadow: material.castShadow,
    receiveShadow: material.receiveShadow,
  };
  return n;
}

export function instancedNode(
  primitive: MeshPrimitive,
  material: Material,
  localMatrices: Matrix4[],
  name: string = 'inst',
): GeoNode {
  const n = createNode(name);
  n.instanced = {
    id: `${name}_batch_${instSeq++}`,
    primitive,
    material,
    localMatrices,
    castShadow: material.castShadow,
    receiveShadow: material.receiveShadow,
  };
  return n;
}

export function traverseNodes(root: GeoNode, visitor: (node: GeoNode) => void): void {
  visitor(root);
  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i];
    if (child) traverseNodes(child, visitor);
  }
}

export function updateNodeMatrices(node: GeoNode, parentWorld?: Matrix4): void {
  const local = composeTRS(
    node.position[0],
    node.position[1],
    node.position[2],
    node.rotation[0],
    node.rotation[1],
    node.rotation[2],
  );
  if (parentWorld) node.worldMatrix.multiplyMatrices(parentWorld, local);
  else node.worldMatrix.copy(local);
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (child) updateNodeMatrices(child, node.worldMatrix);
  }
}

/* ---------------- 2D shape helpers ---------------- */

export interface Shape2D {
  outer: Vec2Point[];
  holes: Vec2Point[][];
}

export function rectPath(x0: number, y0: number, x1: number, y1: number): Vec2Point[] {
  return rectLoop2D(x0, y0, x1, y1);
}

export function roundedRectPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  seg: number = 6,
): Vec2Point[] {
  return roundedRectLoop2D(x0, y0, x1, y1, r, seg);
}

export function circlePath(cx: number, cy: number, r: number, seg: number = 24): Vec2Point[] {
  return circleLoop2D(cx, cy, r, seg);
}

export function polyArea(poly: readonly Vec2Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] ?? ZERO_V2;
    const b = poly[(i + 1) % poly.length] ?? ZERO_V2;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) * 0.5;
}

/** Sutherland–Hodgman clip of a convex polygon against an axis-aligned rectangle. */
export function clipPoly(
  poly: readonly Vec2Point[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Vec2Point[] {
  const edges: readonly [(p: Vec2Point) => boolean, (a: Vec2Point, b: Vec2Point) => Vec2Point][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out: Vec2Point[] = [...poly];
  for (const [inside, cut] of edges) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i] ?? ZERO_V2;
      const b = inp[(i + 1) % inp.length] ?? ZERO_V2;
      const ia = inside(a);
      const ib = inside(b);
      if (ia && ib) out.push(b);
      else if (ia && !ib) out.push(cut(a, b));
      else if (!ia && ib) {
        out.push(cut(a, b));
        out.push(b);
      }
    }
    if (out.length < 3) return [];
  }
  return out;
}

/* ---------------- 3D primitive builders (model mm -> mirrored CCW) ---------------- */

export function box(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  mat: Material,
): GeoNode {
  const prim = firstPrim(
    createBoxGeometry({
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0),
      depth: Math.abs(z1 - z0),
    }),
  );
  const m = composeTRS((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
  return meshNode(mirrorPrim(prim, m), mat, 'box');
}

export function rbox(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  r: number,
  mat: Material,
  seg: number = 3,
): GeoNode {
  const prim = createRoundedBoxGeometry({
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
    depth: Math.abs(z1 - z0),
    radius: r,
    segments: seg,
  });
  const m = composeTRS((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
  return meshNode(mirrorPrim(prim, m), mat, 'rbox');
}

export function cyl(
  r: number,
  len: number,
  mat: Material,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'x',
  seg: number = 24,
  rTop: number | null = null,
): GeoNode {
  const prim = firstPrim(
    createCylinderGeometry({
      radiusTop: rTop === null ? r : rTop,
      radiusBottom: r,
      height: len,
      radialSegments: seg,
    }),
  );
  const rz = axis === 'x' ? -Math.PI / 2 : 0;
  const rx = axis === 'z' ? Math.PI / 2 : 0;
  const m = composeTRS(x, y, z, rx, 0, rz);
  return meshNode(mirrorPrim(prim, m), mat, 'cyl');
}

export function torus(
  R: number,
  tubeR: number,
  mat: Material,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'x',
  radialSeg: number = 6,
  tubularSeg: number = 48,
): GeoNode {
  const prim = createTorusGeometry({
    radius: R,
    tubeRadius: tubeR,
    radialSegments: radialSeg,
    tubularSegments: tubularSeg,
  });
  const ry = axis === 'x' ? Math.PI / 2 : 0;
  const rx = axis === 'y' ? Math.PI / 2 : 0;
  const m = composeTRS(x, y, z, rx, ry, 0);
  return meshNode(mirrorPrim(prim, m), mat, 'torus');
}

export function ring(
  rIn: number,
  rOut: number,
  len: number,
  mat: Material,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'x',
  seg: number = 32,
): GeoNode {
  const raw = extrudeShape2D(circleLoop2D(0, 0, rOut, seg), [circleLoop2D(0, 0, rIn, seg)], {
    depth: len,
    bevel: 0,
  });
  const center = new Matrix4().makeTranslation(0, 0, -len * 0.5);
  const ry = axis === 'x' ? Math.PI / 2 : 0;
  const rx = axis === 'y' ? -Math.PI / 2 : 0;
  const place = composeTRS(x, y, z, rx, ry, 0);
  const m = new Matrix4().multiplyMatrices(place, center);
  return meshNode(mirrorPrim(raw, m), mat, 'ring');
}

/**
 * Extrude a 2D shape into a plate lying in a world plane (model coordinates):
 * - `'xy'`: u->x, v->y, extruded along +z from `at`
 * - `'yz'`: u->z, v->y, extruded along +x from `at`
 * - `'xz'`: u->x, v->z, extruded along +y from `at`
 */
export function plateIn(
  plane: 'xy' | 'yz' | 'xz',
  shape: Shape2D,
  depth: number,
  mat: Material,
  at: number,
  opts: { bevel?: number } = {},
): GeoNode {
  const raw = extrudeShape2D(shape.outer, shape.holes, {
    depth,
    bevel: opts.bevel ?? 0,
  });
  let m: Matrix4;
  if (plane === 'yz') {
    m = composeTRS(at + depth, 0, 0, 0, -Math.PI / 2, 0);
  } else if (plane === 'xz') {
    m = composeTRS(0, at + depth, 0, Math.PI / 2, 0, 0);
  } else {
    m = composeTRS(0, 0, at);
  }
  return meshNode(mirrorPrim(raw, m), mat, 'plate');
}

/** Perforated mesh plane with top-left `(0,0)` canvas UV orientation. */
export function meshSheet(
  w: number,
  h: number,
  mat: Material,
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number = 0,
): GeoNode {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const prim = createQuadPrimitive(hw, hh);
  const m = composeTRS(x, y, z, rx, ry, rz);
  return meshNode(mirrorPrim(prim, m), mat, 'meshSheet');
}

/** Flat textured quad in XY plane facing `+Z`, with top-left UV `(0,0)` for HTML Canvas textures. */
function createQuadPrimitive(halfW: number, halfH: number): MeshPrimitive {
  const positions = [-halfW, -halfH, 0, halfW, -halfH, 0, halfW, halfH, 0, -halfW, halfH, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  // Top vertices (y = +halfH) map to canvas row 0 (v = 0)
  const uvs = [0, 1, 1, 1, 1, 0, 0, 0];
  return new MeshPrimitive({
    id: 'quad',
    vertices: createInterleavedVertexBuffer(positions, normals, uvs),
    indices: createIndexArray([0, 1, 2, 0, 2, 3], 4),
    topology: 'triangles',
  });
}

/** Flat label on a face with outward model normal `n`. Guaranteed upright and un-mirrored on both backends. */
export function labelPlane(
  w: number,
  h: number,
  mat: Material,
  nModel: Vec3Tuple,
  posModel: Vec3Tuple,
  vertical: boolean = false,
): GeoNode {
  const N = new Vector3(-nModel[0], nModel[1], nModel[2]).normalize();
  const U = vertical ? new Vector3(0, 1, 0) : new Vector3(N.z, 0, -N.x);
  if (U.lengthSq() < 1e-6) U.set(1, 0, 0);
  U.normalize();
  const V = new Vector3().crossVectors(N, U).normalize();

  const hw = w * 0.5;
  const hh = h * 0.5;
  const cx = -posModel[0];
  const cy = posModel[1];
  const cz = posModel[2];

  const corners: readonly [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const [du, dv] of corners) {
    pos.push(cx + U.x * du + V.x * dv, cy + U.y * du + V.y * dv, cz + U.z * du + V.z * dv);
    nrm.push(N.x, N.y, N.z);
  }
  const uvs = [0, 1, 1, 1, 1, 0, 0, 0];
  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  const prim = new MeshPrimitive({
    id: 'label',
    vertices: vBuf,
    indices: createIndexArray([0, 1, 2, 0, 2, 3], 4),
    topology: 'triangles',
  });
  return meshNode(prim, mat, 'label');
}

/* ---------------- instanced stacks & screws ---------------- */

export function finStack(opts: {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
  normal?: 'x' | 'y' | 'z';
  thick?: number;
  pitch?: number;
  mat: Material;
}): GeoNode {
  const { x0, x1, y0, y1, z0, z1, normal = 'z', thick = 0.4, pitch = 2.2, mat } = opts;
  const len = normal === 'z' ? z1 - z0 : normal === 'y' ? y1 - y0 : x1 - x0;
  const count = Math.max(1, Math.round(len / pitch));
  const finPrim = firstPrim(
    normal === 'z'
      ? createBoxGeometry({ width: x1 - x0, height: y1 - y0, depth: thick })
      : normal === 'y'
        ? createBoxGeometry({ width: x1 - x0, height: thick, depth: z1 - z0 })
        : createBoxGeometry({ width: thick, height: y1 - y0, depth: z1 - z0 }),
  );

  const localMatrices: Matrix4[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const mx = normal === 'x' ? x0 + t * len : (x0 + x1) * 0.5;
    const my = normal === 'y' ? y0 + t * len : (y0 + y1) * 0.5;
    const mz = normal === 'z' ? z0 + t * len : (z0 + z1) * 0.5;
    localMatrices.push(composeTRS(-mx, my, mz));
  }
  return instancedNode(finPrim, mat, localMatrices, 'fins');
}

export function screwSet(
  list: readonly Vec3Tuple[],
  matHead: Material,
  matSlot: Material,
  r: number = 1.7,
  h: number = 0.9,
  axis: 'x' | 'y' | 'z' = 'x',
): GeoNode {
  const g = createNode('screws');
  const headPrim = firstPrim(
    createCylinderGeometry({ radiusTop: r, radiusBottom: r, height: h, radialSegments: 14 }),
  );
  const slotPrim = firstPrim(
    createBoxGeometry({ width: r * 1.5, height: h * 0.5, depth: r * 0.28 }),
  );

  const rz = axis === 'x' ? -Math.PI / 2 : 0;
  const rx = axis === 'z' ? Math.PI / 2 : 0;
  const q1 = new Quaternion().fromEuler(rx, 0, rz);
  const q2 = new Quaternion().multiplyQuaternions(
    q1,
    new Quaternion().fromEuler(0, Math.PI / 2, 0),
  );
  const one = new Vector3(1, 1, 1);

  const headMats: Matrix4[] = [];
  const slotMats: Matrix4[] = [];
  for (const [px, py, pz] of list) {
    const pos = new Vector3(-px, py, pz);
    headMats.push(new Matrix4().compose(pos, q1, one));
    slotMats.push(new Matrix4().compose(pos, q1, one));
    slotMats.push(new Matrix4().compose(pos, q2, one));
  }
  g.children.push(instancedNode(headPrim, matHead, headMats, 'screw_heads'));
  g.children.push(instancedNode(slotPrim, matSlot, slotMats, 'screw_slots'));
  return g;
}

/* ---------------- fan blades & rotors ---------------- */

export function slabFromGrid(P: readonly (readonly Vec3Tuple[])[], thick: number): MeshPrimitive {
  const R = P.length;
  const C = P[0]?.length ?? 0;
  const N: Vector3[][] = [];
  for (let r = 0; r < R; r++) {
    const rowP = P[r] ?? [];
    const rowPrev = P[Math.max(0, r - 1)] ?? rowP;
    const rowNext = P[Math.min(R - 1, r + 1)] ?? rowP;
    const row: Vector3[] = [];
    for (let c = 0; c < C; c++) {
      const pu0 = rowP[Math.max(0, c - 1)] ?? ZERO_V3;
      const pu1 = rowP[Math.min(C - 1, c + 1)] ?? ZERO_V3;
      const pv0 = rowPrev[c] ?? ZERO_V3;
      const pv1 = rowNext[c] ?? ZERO_V3;
      const u = new Vector3(pu1[0] - pu0[0], pu1[1] - pu0[1], pu1[2] - pu0[2]);
      const v = new Vector3(pv1[0] - pv0[0], pv1[1] - pv0[1], pv1[2] - pv0[2]);
      const n = new Vector3().crossVectors(u, v);
      if (n.lengthSq() < 1e-12) n.set(0, 0, 1);
      n.normalize();
      row.push(n);
    }
    N.push(row);
  }
  const pos: number[] = [];
  const idx: number[] = [];
  const push = (p: Vec3Tuple): void => {
    pos.push(p[0], p[1], p[2]);
  };
  const off = (r: number, c: number, s: number): Vec3Tuple => {
    const p = P[r]?.[c] ?? ZERO_V3;
    const n = N[r]?.[c] ?? new Vector3(0, 0, 1);
    return [p[0] + n.x * s, p[1] + n.y * s, p[2] + n.z * s];
  };
  for (const s of [1, -1]) {
    const base = pos.length / 3;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) push(off(r, c, s * thick * 0.5));
    for (let r = 0; r < R - 1; r++) {
      for (let c = 0; c < C - 1; c++) {
        const a = base + r * C + c;
        const b = a + 1;
        const d = a + C;
        const e = d + 1;
        if (s > 0) idx.push(a, d, b, b, d, e);
        else idx.push(a, b, d, b, e, d);
      }
    }
  }
  const strip = (list: readonly (readonly [number, number])[]): void => {
    const base = pos.length / 3;
    for (const [r, c] of list) {
      push(off(r, c, thick * 0.5));
      push(off(r, c, -thick * 0.5));
    }
    for (let i = 0; i < list.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  const row0: [number, number][] = [];
  const rowN: [number, number][] = [];
  const col0: [number, number][] = [];
  const colN: [number, number][] = [];
  for (let c = 0; c < C; c++) {
    row0.push([0, c]);
    rowN.push([R - 1, C - 1 - c]);
  }
  for (let r = 0; r < R; r++) {
    col0.push([R - 1 - r, 0]);
    colN.push([r, C - 1]);
  }
  strip(row0);
  strip(rowN);
  strip(col0);
  strip(colN);

  const vCount = pos.length / 3;
  const uvs = new Float32Array(vCount * 2);
  const rawBuf = createInterleavedVertexBuffer(pos, undefined, uvs);
  const indexArr = createIndexArray(idx, vCount);
  const withNormals = computeVertexNormals(rawBuf, indexArr);
  return new MeshPrimitive({
    id: 'blade',
    vertices: withNormals,
    indices: indexArr,
    topology: 'triangles',
  });
}

export function axialBladeGeometry(opts: {
  rIn: number;
  rOut: number;
  chordIn: number;
  chordOut: number;
  pitchIn: number;
  pitchOut: number;
  sweep?: number;
  thick?: number;
  R?: number;
  C?: number;
}): MeshPrimitive {
  const {
    rIn,
    rOut,
    chordIn,
    chordOut,
    pitchIn,
    pitchOut,
    sweep = 0.35,
    thick = 1.2,
    R = 7,
    C = 6,
  } = opts;
  const P: Vec3Tuple[][] = [];
  for (let i = 0; i <= R; i++) {
    const t = i / R;
    const r = rIn + (rOut - rIn) * t;
    const chord = chordIn + (chordOut - chordIn) * Math.pow(t, 0.8);
    const pitch = pitchIn + (pitchOut - pitchIn) * t;
    const th0 = sweep * (1 - t) * (1 - t);
    const row: Vec3Tuple[] = [];
    for (let j = 0; j <= C; j++) {
      const s = j / C - 0.5;
      const th = th0 + (s * chord * Math.cos(pitch)) / r;
      const z = s * chord * Math.sin(pitch);
      row.push([r * Math.cos(th), r * Math.sin(th), z]);
    }
    P.push(row);
  }
  return slabFromGrid(P, thick);
}

export function radialBladeGeometry(opts: {
  rIn: number;
  rOut: number;
  z0: number;
  z1: number;
  curve?: number;
  thick?: number;
  R?: number;
  C?: number;
}): MeshPrimitive {
  const { rIn, rOut, z0, z1, curve = 0.9, thick = 1.0, R = 6, C = 3 } = opts;
  const P: Vec3Tuple[][] = [];
  for (let i = 0; i <= R; i++) {
    const t = i / R;
    const r = rIn + (rOut - rIn) * t;
    const th = curve * t * t;
    const row: Vec3Tuple[] = [];
    for (let j = 0; j <= C; j++) {
      row.push([r * Math.cos(th), r * Math.sin(th), z0 + (z1 - z0) * (j / C)]);
    }
    P.push(row);
  }
  return slabFromGrid(P, thick);
}

/**
 * Rotor in a local right-handed frame (spin axis = local `+Z`, hub + N blades merged).
 * Placed in world-local space via a holder rotated `-PI/2` around Y so `+Z` points towards `-X` (side B).
 */
export function makeRotorNode(opts: {
  hubR: number;
  hubLen: number;
  hubX?: number;
  blades: number;
  bladeGeo: MeshPrimitive;
  mat: Material;
  modelX: number;
  modelY: number;
  modelZ: number;
  spinZ?: number;
}): { holder: GeoNode; spin: GeoNode } {
  const hubPrim = firstPrim(
    createCylinderGeometry({
      radiusTop: opts.hubR,
      radiusBottom: opts.hubR,
      height: opts.hubLen,
      radialSegments: 28,
    }),
  );
  const items: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [
    { primitive: hubPrim, matrix: composeTRS(0, 0, opts.hubX ?? 0, Math.PI / 2, 0, 0) },
  ];
  const step = (Math.PI * 2) / opts.blades;
  for (let i = 0; i < opts.blades; i++) {
    items.push({ primitive: opts.bladeGeo, matrix: composeTRS(0, 0, 0, 0, 0, i * step) });
  }
  const merged = mergeMeshPrimitives(items, 'rotor');
  const rotorNode = meshNode(merged, opts.mat, 'rotor');
  const spin = createNode('spin');
  spin.position = [0, 0, opts.spinZ ?? 0];
  spin.children.push(rotorNode);
  const holder = createNode('rotorHolder');
  holder.position = [-opts.modelX, opts.modelY, opts.modelZ];
  holder.rotation = [0, -Math.PI / 2, 0];
  holder.children.push(spin);
  return { holder, spin };
}

/* ---------------- curved tubes & cables ---------------- */

export function tube(
  pts: readonly Vec3Tuple[],
  r: number,
  mat: Material,
  radial: number = 8,
): GeoNode {
  const sampled = sampleFilletPolyline(pts, 9, 6);
  const prim = createTubeGeometry(sampled, { radius: r, radialSegments: radial, capEnds: false });
  return meshNode(mirrorPrim(prim), mat, 'cable');
}

export function sampleAirflowPath(def: AirflowPathDef, samples: number = 140) {
  const filleted = sampleFilletPolyline(def.pts, 16, 8);
  const mirrored: Vec3Tuple[] = filleted.map((p) => [-p[0], p[1], p[2]]);
  const res = resamplePolylineUniform(mirrored, samples);
  return { ...def, table: res.points, length: res.length };
}

/* ---------------- port builders (model local frame: opening +Z, body -Z) ---------------- */

function portMatrix(
  dir: '+x' | '-x' | '+y' | '-y' | '+z' | '-z',
  x: number,
  y: number,
  z: number,
): Matrix4 {
  let rx = 0;
  let ry = 0;
  if (dir === '-z') ry = Math.PI;
  else if (dir === '+x') ry = Math.PI / 2;
  else if (dir === '-x') ry = -Math.PI / 2;
  else if (dir === '+y') rx = -Math.PI / 2;
  else if (dir === '-y') rx = Math.PI / 2;
  return composeTRS(x, y, z, rx, ry, 0);
}

interface PortPart {
  prim: MeshPrimitive;
  mat: Material;
}

function makePort(
  parts: readonly PortPart[],
  x: number,
  y: number,
  z: number,
  dir: '+x' | '-x' | '+y' | '-y' | '+z' | '-z',
  name: string,
): GeoNode {
  const g = createNode(name);
  const place = portMatrix(dir, x, y, z);
  for (const part of parts) {
    g.children.push(meshNode(mirrorPrim(part.prim, place), part.mat, name));
  }
  return g;
}

function boxP(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  r = 0,
): MeshPrimitive {
  const raw =
    r > 0
      ? createRoundedBoxGeometry({
          width: x1 - x0,
          height: y1 - y0,
          depth: z1 - z0,
          radius: r,
          segments: 2,
        })
      : firstPrim(createBoxGeometry({ width: x1 - x0, height: y1 - y0, depth: z1 - z0 }));
  return transformMeshPrimitive(
    raw,
    new Matrix4().makeTranslation((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5),
  );
}

function portShellParts(
  w: number,
  h: number,
  depth: number,
  shellMat: Material,
  cavMat: Material,
  r = 0,
): PortPart[] {
  return [
    { prim: boxP(-w / 2, w / 2, -h / 2, h / 2, -depth, 0, r), mat: shellMat },
    {
      prim: boxP(-w / 2 + 0.45, w / 2 - 0.45, -h / 2 + 0.45, h / 2 - 0.45, -0.3, 0.06),
      mat: cavMat,
    },
  ];
}

export function placeUsbA(
  shellMat: Material,
  tongueMat: Material,
  cavMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '+y' | '-z',
): GeoNode {
  return makePort(
    [
      ...portShellParts(13.6, 6.3, 11, shellMat, cavMat),
      { prim: boxP(-5.6, 5.6, 0.4, 2.4, -0.5, 0.35), mat: tongueMat },
    ],
    x,
    y,
    z,
    dir,
    'usbA',
  );
}

export function placeUsbC(
  shellMat: Material,
  tongueMat: Material,
  cavMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '+y' | '-z',
): GeoNode {
  return makePort(
    [
      ...portShellParts(9.2, 3.4, 8, shellMat, cavMat, 1.5),
      { prim: boxP(-3.4, 3.4, -0.45, 0.45, -0.4, 0.3), mat: tongueMat },
    ],
    x,
    y,
    z,
    dir,
    'usbC',
  );
}

export function placeRj45(
  shellMat: Material,
  cavMat: Material,
  pinMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '-z',
): GeoNode {
  const parts: PortPart[] = [
    ...portShellParts(16.2, 13.6, 15, shellMat, cavMat),
    { prim: boxP(-5.4, 5.4, -5.6, -4.2, -0.4, 0.25), mat: cavMat },
  ];
  for (let i = 0; i < 8; i++)
    parts.push({ prim: boxP(-4.6 + i * 1.25, -4.0 + i * 1.25, 1.2, 4.4, -0.35, 0.2), mat: pinMat });
  return makePort(parts, x, y, z, dir, 'rj45');
}

export function placeHdmi(
  shellMat: Material,
  tongueMat: Material,
  cavMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '-z',
): GeoNode {
  return makePort(
    [
      ...portShellParts(15.2, 5.8, 10, shellMat, cavMat),
      { prim: boxP(-5.6, 5.6, -0.6, 0.6, -0.4, 0.3), mat: tongueMat },
    ],
    x,
    y,
    z,
    dir,
    'hdmi',
  );
}

export function placeDpPort(
  shellMat: Material,
  tongueMat: Material,
  cavMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '-z',
): GeoNode {
  return makePort(
    [
      ...portShellParts(17.0, 5.6, 10, shellMat, cavMat),
      { prim: boxP(-6.4, 6.4, -0.6, 0.6, -0.4, 0.3), mat: tongueMat },
    ],
    x,
    y,
    z,
    dir,
    'dp',
  );
}

export function placeAudioJack(
  ringMat: Material,
  cavMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '+y' | '-z',
): GeoNode {
  const ringPrim = transformMeshPrimitive(
    extrudeShape2D(circleLoop2D(0, 0, 3.4, 20), [circleLoop2D(0, 0, 1.9, 20)], { depth: 2.2 }),
    new Matrix4().makeTranslation(0, 0, -2.2),
  );
  const cavPrim = transformMeshPrimitive(
    firstPrim(
      createCylinderGeometry({
        radiusTop: 1.9,
        radiusBottom: 1.9,
        height: 2.0,
        radialSegments: 16,
      }),
    ),
    composeTRS(0, 0, -1.2, Math.PI / 2, 0, 0),
  );
  return makePort(
    [
      { prim: ringPrim, mat: ringMat },
      { prim: cavPrim, mat: cavMat },
    ],
    x,
    y,
    z,
    dir,
    'audio',
  );
}

export function placeSma(
  goldMat: Material,
  darkMat: Material,
  x: number,
  y: number,
  z: number,
  dir: '-z',
): GeoNode {
  const p1 = transformMeshPrimitive(
    firstPrim(
      createCylinderGeometry({ radiusTop: 3.2, radiusBottom: 3.2, height: 8, radialSegments: 6 }),
    ),
    composeTRS(0, 0, -4, Math.PI / 2, 0, 0),
  );
  const p2 = transformMeshPrimitive(
    firstPrim(
      createCylinderGeometry({ radiusTop: 4.2, radiusBottom: 4.2, height: 2.2, radialSegments: 6 }),
    ),
    composeTRS(0, 0, -1.1, Math.PI / 2, 0, 0),
  );
  const p3 = transformMeshPrimitive(
    firstPrim(
      createCylinderGeometry({
        radiusTop: 2.2,
        radiusBottom: 2.2,
        height: 1.2,
        radialSegments: 12,
      }),
    ),
    composeTRS(0, 0, 0.2, Math.PI / 2, 0, 0),
  );
  return makePort(
    [
      { prim: p1, mat: goldMat },
      { prim: p2, mat: goldMat },
      { prim: p3, mat: darkMat },
    ],
    x,
    y,
    z,
    dir,
    'sma',
  );
}
