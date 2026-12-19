import { type Vec2Point, signedArea2D, triangulatePolygon2D } from './earcut';
import { MeshPrimitive, createIndexArray, createInterleavedVertexBuffer } from './mesh';

export interface ExtrudeShapeOptions {
  /** Total extrusion depth along `+Z` (from `0` to `depth`). */
  readonly depth: number;
  /** Optional symmetric chamfer size along both XY inset and Z thickness (legacy shorthand). */
  readonly bevel?: number | undefined;
  /** Independent Z depth of the front/back bevel (defaults to `bevel`). */
  readonly bevelThickness?: number | undefined;
  /** Independent XY inset of the front/back bevel (defaults to `bevel`). */
  readonly bevelSize?: number | undefined;
  /** Number of rounded bevel segments (`1` = flat chamfer, `>= 2` = rounded fillet, default `1`). */
  readonly bevelSegments?: number | undefined;
  /** Optional UV world-unit scale (defaults to `1.0`). */
  readonly uvScale?: number | undefined;
  /** Optional primitive identifier (default `'extrude'`). */
  readonly id?: string | undefined;
}

const ZERO_PT: Vec2Point = [0, 0];

function normalizeLoop(points: readonly Vec2Point[], wantCcw: boolean): Vec2Point[] {
  const cleaned: Vec2Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i] ?? ZERO_PT;
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      cleaned.push([p[0], p[1]]);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0] ?? ZERO_PT;
    const last = cleaned[cleaned.length - 1] ?? ZERO_PT;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) cleaned.pop();
  }
  const ccw = signedArea2D(cleaned) >= 0;
  if (ccw !== wantCcw) cleaned.reverse();
  return cleaned;
}

/**
 * Compute miter-offset copy of a closed 2D loop. Positive `offset` moves inward for CCW loops
 * and outward for CW hole loops (shrinking solid material symmetrically for bevels).
 */
function offsetLoop(loop: readonly Vec2Point[], offset: number): Vec2Point[] {
  const n = loop.length;
  const out: Vec2Point[] = [];
  for (let i = 0; i < n; i++) {
    const prev = loop[(i - 1 + n) % n] ?? ZERO_PT;
    const curr = loop[i] ?? ZERO_PT;
    const next = loop[(i + 1) % n] ?? ZERO_PT;
    let e0x = curr[0] - prev[0];
    let e0y = curr[1] - prev[1];
    const l0 = Math.hypot(e0x, e0y) || 1;
    e0x /= l0;
    e0y /= l0;
    let e1x = next[0] - curr[0];
    let e1y = next[1] - curr[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    e1x /= l1;
    e1y /= l1;
    const n0x = -e0y;
    const n0y = e0x;
    const n1x = -e1y;
    const n1y = e1x;
    let bx = n0x + n1x;
    let by = n0y + n1y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-5) {
      out.push([curr[0] + n0x * offset, curr[1] + n0y * offset]);
    } else {
      bx /= bl;
      by /= bl;
      const denom = bx * n0x + by * n0y;
      const miter = denom > 0.25 ? Math.min(2.2, 1 / denom) : 1;
      out.push([curr[0] + bx * offset * miter, curr[1] + by * offset * miter]);
    }
  }
  return out;
}

