/**
 * Iterative double-precision BSP kernel for solid CSG booleans (ADR-0105).
 *
 * Uses Float64 coordinates, normals, and UVs internally, balanced split-plane selection,
 * and explicit stacks so curved meshes (cylinders/spheres) never overflow the call stack.
 */

export type CsgVec3 = readonly [number, number, number];
export type CsgVec2 = readonly [number, number];

export interface CsgVertex {
  readonly pos: CsgVec3;
  readonly normal: CsgVec3;
  readonly uv: CsgVec2;
}

export interface CsgPlane {
  readonly normal: CsgVec3;
  readonly w: number;
}

export interface CsgPolygon {
  readonly vertices: readonly CsgVertex[];
  readonly plane: CsgPlane;
}

const COPLANAR = 0;
const FRONT = 1;
const BACK = 2;
const SPANNING = 3;

const PLANE_LEN_EPS = 1e-12;
const VERTEX_DEDUP_EPS_SQ = 1e-16;
const MIN_POLY_AREA_SQ = 1e-24;
const SPLIT_CANDIDATE_SAMPLES = 16;

function normalize3(x: number, y: number, z: number): CsgVec3 | null {
  const len = Math.hypot(x, y, z);
  if (len <= PLANE_LEN_EPS) return null;
  const inv = 1 / len;
  return [x * inv, y * inv, z * inv];
}

export function cloneCsgVertex(v: CsgVertex): CsgVertex {
  return {
    pos: [v.pos[0], v.pos[1], v.pos[2]],
    normal: [v.normal[0], v.normal[1], v.normal[2]],
    uv: [v.uv[0], v.uv[1]],
  };
}

function flipCsgVertex(v: CsgVertex): CsgVertex {
  return {
    pos: [v.pos[0], v.pos[1], v.pos[2]],
    normal: [-v.normal[0], -v.normal[1], -v.normal[2]],
    uv: [v.uv[0], v.uv[1]],
  };
}

function lerpCsgVertex(a: CsgVertex, b: CsgVertex, t: number): CsgVertex {
  const u = 1 - t;
  const nx = a.normal[0] * u + b.normal[0] * t;
  const ny = a.normal[1] * u + b.normal[1] * t;
  const nz = a.normal[2] * u + b.normal[2] * t;
  const norm = normalize3(nx, ny, nz) ?? [a.normal[0], a.normal[1], a.normal[2]];
  return {
    pos: [a.pos[0] * u + b.pos[0] * t, a.pos[1] * u + b.pos[1] * t, a.pos[2] * u + b.pos[2] * t],
    normal: norm,
    uv: [a.uv[0] * u + b.uv[0] * t, a.uv[1] * u + b.uv[1] * t],
  };
}

/** Compute polygon unit plane from first non-degenerate triangle triple. */
export function computeCsgPlane(vertices: readonly CsgVertex[]): CsgPlane | null {
  const n = vertices.length;
  if (n < 3) return null;
  const a = vertices[0];
  if (!a) return null;
  let bestLenSq = 0;
  let bx = 0;
  let by = 0;
  let bz = 0;
  for (let i = 1; i < n - 1; i++) {
    const b = vertices[i];
    const c = vertices[i + 1];
    if (!b || !c) continue;
    const abx = b.pos[0] - a.pos[0];
    const aby = b.pos[1] - a.pos[1];
    const abz = b.pos[2] - a.pos[2];
    const acx = c.pos[0] - a.pos[0];
    const acy = c.pos[1] - a.pos[1];
    const acz = c.pos[2] - a.pos[2];
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    const lenSq = cx * cx + cy * cy + cz * cz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      bx = cx;
      by = cy;
      bz = cz;
    }
  }
  if (bestLenSq <= MIN_POLY_AREA_SQ) return null;
  const normal = normalize3(bx, by, bz);
  if (!normal) return null;
  const w = normal[0] * a.pos[0] + normal[1] * a.pos[1] + normal[2] * a.pos[2];
  return { normal, w };
}

export function cloneCsgPolygon(p: CsgPolygon): CsgPolygon {
  return {
    vertices: p.vertices.map(cloneCsgVertex),
    plane: {
      normal: [p.plane.normal[0], p.plane.normal[1], p.plane.normal[2]],
      w: p.plane.w,
    },
  };
}

function flipCsgPolygon(p: CsgPolygon): CsgPolygon {
  const flipped: CsgVertex[] = [];
  for (let i = p.vertices.length - 1; i >= 0; i--) {
    const v = p.vertices[i];
    if (v) flipped.push(flipCsgVertex(v));
  }
  return {
    vertices: flipped,
    plane: {
      normal: [-p.plane.normal[0], -p.plane.normal[1], -p.plane.normal[2]],
      w: -p.plane.w,
    },
  };
}

