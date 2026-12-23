import type { Color } from '@ure/math';
import { Vector3 } from '@ure/math';
import type { FeatherLook, Region, Species } from './species';
import type { Rig } from './rig';
import { colorHex } from '../mathx';
import { clamp, noise1, smoothstep, type Rng } from './util';
import { buildFeatherMesh, type FeatherArrays } from './mesh-pack';
import type { Mesh } from '@ure/geometry';

// All feathers are real geometry: small cupped cards for the contour feathers
// and scales, long blades for remiges and rectrices. They are merged into
// skinned buffers; every vertex knows its feather's root and hinge so the
// vertex shader can lift the feather off the skin (ruffle) before skinning.

export const CH_NONE = 0;
export const CH_GORGET = 1;
export const CH_CROWN = 2;
export const CH_FLIGHT = 3;
export const CH_FUZZ = 4;
// wing ids, stored in the body-coordinate slot (anything above 1 samples the lift profile at its end)
export const WING_REST_L = 2;
export const WING_REST_R = 3;
export const WING_REAL_L = 4;
export const WING_REAL_R = 5;

export interface FeatherSpec {
  root: Vector3;
  /** unit shaft direction, unit feather normal */
  dir: Vector3;
  normal: Vector3;
  /** normal of whatever it lies on, for soft shading; null = use its own */
  skinNormal: Vector3 | null;
  iriNormal: Vector3;
  width: number;
  length: number;
  cols: number;
  rows: number;
  round: number;
  cup: number;
  curl: number;
  /** vane asymmetry -1…1 (flight feathers) */
  asym: number;
  /** blades: how far along the vane reaches full width (default 0.12) */
  widen?: number | undefined;
  /** a scallop: square at the root, a true semicircle at the free edge (show scales) */
  scallop?: boolean | undefined;
  base: Color;
  tip: Color;
  iri: Color;
  iri2: Color;
  iriStrength: number;
  iriPower: number;
  /** 0 crisp vane … 1 down */
  loose: number;
  /** fraction of the length hidden under the row above */
  cover: number;
  bones: [number, number, number, number];
  weights: [number, number, number, number];
  /**
   * Bind every vertex where it lies instead of the whole feather at its root: the feather
   * then bends and slides with the skin under it (the gorget, on a throat that folds).
   */
  skinAt?:
    | ((p: Vector3) => {
        bones: [number, number, number, number];
        weights: [number, number, number, number];
      })
    | undefined;
  rand: number;
  coord: number;
  gain: number;
  channel: number;
}

export class Builder implements FeatherArrays {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  root: number[] = [];
  hinge: number[] = [];
  data: number[] = [];
  iriN: number[] = [];
  cBase: number[] = [];
  cTip: number[] = [];
  cIri: number[] = [];
  cIri2: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  idx: number[] = [];
  private S = new Vector3();
  private H = new Vector3();
  private P = new Vector3();
  private Nv = new Vector3();
  private In = new Vector3();