function pushQuadWall(
  pos: number[],
  nrm: number[],
  uvs: number[],
  idx: number[],
  a: Vec2Point,
  b: Vec2Point,
  zA: number,
  zB: number,
  aB: Vec2Point,
  bB: Vec2Point,
  uvScale: number,
): void {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const dz = zB - zA;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const vx = aB[0] - a[0];
  const vy = aB[1] - a[1];
  let nx = uy * dz;
  let ny = -ux * dz;
  let nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;

  const base = pos.length / 3;
  pos.push(a[0], a[1], zA, b[0], b[1], zA, bB[0], bB[1], zB, aB[0], aB[1], zB);
  nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  const sLen = Math.hypot(len, dz) * uvScale;
  uvs.push(0, 0, len * uvScale, 0, len * uvScale, sLen, 0, sLen);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Build a solid extruded 3D plate from a 2D outer contour and optional interior hole loops.
 * Lies in the XY plane and spans `z ∈ [0, depth]` with optional 1-segment symmetric bevel.
 */
export function extrudeShape2D(
  outerInput: readonly Vec2Point[],
  holesInput: readonly (readonly Vec2Point[])[],
  options: ExtrudeShapeOptions,
): MeshPrimitive {
  const totalDepth = Math.max(0.001, options.depth);
  const baseBevel = Math.max(0, options.bevel ?? 0);
  const bevelT = Math.min(Math.max(0, options.bevelThickness ?? baseBevel), totalDepth * 0.45);
  const bevelS = Math.max(0, options.bevelSize ?? baseBevel);
  const bevelSeg =
    bevelT > 0 && bevelS > 0 ? Math.max(1, Math.floor(options.bevelSegments ?? 1)) : 0;
  const uvScale = options.uvScale ?? 1;

  const outer = normalizeLoop(outerInput, true);
  const holes = holesInput.map((h) => normalizeLoop(h, false)).filter((h) => h.length >= 3);

  const outerInset = bevelS > 0 && bevelT > 0 ? offsetLoop(outer, bevelS) : outer;
  const holesInset = bevelS > 0 && bevelT > 0 ? holes.map((h) => offsetLoop(h, bevelS)) : holes;
  const flatInset: Vec2Point[] = [...outerInset];
  for (const h of holesInset) flatInset.push(...h);
  // Triangulate the actual bevelled cap loops so thin grazing ears never invert after offsetting
  const capTris = triangulatePolygon2D(outerInset, holesInset);

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  const frontBase = pos.length / 3;
  for (let i = 0; i < flatInset.length; i++) {
    const p = flatInset[i] ?? ZERO_PT;
    pos.push(p[0], p[1], totalDepth);
    nrm.push(0, 0, 1);
    uvs.push(p[0] * uvScale, p[1] * uvScale);
  }
  for (let i = 0; i < capTris.length; i += 3) {
    idx.push(
      frontBase + (capTris[i] ?? 0),
      frontBase + (capTris[i + 1] ?? 0),
      frontBase + (capTris[i + 2] ?? 0),
    );
  }

  const backBase = pos.length / 3;
  for (let i = 0; i < flatInset.length; i++) {
    const p = flatInset[i] ?? ZERO_PT;
    pos.push(p[0], p[1], 0);
    nrm.push(0, 0, -1);
    uvs.push(p[0] * uvScale, p[1] * uvScale);
  }
  for (let i = 0; i < capTris.length; i += 3) {
    idx.push(
      backBase + (capTris[i] ?? 0),
      backBase + (capTris[i + 2] ?? 0),
      backBase + (capTris[i + 1] ?? 0),
    );
  }

  const addLoopWalls = (baseLoop: readonly Vec2Point[]): void => {
    const n = baseLoop.length;
    if (bevelSeg <= 0) {
      for (let i = 0; i < n; i++) {
        const a0 = baseLoop[i] ?? ZERO_PT;
        const b0 = baseLoop[(i + 1) % n] ?? ZERO_PT;
        pushQuadWall(pos, nrm, uvs, idx, a0, b0, 0, totalDepth, a0, b0, uvScale);
      }
      return;
    }
    const rings: { loop: Vec2Point[]; z: number }[] = [];
    for (let s = 0; s <= bevelSeg; s++) {
      const a = (Math.PI * 0.5 * s) / bevelSeg;
      const inset = bevelS * Math.cos(a);
      const z = bevelT * (1 - Math.sin(a));
      rings.push({ loop: inset > 1e-6 ? offsetLoop(baseLoop, inset) : [...baseLoop], z });
    }
    for (let s = 0; s <= bevelSeg; s++) {
      const a = (Math.PI * 0.5 * s) / bevelSeg;
      const inset = bevelS * (1 - Math.cos(a));
      const z = totalDepth - bevelT + bevelT * Math.sin(a);
      rings.push({ loop: inset > 1e-6 ? offsetLoop(baseLoop, inset) : [...baseLoop], z });
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r];
      const r1 = rings[r + 1];
      if (!r0 || !r1) continue;
      for (let i = 0; i < n; i++) {
        const a0 = r0.loop[i] ?? ZERO_PT;
        const b0 = r0.loop[(i + 1) % n] ?? ZERO_PT;
        const a1 = r1.loop[i] ?? ZERO_PT;
        const b1 = r1.loop[(i + 1) % n] ?? ZERO_PT;
        pushQuadWall(pos, nrm, uvs, idx, a0, b0, r0.z, r1.z, a1, b1, uvScale);
      }
    }
  };

  addLoopWalls(outer);
  for (let h = 0; h < holes.length; h++) {
    const hole = holes[h];
    if (hole) addLoopWalls(hole);
  }

  const vBuf = createInterleavedVertexBuffer(pos, nrm, uvs);
  return new MeshPrimitive({
    id: options.id ?? 'extrude',
    vertices: vBuf,
    indices: createIndexArray(idx, vBuf.vertexCount),
    topology: 'triangles',
  });
}

/** Generate a rectangular 2D loop (CCW by default). */
export function rectLoop2D(x0: number, y0: number, x1: number, y1: number): Vec2Point[] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** Generate a rounded-rectangle 2D loop (CCW). */
export function roundedRectLoop2D(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  arcSegments: number = 6,
): Vec2Point[] {
  const r = Math.max(0, Math.min(radius, (x1 - x0) * 0.5, (y1 - y0) * 0.5));
  if (r <= 1e-6) return rectLoop2D(x0, y0, x1, y1);
  const seg = Math.max(2, Math.floor(arcSegments));
  const corners: readonly [number, number, number][] = [
    [x1 - r, y0 + r, -Math.PI * 0.5],
    [x1 - r, y1 - r, 0],
    [x0 + r, y1 - r, Math.PI * 0.5],
    [x0 + r, y0 + r, Math.PI],
  ];
  const pts: Vec2Point[] = [];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = start + (Math.PI * 0.5 * i) / seg;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return pts;
}

/** Generate a circular 2D loop (CCW). */
export function circleLoop2D(
  cx: number,
  cy: number,
  radius: number,
  segments: number = 24,
): Vec2Point[] {
  const seg = Math.max(6, Math.floor(segments));
  const pts: Vec2Point[] = [];
  for (let i = 0; i < seg; i++) {
    const a = (Math.PI * 2 * i) / seg;
    pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return pts;
}