function flipCsgPlane(plane: CsgPlane): CsgPlane {
  return {
    normal: [-plane.normal[0], -plane.normal[1], -plane.normal[2]],
    w: -plane.w,
  };
}

function pushUniqueVertex(list: CsgVertex[], v: CsgVertex): void {
  const last = list[list.length - 1];
  if (last) {
    const dx = v.pos[0] - last.pos[0];
    const dy = v.pos[1] - last.pos[1];
    const dz = v.pos[2] - last.pos[2];
    if (dx * dx + dy * dy + dz * dz <= VERTEX_DEDUP_EPS_SQ) return;
  }
  list.push(v);
}

function finalizeLoop(verts: CsgVertex[], plane: CsgPlane): CsgPolygon | null {
  while (verts.length >= 2) {
    const first = verts[0];
    const last = verts[verts.length - 1];
    if (!first || !last) break;
    const dx = first.pos[0] - last.pos[0];
    const dy = first.pos[1] - last.pos[1];
    const dz = first.pos[2] - last.pos[2];
    if (dx * dx + dy * dy + dz * dz <= VERTEX_DEDUP_EPS_SQ) {
      verts.pop();
    } else {
      break;
    }
  }
  if (verts.length < 3) return null;
  if (!computeCsgPlane(verts)) return null;
  return { vertices: verts, plane };
}

function classifyVertex(
  plane: CsgPlane,
  pos: CsgVec3,
  epsilon: number,
): { dist: number; side: number } {
  const dist =
    plane.normal[0] * pos[0] + plane.normal[1] * pos[1] + plane.normal[2] * pos[2] - plane.w;
  if (dist < -epsilon) return { dist, side: BACK };
  if (dist > epsilon) return { dist, side: FRONT };
  return { dist, side: COPLANAR };
}

function splitPolygon(
  plane: CsgPlane,
  polygon: CsgPolygon,
  epsilon: number,
  coplanarFront: CsgPolygon[],
  coplanarBack: CsgPolygon[],
  front: CsgPolygon[],
  back: CsgPolygon[],
): void {
  let polygonType = COPLANAR;
  const verts = polygon.vertices;
  const count = verts.length;
  const types: number[] = new Array<number>(count);
  const dists: number[] = new Array<number>(count);

  for (let i = 0; i < count; i++) {
    const v = verts[i];
    if (!v) continue;
    const cls = classifyVertex(plane, v.pos, epsilon);
    dists[i] = cls.dist;
    types[i] = cls.side;
    polygonType |= cls.side;
  }

  if (polygonType === COPLANAR) {
    const dot =
      plane.normal[0] * polygon.plane.normal[0] +
      plane.normal[1] * polygon.plane.normal[1] +
      plane.normal[2] * polygon.plane.normal[2];
    if (dot > 0) coplanarFront.push(polygon);
    else coplanarBack.push(polygon);
    return;
  }
  if (polygonType === FRONT) {
    front.push(polygon);
    return;
  }
  if (polygonType === BACK) {
    back.push(polygon);
    return;
  }

  // SPANNING: split edge crossings in Float64 and discard degenerate micro-loops.
  const f: CsgVertex[] = [];
  const b: CsgVertex[] = [];
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const vi = verts[i];
    const vj = verts[j];
    if (!vi || !vj) continue;
    const ti = types[i] ?? COPLANAR;
    const tj = types[j] ?? COPLANAR;
    if (ti !== BACK) pushUniqueVertex(f, vi);
    if (ti !== FRONT) pushUniqueVertex(b, vi);
    if ((ti | tj) === SPANNING) {
      const di = dists[i] ?? 0;
      const dj = dists[j] ?? 0;
      const denom = di - dj;
      const t = Math.abs(denom) > PLANE_LEN_EPS ? Math.max(0, Math.min(1, di / denom)) : 0.5;
      const mid = lerpCsgVertex(vi, vj, t);
      pushUniqueVertex(f, mid);
      pushUniqueVertex(b, cloneCsgVertex(mid));
    }
  }
  const fp = finalizeLoop(f, polygon.plane);
  const bp = finalizeLoop(b, polygon.plane);
  if (fp) front.push(fp);
  if (bp) back.push(bp);
}

