import { Color, Vector3 } from '@ure/math';
import type { Mesh } from '@ure/geometry';
import type { Rig } from './rig';
import { applyQuat, colorHex } from '../mathx';
import { computeVertexNormals, buildColoredMesh } from './mesh-pack';
import { lerp, smoothstep } from './util';

/** Minimal indexed geometry container used while authoring the hard/bare parts. */
export interface Geo {
  pos: number[];
  nor?: number[];
  uv?: number[];
  /** linear RGB per vertex, either authored or painted by generator */
  col3?: number[];
  idx: number[];
}

export function computeGeoNormals(g: Geo): number[] {
  const n = computeVertexNormals(g.pos, g.idx);
  g.nor = Array.from(n);
  return g.nor;
}

/** Tube along a path with a per-point radius and an elliptical section. */
export function tube(
  points: Vector3[],
  radius: (t: number) => [number, number],
  up: Vector3,
  segs = 10,
): Geo {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = points.length;
  const T = new Vector3();
  const X = new Vector3();
  const Y = new Vector3();
  for (let i = 0; i < n; i++) {
    const prev = points[Math.max(i - 1, 0)];
    const next = points[Math.min(i + 1, n - 1)];
    const cur = points[i];
    if (!prev || !next || !cur) continue;
    T.copy(next).sub(prev).normalize();
    X.crossVectors(up, T).normalize();
    Y.crossVectors(T, X);
    const [rx, ry] = radius(n > 1 ? i / (n - 1) : 0);
    for (let j = 0; j <= segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const ca = Math.cos(a) * rx;
      const sa = Math.sin(a) * ry;
      pos.push(
        cur.x + X.x * ca + Y.x * sa,
        cur.y + X.y * ca + Y.y * sa,
        cur.z + X.z * ca + Y.z * sa,
      );
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j;
      const b = a + segs + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g: Geo = { pos, idx };
  computeGeoNormals(g);
  return g;
}

/** Patch of a sphere: alpha sweeps around X (0 = +Z, toward +Y), beta is the latitude toward ±X. */
export function lidShell(r: number, a0: number, a1: number, beta: number, aboutY = false): Geo {
  const na = 12;
  const nb = 12;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= na; i++) {
    const a = lerp(a0, a1, i / na);
    for (let j = 0; j <= nb; j++) {
      const b = lerp(-beta, beta, j / nb);
      const x0 = Math.sin(b);
      const y0 = Math.cos(b) * Math.sin(a);
      const z0 = Math.cos(b) * Math.cos(a);
      let x = x0;
      let y = y0;
      if (aboutY) {
        // same patch, but sweeping around Y (toward +X)
        const t = x;
        x = y;
        y = t;
      }
      pos.push(x * r, y * r, z0 * r);
      nor.push(x, y, z0);
    }
  }
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const a = i * (nb + 1) + j;
      const b = a + nb + 1;
      if (aboutY) idx.push(a, b, a + 1, b, b + 1, a + 1);
      else idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return { pos, nor, idx };
}

/** UV sphere with poles along +Y, then rotated so the +Y pole faces +Z (eye local frame). */
export function eyeSphere(r: number, widthSeg = 40, heightSeg = 28): Geo {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let iy = 0; iy <= heightSeg; iy++) {
    const v = iy / heightSeg;
    const theta = v * Math.PI;
    const sy = Math.cos(theta);
    const sr = Math.sin(theta);
    for (let ix = 0; ix <= widthSeg; ix++) {
      const u = ix / widthSeg;
      const phi = u * Math.PI * 2;
      const x = sr * Math.cos(phi);
      const z = sr * Math.sin(phi);
      pos.push(x * r, sy * r, z * r);
      uv.push(u, v);
    }
  }
  for (let iy = 0; iy < heightSeg; iy++) {
    for (let ix = 0; ix < widthSeg; ix++) {
      const a = iy * (widthSeg + 1) + ix;
      const b = (iy + 1) * (widthSeg + 1) + ix;
      const c = a + 1;
      const d = b + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  // rotateX(PI/2): (x, y, z) -> (x, -z, y)
  for (let i = 0; i < pos.length; i += 3) {
    const y = pos[i + 1] ?? 0;
    const z = pos[i + 2] ?? 0;
    pos[i + 1] = -z;
    pos[i + 2] = y;
  }
  // cornea bulge
  for (let i = 0; i < pos.length; i += 3) {
    const z = (pos[i + 2] ?? 0) / r;
    const k = 1 + 0.028 * smoothstep(0.55, 1, z);
    pos[i] = (pos[i] ?? 0) * k;
    pos[i + 1] = (pos[i + 1] ?? 0) * k;
    pos[i + 2] = (pos[i + 2] ?? 0) * k;
  }
  // uv.x = cos of the angle from the eye axis, for the iris
  for (let i = 0; i < uv.length; i += 2) {
    const vi = i / 2;
    uv[i] = (pos[vi * 3 + 2] ?? 0) / r;
    uv[i + 1] = 0;
  }
  const g: Geo = { pos, uv, idx };
  computeGeoNormals(g);
  return g;
}

export class PartBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  idx: number[] = [];
  constructor(private readonly rig: Rig) {}

  /**
   * Add a geometry authored in `bone` space. `pick` may send a vertex to another bone and
   * `tint` may give it another colour, both from its position in the authoring space.
   */
  add(
    g: Geo,
    bone: string,
    color: Color,
    pick?: ((p: Vector3) => string) | null,
    tint?: ((p: Vector3) => Color | null) | null,
  ): void {
    const r = this.rig.rest[bone];
    if (!r) throw new Error(`missing rest ${bone}`);
    const bi = this.rig.index(bone);
    const nor = g.nor ?? computeGeoNormals(g);
    const idx = g.idx.length ? g.idx : Array.from({ length: g.pos.length / 3 }, (_, i) => i);
    const q = new Vector3();
    const wp = new Vector3();
    const np = new Vector3();
    const wn = new Vector3();
    const start = this.pos.length / 3;
    let out = 0;
    for (let t = 0; t < idx.length; t++) {
      const vi = idx[t] ?? 0;
      q.set(g.pos[vi * 3] ?? 0, g.pos[vi * 3 + 1] ?? 0, g.pos[vi * 3 + 2] ?? 0);
      let cr = color.r;
      let cg = color.g;
      let cb = color.b;
      if (g.col3) {
        cr = g.col3[vi * 3] ?? cr;
        cg = g.col3[vi * 3 + 1] ?? cg;
        cb = g.col3[vi * 3 + 2] ?? cb;
      } else if (tint) {
        const c = tint(q);
        if (c) {
          cr = c.r;
          cg = c.g;
          cb = c.b;
        }
      }
      applyQuat(q, r.worldQuat, wp).add(r.worldPos);
      np.set(nor[vi * 3] ?? 0, nor[vi * 3 + 1] ?? 1, nor[vi * 3 + 2] ?? 0);
      applyQuat(np, r.worldQuat, wn).normalize();
      this.pos.push(wp.x, wp.y, wp.z);
      this.nor.push(wn.x, wn.y, wn.z);
      this.col.push(cr, cg, cb);
      this.uv.push(g.uv ? (g.uv[vi * 2] ?? 0) : 0, g.uv ? (g.uv[vi * 2 + 1] ?? 0) : 0);
      this.si.push(pick ? this.rig.index(pick(q)) : bi, 0, 0, 0);
      this.sw.push(1, 0, 0, 0);
      this.idx.push(start + out);
      out++;
    }
  }

  build(id: string): Mesh {
    return buildColoredMesh(id, {
      pos: this.pos,
      nor: this.nor,
      col: this.col,
      uv: this.uv,
      si: this.si,
      sw: this.sw,
      idx: this.idx,
    });
  }
}

/** Eye surround lemon-shaped orbital ring, painted per vertex. */
export function eyeRimGeo(R: number, side: 'L' | 'R'): Geo {
  const front = side === 'L' ? -1 : 1;
  const SEG = 96;
  const RINGS = 7;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const ringCol = colorHex(0x77777c);
  const beadCol = colorHex(0x08080a);
  const c = new Color();
  for (let i = 0; i <= SEG; i++) {
    const phi = (i / SEG) * Math.PI * 2;
    const cx = Math.cos(phi);
    const sy = Math.sin(phi);
    // lemon: a superellipse with an exponent under 2, lower still toward the bill
    const pw = cx * front > 0 ? 1.3 : 1.6;
    const inner =
      1 /
      Math.pow(
        Math.pow(Math.abs(cx) / (43 * (Math.PI / 180)), pw) +
          Math.pow(Math.abs(sy) / (29 * (Math.PI / 180)), pw),
        1 / pw,
      );
    const outer = 56 * (Math.PI / 180);
    for (let j = 0; j <= RINGS; j++) {
      const t = j / RINGS;
      const th = lerp(inner, outer, t);
      const lip = Math.pow(Math.sin(Math.PI * Math.min(t / 0.5, 1)), 0.6);
      const bead =
        Math.max(0, Math.sin(phi * 38)) *
        smoothstep(0.12, 0.2, t) *
        (1 - smoothstep(0.22, 0.32, t));
      const r = R * (1.05 + 0.02 * lip + 0.004 * bead - 0.035 * smoothstep(0.5, 1, t));
      pos.push(Math.sin(th) * cx * r, Math.sin(th) * sy * r, Math.cos(th) * r);
      c.copy(ringCol)
        .scaleRGB(0.55 + 0.5 * lip)
        .lerp(beadCol, Math.max(bead * 0.35, smoothstep(0.4, 0.6, t)));
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < SEG; i++) {
    for (let j = 0; j < RINGS; j++) {
      const a0 = i * (RINGS + 1) + j;
      const b0 = a0 + RINGS + 1;
      idx.push(a0, b0, a0 + 1, b0, b0 + 1, a0 + 1);
    }
  }
  const g: Geo = { pos, col3: col, idx };
  computeGeoNormals(g);
  return g;
}