  add(f: FeatherSpec) {
    const { cols, rows } = f;
    const S = this.S.crossVectors(f.normal, f.dir).normalize(); // across the vane
    const H = this.H.crossVectors(f.dir, f.normal).normalize(); // +angle lifts the tip
    const start = this.pos.length / 3;
    const hw = f.width / 2;
    for (let r = 0; r < rows; r++) {
      const last = r === rows - 1;
      // short cards: quill, widest point, shoulder of the tip, tip. Blades: evenly spaced.
      const v = f.scallop
        ? r / (rows - 1)
        : rows === 4
          ? ([0, 0.5, 0.82, 0.965][r] ?? 0)
          : Math.pow(r / (rows - 1), 0.9);
      // outline: narrow quill, widest at the middle, then a superellipse closes the tip
      const pw = 1.25 + (2.1 - 1.25) * f.round;
      const tipT = clamp((v - 0.5) / 0.5, 0, 1);
      const close = Math.pow(Math.max(1 - Math.pow(tipT, pw), 0), 1 / pw);
      const prof = f.scallop
        ? 1
        : rows === 4
          ? (0.5 + 0.5 * smoothstep(0, 0.5, v)) * close
          : (0.4 + 0.6 * smoothstep(0, f.widen ?? 0.12, v)) *
            (last
              ? 0.42
              : Math.pow(Math.max(1 - Math.pow(clamp((v - 0.8) / 0.2, 0, 1), 2.2), 0), 0.45));
      for (let c = 0; c < cols; c++) {
        const u = cols === 1 ? 0 : (c / (cols - 1)) * 2 - 1;
        const side = u < 0 ? 1 - f.asym : 1 + f.asym;
        let x = u * hw * prof * side;
        // the tip row bows forward so the outline reads round
        const vv = last && !f.scallop ? v + (1 - v) * (1 - u * u) : v;
        let along = vv * f.length;
        if (f.scallop) {
          // lower half a slightly waisted rectangle, upper half swept into a semicircle whose
          // rim is the last row: the rows above the middle slide from one to the other
          const k = clamp((v - 0.5) / 0.5, 0, 1);
          const al = (u * Math.PI) / 2;
          x = u * hw * (0.72 + 0.28 * Math.min(v / 0.5, 1)) * (1 - k) + Math.sin(al) * hw * k;
          along =
            Math.min(v, 0.5) * f.length * (1 - k) +
            (0.5 * f.length + Math.cos(al) * 0.5 * f.length) * k;
        }
        const drop = f.cup * hw * (u * prof) * (u * prof) + f.curl * f.length * vv * vv;
        this.P.copy(f.root)
          .addScaledVector(S, x)
          .addScaledVector(f.dir, along)
          .addScaledVector(f.normal, -drop);
        this.Nv.copy(f.normal)
          .addScaledVector(S, 2 * f.cup * u * prof)
          .addScaledVector(f.dir, 2 * f.curl * vv);
        // the platelet normal follows the curl of the vane, so a scale shades as a little dome
        this.In.copy(f.iriNormal)
          .addScaledVector(S, 0.3 * f.cup * u * prof)
          .addScaledVector(f.dir, 0.1 * (vv - 0.6))
          .normalize();
        // soft feathers shade as one coat, not as separate plates
        if (f.skinNormal) {
          this.Nv.normalize().lerp(f.skinNormal, 0.45 + 0.35 * Math.min(f.loose * 2, 1));
        }
        this.Nv.normalize();
        this.pos.push(this.P.x, this.P.y, this.P.z);
        this.nor.push(this.Nv.x, this.Nv.y, this.Nv.z);
        // scallops carry their true shape in uv (the shader draws the ridges and the rim from it)
        if (f.scallop) this.uv.push(x / hw, along / f.length);
        else this.uv.push(u, vv);
        this.root.push(f.root.x, f.root.y, f.root.z);
        this.hinge.push(H.x, H.y, H.z);
        this.data.push(f.rand, f.coord, f.gain, f.channel);
        this.iriN.push(this.In.x, this.In.y, this.In.z);
        this.cBase.push(f.base.r, f.base.g, f.base.b, f.iriStrength / 4);
        this.cTip.push(f.tip.r, f.tip.g, f.tip.b, f.loose);
        this.cIri.push(f.iri.r, f.iri.g, f.iri.b, f.iriPower / 32);
        this.cIri2.push(f.iri2.r, f.iri2.g, f.iri2.b, f.cover);
        const sk = f.skinAt ? f.skinAt(this.P) : f;
        this.si.push(...sk.bones);
        this.sw.push(...sk.weights);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = start + r * cols + c;
        const b = a + cols;
        this.idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }

  build(id: string): Mesh {
    return buildFeatherMesh(id, this);
  }
}

export function inRegion(r: Region, s: number, phi: number, rnd: number) {
  if (r.kind === 'band') {
    const sj = s + (r.soft ?? 0) * (rnd * 2 - 1);
    return sj >= r.s[0] && sj <= r.s[1] && phi >= r.phi[0] && phi <= r.phi[1];
  }
  if (r.kind === 'blob') {
    const a = (s - r.at[0]) / r.r[0];
    const b = (phi - r.at[1]) / r.r[1];
    const e = r.pow ?? 2;
    // a soft blob thins out toward its rim instead of ending
    return Math.pow(Math.abs(a), e) + Math.pow(Math.abs(b), e) <= 1 + (r.soft ?? 0) * (rnd * 2 - 1);
  }
  // capsule, measured in units of its radii
  const ax = r.from[0] / r.r[0];
  const ay = r.from[1] / r.r[1];
  const bx = r.to[0] / r.r[0];
  const by = r.to[1] / r.r[1];
  const px = s / r.r[0];
  const py = phi / r.r[1];
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - ax - dx * t, py - ay - dy * t) <= 1;
}

/** rnd in 0…1 decides soft tract borders; 0.5 gives the nominal outline. */
export function lookAt(species: Species, s: number, phi: number, rnd = 0.5): FeatherLook {
  let name = 'body';
  for (const t of species.tracts) if (inRegion(t.region, s, phi, rnd)) name = t.look;
  const look = species.looks[name];
  if (!look) throw new Error(`missing feather look ${name}`);
  return look;
}

const col = (hex: number) => colorHex(hex);

/** bone names (Loft.skin) to skeleton indices */
export const skinIdx = (rig: Rig, bones: readonly string[]) =>
  bones.map((nm) => rig.index(nm)) as [number, number, number, number];

const aimV = new Vector3();
/** Platelet normal: n pulled toward the look's aim, plus per-feather noise when rng is given. */
export function iriNormal(out: Vector3, n: Vector3, look: FeatherLook, rng?: Rng) {
  out.copy(n);
  if (look.iriAim) {
    out.lerp(aimV.set(look.iriAim[0], look.iriAim[1], look.iriAim[2]).normalize(), look.iriAlign);
    out.normalize();
  }
  if (!rng) return out;
  out.x += (rng() - 0.5) * look.jitter;
  out.y += (rng() - 0.5) * look.jitter;
  out.z += (rng() - 0.5) * look.jitter;
  return out.normalize();
}

/** The folded wing stands a little off the body: the coat just under its leading edge (and a touch behind it) sits in its shadow. */
export function wingShadow(loft: Rig['loft'], s: number, a: number) {
  const { u, v } = loft.wingUV(s, a);
  if (u < 0.08 || u > 1.05) return 1;
  const along = smoothstep(0.08, 0.3, u) * (1 - smoothstep(0.9, 1.05, u));
  const under = smoothstep(-2.0, -1.05, v) * (1 - smoothstep(-0.75, -0.55, v));
  const behind = smoothstep(1.6, 1.0, v) * (1 - smoothstep(0.7, 0.9, -v + 1.6));
  return 1 - along * Math.max(0.62 * under, v > 0.8 ? 0.25 * behind : 0);
}

/** Pigment value, gold wash and glitter strength at a point of the coat. */
export function toneAt(species: Species, look: FeatherLook, sj: number, phi: number) {
  // value: darker down the flanks and under the body, with slow mottling over it all
  const sh = species.shading;
  let shade = 1 + sh.patch * (0.6 * noise1(sj * 2.7, 5) + 0.6 * noise1(phi * 8 + sj * 1.3, 6));
  let gold = 0;
  // glitter comes in patches: whole clumps of feathers catch the light, their neighbours stay dark
  const glit = look.fine
    ? 1
    : 0.12 +
      1.58 *
        smoothstep(
          -0.25,
          0.45,
          0.7 * noise1(sj * 6.1 + phi * 9, 41) + 0.6 * noise1(phi * 21 - sj * 3.3, 42),
        );
  if (!look.fine) {
    gold =
      look.iriStrength > 0 && sj < 6
        ? smoothstep(
            0.05,
            0.6,
            0.7 * noise1(sj * 3.4 + phi * 5, 31) + 0.5 * noise1(phi * 13 - sj * 2, 32),
          ) * sh.goldAmount
        : 0;
    const body = 1 - smoothstep(4.6, 5.6, sj);
    shade *=
      1 + (sh.flank - 1) * body * smoothstep(0.2, 0.55, phi) * (1 - smoothstep(0.72, 0.95, phi));
    shade *= 1 + (sh.under - 1) * smoothstep(2.6, 0.5, sj) * (1 - smoothstep(0.4, 0.7, phi));
  }
  return { shade, gold, glit };
}

export function specFromLook(
  look: FeatherLook,
  rng: Rng,
  shade = 1,
  gold = 0,
  goldHex = 0x6a6420,
  glit = 1,
) {
  const j = (0.8 + rng() * 0.4) * shade;
  const iri = col(look.iri).lerp(col(look.iriGraze), rng() * rng() * 0.45);
  const goldT = gold * rng();
  const sparkle = look.sparkle ?? 0;
  return {
    base: col(look.base).scaleRGB(j),
    tip: col(look.tip).lerp(col(goldHex), goldT).scaleRGB(j),
    iri,
    iri2: col(look.iriGraze),
    iriStrength:
      look.iriStrength *
      ((0.75 + rng() * 0.5) * (1 - sparkle) + 2.6 * Math.pow(rng(), 2.5) * sparkle) *
      (1 + gold * 1.5) *
      glit,
    iriPower: look.iriPower * (0.8 + rng() * 0.5),
    loose: look.loose ?? 0,
    round: look.round,
    cup: look.cup,
    channel: look.channel === 'gorget' ? CH_GORGET : look.channel === 'crown' ? CH_CROWN : CH_NONE,
  };
}