function pickSplitPlane(polygons: readonly CsgPolygon[], epsilon: number): CsgPlane | null {
  const n = polygons.length;
  if (n === 0) return null;
  if (n <= 4) return polygons[0]?.plane ?? null;
  const sampleCount = Math.min(SPLIT_CANDIDATE_SAMPLES, n);
  const stride = n / sampleCount;
  let bestPlane: CsgPlane | null = polygons[0]?.plane ?? null;
  let bestScore = Infinity;

  for (let s = 0; s < sampleCount; s++) {
    const cand = polygons[Math.floor(s * stride)];
    if (!cand) continue;
    const plane = cand.plane;
    let frontCount = 0;
    let backCount = 0;
    let spanCount = 0;
    for (let i = 0; i < n; i++) {
      const p = polygons[i];
      if (!p) continue;
      let type = COPLANAR;
      for (let k = 0; k < p.vertices.length; k++) {
        const v = p.vertices[k];
        if (!v) continue;
        type |= classifyVertex(plane, v.pos, epsilon).side;
        if (type === SPANNING) break;
      }
      if (type === FRONT) frontCount++;
      else if (type === BACK) backCount++;
      else if (type === SPANNING) spanCount++;
    }
    const score = Math.abs(frontCount - backCount) + spanCount * 2;
    if (score < bestScore) {
      bestScore = score;
      bestPlane = plane;
      if (score === 0) break;
    }
  }
  return bestPlane;
}

/**
 * Iterative BSP tree node supporting arbitrary solid polygon clouds without recursion overflow.
 */
export class CsgBspNode {
  public plane: CsgPlane | null = null;
  public front: CsgBspNode | null = null;
  public back: CsgBspNode | null = null;
  public polygons: CsgPolygon[] = [];

  public static fromPolygons(polygons: readonly CsgPolygon[], epsilon: number): CsgBspNode {
    const root = new CsgBspNode();
    if (polygons.length > 0) root.build(polygons, epsilon);
    return root;
  }

  public invert(): void {
    const stack: CsgBspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      for (let i = 0; i < node.polygons.length; i++) {
        const p = node.polygons[i];
        if (p) node.polygons[i] = flipCsgPolygon(p);
      }
      if (node.plane) node.plane = flipCsgPlane(node.plane);
      const tmp = node.front;
      node.front = node.back;
      node.back = tmp;
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
  }

  public clipPolygons(polygons: readonly CsgPolygon[], epsilon: number): CsgPolygon[] {
    if (!this.plane || polygons.length === 0) return [...polygons];
    const kept: CsgPolygon[] = [];
    const stack: { node: CsgBspNode; polys: readonly CsgPolygon[] }[] = [
      { node: this, polys: polygons },
    ];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (!frame) continue;
      const { node, polys } = frame;
      if (!node.plane) {
        for (const p of polys) kept.push(p);
        continue;
      }
      const front: CsgPolygon[] = [];
      const back: CsgPolygon[] = [];
      for (const p of polys) {
        splitPolygon(node.plane, p, epsilon, front, back, front, back);
      }
      if (front.length > 0) {
        if (node.front) stack.push({ node: node.front, polys: front });
        else for (const p of front) kept.push(p);
      }
      if (back.length > 0 && node.back) {
        stack.push({ node: node.back, polys: back });
      }
    }
    return kept;
  }

  public clipTo(other: CsgBspNode, epsilon: number): void {
    const stack: CsgBspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      if (node.polygons.length > 0) {
        node.polygons = other.clipPolygons(node.polygons, epsilon);
      }
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
  }

  public allPolygons(): CsgPolygon[] {
    const out: CsgPolygon[] = [];
    const stack: CsgBspNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      for (const p of node.polygons) out.push(p);
      if (node.front) stack.push(node.front);
      if (node.back) stack.push(node.back);
    }
    return out;
  }

  public build(polygons: readonly CsgPolygon[], epsilon: number): void {
    if (polygons.length === 0) return;
    const stack: { node: CsgBspNode; polys: readonly CsgPolygon[] }[] = [
      { node: this, polys: polygons },
    ];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (!frame) continue;
      const { node, polys } = frame;
      if (polys.length === 0) continue;
      if (!node.plane) {
        const chosen = pickSplitPlane(polys, epsilon);
        if (!chosen) continue;
        node.plane = {
          normal: [chosen.normal[0], chosen.normal[1], chosen.normal[2]],
          w: chosen.w,
        };
      }
      const front: CsgPolygon[] = [];
      const back: CsgPolygon[] = [];
      for (const p of polys) {
        splitPolygon(node.plane, p, epsilon, node.polygons, node.polygons, front, back);
      }
      if (front.length > 0) {
        if (!node.front) node.front = new CsgBspNode();
        stack.push({ node: node.front, polys: front });
      }
      if (back.length > 0) {
        if (!node.back) node.back = new CsgBspNode();
        stack.push({ node: node.back, polys: back });
      }
    }
  }
}
