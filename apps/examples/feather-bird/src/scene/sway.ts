import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { Mesh } from '@ure/geometry';
import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';
import { GRIP_X } from './branch';
import { Spring } from '../bird/util';

// The twig gives a little under the bird. It is held off-screen to the left and bends as
// one mode, a cantilever: a point at x moves phi(x) times the tip's motion, up-down and
// a little sideways, each on its own damped spring. The bird's weight sags it where it
// stands; a landing or a push-off is a kick. The side shoot rides along rigidly at its
// root and its tip lags behind on a spring of its own, so the buds nod after the twig.
//
// Engine ADR-0112: branch meshes now deform per-vertex in both GLSL and WGSL via
// `MaterialShaderExtension` (including bent shadows). `matrixFor()` is retained for
// the wireframe sketch overlay.

export const BRANCH_SWAY_EXT_ID = 'feather-bird.branch-sway';
export const BRANCH_FUZZ_EXT_ID = 'feather-bird.branch-fuzz';

const BRANCH_SWAY_GLSL = {
  vertexHeader: `
vec3 branchQuatRotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}`,
  vertexTransform: `
vec4 sw0 = u_ext[0];
vec4 sw1 = u_ext[1];
vec3 swP = extWorldPos;
if (sw1.w > 0.5) {
  vec3 swAxis = u_ext[2].xyz;
  float swInvLenSq = u_ext[2].w;
  vec3 swRel = swP - sw1.xyz;
  float swU = clamp(dot(swRel, swAxis) * swInvLenSq, 0.0, 1.0);
  vec3 swRot = branchQuatRotate(u_ext[5], swRel);
  vec3 swBend = u_ext[3].xyz * swU;
  if (sw1.w > 1.5) {
    swBend += u_ext[4].xyz * (swU * swU);
  }
  swP = sw1.xyz + swRot + swBend;
}
float swS = max(0.0, (swP.x - sw0.z) * sw0.w);
float swPhi = swS * swS;
swP.y += sw0.x * swPhi;
swP.z += sw0.y * swPhi;
extWorldPos = swP;
float swDphi = 2.0 * swS * sw0.w;
vec3 swN = extLocalNormal + vec3(-swDphi * (sw0.x * extLocalNormal.y + sw0.y * extLocalNormal.z), 0.0, 0.0);
float swNL = length(swN);
if (swNL > 1e-5) { extLocalNormal = swN / swNL; }`,
} as const;

const BRANCH_SWAY_WGSL = {
  vertexHeader: `
fn branchQuatRotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}`,
  vertexTransform: `
let sw0 = u_ext[0];
let sw1 = u_ext[1];
var swP = extWorldPos;
if (sw1.w > 0.5) {
  let swAxis = u_ext[2].xyz;
  let swInvLenSq = u_ext[2].w;
  let swRel = swP - sw1.xyz;
  let swU = clamp(dot(swRel, swAxis) * swInvLenSq, 0.0, 1.0);
  let swRot = branchQuatRotate(u_ext[5], swRel);
  var swBend = u_ext[3].xyz * swU;
  if (sw1.w > 1.5) {
    swBend += u_ext[4].xyz * (swU * swU);
  }
  swP = sw1.xyz + swRot + swBend;
}
let swS = max(0.0, (swP.x - sw0.z) * sw0.w);
let swPhi = swS * swS;
swP.y += sw0.x * swPhi;
swP.z += sw0.y * swPhi;
extWorldPos = swP;
let swDphi = 2.0 * swS * sw0.w;
let swN = extLocalNormal + vec3f(-swDphi * (sw0.x * extLocalNormal.y + sw0.y * extLocalNormal.z), 0.0, 0.0);
let swNL = length(swN);
if (swNL > 1e-5) { extLocalNormal = swN / swNL; }`,
} as const;

const BRANCH_FUZZ_GLSL_HEADER = `
float fzHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float fzNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fzHash(i), fzHash(i + vec2(1.0, 0.0)), f.x),
    mix(fzHash(i + vec2(0.0, 1.0)), fzHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}`;

const BRANCH_FUZZ_WGSL_HEADER = `
fn fzHash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + vec3f(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
fn fzNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fzHash(i), fzHash(i + vec2f(1.0, 0.0)), f.x),
    mix(fzHash(i + vec2f(0.0, 1.0)), fzHash(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}`;

// 14-shell procedural fur/moss over the loaded perch twig (ADR-0112 shader extension):
// each layer displaces along the world normal after sway deformation, and the fragment
// hook cuts radial strands with noise-jittered cells, alpha-to-coverage cutout, bark/moss
// tint and tip lightening. Uniforms 0..5 stay the branch sway block; `u_ext[6]` / `u_ext[7]`
// carry shell height metadata (layer fraction, total height, seed, gripX, feltX0, rootY).
const BRANCH_FUZZ_GLSL = {
  vertexHeader: BRANCH_SWAY_GLSL.vertexHeader,
  vertexTransform: `${BRANCH_SWAY_GLSL.vertexTransform}
vec3 fzNormalRaw = u_normalMatrix * extLocalNormal;
float fzNormalLen = length(fzNormalRaw);
vec3 fzNormal = fzNormalLen > 1e-5 ? fzNormalRaw / fzNormalLen : vec3(0.0, 1.0, 0.0);
float fzLayer = u_ext[6].x;
float fzHeight = u_ext[6].y;
float fzGrip = smoothstep(0.13, 0.25, abs(extWorldPos.x - u_ext[7].x));
float fzFeltFade = smoothstep(u_ext[7].y, u_ext[7].y + 0.5, extWorldPos.x);
extWorldPos += fzNormal * (fzLayer * fzHeight * mix(0.16, 1.0, fzGrip) * fzFeltFade);`,
  fragmentHeader: BRANCH_FUZZ_GLSL_HEADER,
  fragmentSurface: `
float fzT = clamp(u_ext[6].x, 0.0, 1.0);
float fzGripF = smoothstep(0.12, 0.24, abs(extWorldPos.x - u_ext[7].x));
float fzLeftF = smoothstep(u_ext[7].y, u_ext[7].y + 0.5, extWorldPos.x);
float fzFade = mix(0.16, 1.0, fzGripF) * fzLeftF;
float fzSeed = u_ext[6].z;
vec2 fzUv = extUv * vec2(260.0, 82.0) + vec2(fzSeed, fzSeed * 0.37);
vec2 fzCell = floor(fzUv);
vec2 fzF = fract(fzUv) - 0.5;
float fzTipHash = fzHash(fzCell + 3.7);
float fzLean = fzHash(fzCell + 11.3);
float fzFine = fzHash(vec2(fzUv.x * 2.31, fzCell.y) + 5.1);
fzF.x += (fzLean - 0.5) * 0.55 * (0.35 + fzT);
fzF.y += (fzFine - 0.5) * 0.28;
float fzRadial = 1.0 - smoothstep(0.16, 0.46, length(fzF * vec2(1.0, 0.75)));
float fzTip = 0.14 + 0.86 * fzTipHash;
float fzStrand = fzRadial * smoothstep(fzTip + 0.10, fzTip - 0.04, fzT);
float fzFeltMask = (1.0 - smoothstep(0.06, 0.34, fzT)) * smoothstep(0.28, 0.72, fzHash(fzCell + 19.3));
float fzCoverage = clamp(max(fzStrand, fzFeltMask * 0.9) * fzFade, 0.0, 1.0);
extAlpha = fzCoverage;
float fzTop = smoothstep(-0.045, 0.06, extWorldPos.y - u_ext[7].w);
float fzMossAmt = smoothstep(0.28, 0.78, fzTop * (0.62 + 0.38 * fzNoise(extWorldPos.xz * 18.0 + vec2(fzSeed, 0.0))));
vec3 fzMoss = mix(vec3(0.055, 0.075, 0.025), vec3(0.17, 0.24, 0.075), fzFine);
vec3 fzBark = max(extAlbedo, vec3(0.025)) * vec3(1.10, 0.92, 0.78) + vec3(0.008, 0.006, 0.004);
vec3 fzColor = mix(fzBark, fzMoss, fzMossAmt * 0.78);
fzColor *= mix(0.62, 1.24, clamp(fzT * (0.60 + 0.40 * fzTipHash), 0.0, 1.0));
fzColor *= 0.72 + 0.28 * fzRadial;
extAlbedo = max(fzColor, vec3(0.010));
extEmissive = vec3(0.0);
extRoughness = mix(0.95, 0.76, fzT * fzFine);
extMetallic = 0.0;`,
} as const;

const BRANCH_FUZZ_WGSL = {
  vertexHeader: BRANCH_SWAY_WGSL.vertexHeader,
  vertexTransform: `${BRANCH_SWAY_WGSL.vertexTransform}
let fzNormalRaw = u.normal * extLocalNormal;
let fzNormalLen = length(fzNormalRaw);
let fzNormal = fzNormalRaw / max(fzNormalLen, 1e-5);
let fzLayer = u_ext[6].x;
let fzHeight = u_ext[6].y;
let fzGrip = smoothstep(0.13, 0.25, abs(extWorldPos.x - u_ext[7].x));
let fzFeltFade = smoothstep(u_ext[7].y, u_ext[7].y + 0.5, extWorldPos.x);
extWorldPos += fzNormal * (fzLayer * fzHeight * mix(0.16, 1.0, fzGrip) * fzFeltFade);`,
  fragmentHeader: BRANCH_FUZZ_WGSL_HEADER,
  fragmentSurface: `
let fzT = clamp(u_ext[6].x, 0.0, 1.0);
let fzGripF = smoothstep(0.12, 0.24, abs(extWorldPos.x - u_ext[7].x));
let fzLeftF = smoothstep(u_ext[7].y, u_ext[7].y + 0.5, extWorldPos.x);
let fzFade = mix(0.16, 1.0, fzGripF) * fzLeftF;
let fzSeed = u_ext[6].z;
let fzUv = extUv * vec2f(260.0, 82.0) + vec2f(fzSeed, fzSeed * 0.37);
let fzCell = floor(fzUv);
var fzF = fract(fzUv) - vec2f(0.5);
let fzTipHash = fzHash(fzCell + vec2f(3.7));
let fzLean = fzHash(fzCell + vec2f(11.3));
let fzFine = fzHash(vec2f(fzUv.x * 2.31, fzCell.y) + vec2f(5.1));
fzF.x += (fzLean - 0.5) * 0.55 * (0.35 + fzT);
fzF.y += (fzFine - 0.5) * 0.28;
let fzRadial = 1.0 - smoothstep(0.16, 0.46, length(fzF * vec2f(1.0, 0.75)));
let fzTip = 0.14 + 0.86 * fzTipHash;
let fzStrand = fzRadial * (1.0 - smoothstep(fzTip - 0.04, fzTip + 0.10, fzT));
let fzFeltMask = (1.0 - smoothstep(0.06, 0.34, fzT)) * smoothstep(0.28, 0.72, fzHash(fzCell + vec2f(19.3)));
let fzCoverage = clamp(max(fzStrand, fzFeltMask * 0.9) * fzFade, 0.0, 1.0);
extAlpha = fzCoverage;
let fzTop = smoothstep(-0.045, 0.06, extWorldPos.y - u_ext[7].w);
let fzMossAmt = smoothstep(0.28, 0.78, fzTop * (0.62 + 0.38 * fzNoise(extWorldPos.xz * 18.0 + vec2f(fzSeed, 0.0))));
let fzMoss = mix(vec3f(0.055, 0.075, 0.025), vec3f(0.17, 0.24, 0.075), fzFine);
let fzBark = max(extAlbedo, vec3f(0.025)) * vec3f(1.10, 0.92, 0.78) + vec3f(0.008, 0.006, 0.004);
var fzColor = mix(fzBark, fzMoss, fzMossAmt * 0.78);
fzColor *= mix(0.62, 1.24, clamp(fzT * (0.60 + 0.40 * fzTipHash), 0.0, 1.0));
fzColor *= 0.72 + 0.28 * fzRadial;
extAlbedo = max(fzColor, vec3f(0.010));
extEmissive = vec3f(0.0);
extRoughness = mix(0.95, 0.76, fzT * fzFine);
extMetallic = 0.0;`,
} as const;

function swayModeFor(name: string): number {
  if (name === 'buds' || name === 'hairs') return 2;
  if (name === 'shoot') return 1;
  return 0;
}

const XA = -3;
const XT = 1.8;
const INV = 1 / (XT - XA);

function phi(x: number): number {
  const s = Math.max(0, (x - XA) * INV);
  return s * s;
}

function dphi(x: number): number {
  return 2 * Math.max(0, (x - XA) * INV) * INV;
}

class Lag {
  readonly p = new Vector3();
  readonly v = new Vector3();
  constructor(
    public readonly freq: number,
    public readonly zeta: number,
  ) {}
  reset(at: Vector3): void {
    this.p.copy(at);
    this.v.set(0, 0, 0);
  }
  step(target: Vector3, dt: number): Vector3 {
    const w = 2 * Math.PI * this.freq;
    const n = Math.max(1, Math.ceil(dt * this.freq * 8));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      for (const k of ['x', 'y', 'z'] as const) {
        this.v[k] += (-w * w * (this.p[k] - target[k]) - 2 * this.zeta * w * this.v[k]) * h;
      }
      this.p.addScaledVector(this.v, h);
    }
    return this.p;
  }
}

export interface SwayEntry {
  readonly name: string;
  readonly mesh: Mesh;
}

export interface Sway {
  /** 0 = rigid, 1 = default, more = softer */
  give: number;
  /** how far the twig has moved at world x */
  at(x: number, out: Vector3): Vector3;
  /** the bird's weight: on the twig at x, or off it (null) */
  load(x: number | null): void;
  /** come to rest under the present load at once (no bounce at the start) */
  settle(): void;
  /** feet pressing on the twig at x (a landing, a push-off); side: which way along z, -1..1 */
  push(x: number, strength: number, side?: number): void;
  /** measure the shoot stem from the loaded branch entries */
  attach(entries: readonly SwayEntry[]): void;
  /** anchor the approximate shear so the twig deflection matches the rider at this x */
  setFocusX(x: number): void;
  /** is this ray among the flowers? fills in the nearest point on the stem */
  reach(rayOrigin: Vector3, rayDir: Vector3, out: Vector3): boolean;
  /** the pointer brushes past the shoot at this point on the stem, moving this fast, for dt seconds */
  brush(at: Vector3, velocity: Vector3, dt: number): void;
  update(dt: number): void;
  /** Create a vertex-shader extension sharing `BRANCH_SWAY_EXT_ID` for a branch mesh. */
  createBranchSwayExtension(name: string): MaterialShaderExtension;
  /** Create the combined sway + 14-shell felt/moss fur extension for a layer (`layerFraction` 0 inner -> 1 outer). */
  createBranchFuzzExtension(
    name: string,
    layerFraction: number,
    height: number,
    feltX0?: number,
  ): MaterialShaderExtension;
  /** Pack current cantilever + shoot/bud lag uniforms into an extension's 32-float buffer. */
  writeUniforms(name: string, out: Float32Array): void;
  /** model matrix for a branch mesh (identity if the branch is rigid) */
  matrixFor(name: string, out: Matrix4): Matrix4;
}

/** squared distance between a ray and a segment, closest point on the segment written to `out` */
function raySegmentSq(origin: Vector3, dir: Vector3, a: Vector3, b: Vector3, out: Vector3): number {
  const ux = dir.x;
  const uy = dir.y;
  const uz = dir.z;
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const vz = b.z - a.z;
  const w0x = origin.x - a.x;
  const w0y = origin.y - a.y;
  const w0z = origin.z - a.z;
  const aa = ux * ux + uy * uy + uz * uz;
  const bb = ux * vx + uy * vy + uz * vz;
  const cc = vx * vx + vy * vy + vz * vz;
  const dd = ux * w0x + uy * w0y + uz * w0z;
  const ee = vx * w0x + vy * w0y + vz * w0z;
  const det = aa * cc - bb * bb;
  let s = det > 1e-12 ? (aa * ee - bb * dd) / det : 0;
  s = Math.max(0, Math.min(1, s));
  let t = aa > 1e-12 ? (bb * s - dd) / aa : 0;
  if (t < 0) {
    t = 0;
    s = cc > 1e-12 ? Math.max(0, Math.min(1, -ee / cc)) : 0;
  }
  const px = a.x + vx * s;
  const py = a.y + vy * s;
  const pz = a.z + vz * s;
  const qx = origin.x + ux * t - px;
  const qy = origin.y + uy * t - py;
  const qz = origin.z + uz * t - pz;
  out.set(px, py, pz);
  return qx * qx + qy * qy + qz * qz;
}

export function createSway(): Sway {
  const up = new Spring(3.4, 0.2);
  const side = new Spring(2.9, 0.22);
  const stem = new Lag(4.5, 0.45);
  const heads = new Lag(2.6, 0.3);
  const SHOOT = 0.5;
  const hand = new Lag(4.2, 0.38);
  const rest = new Vector3();
  const BRUSH = 20;
  const BRUSH_MAX = 0.4;
  const REACH = 0.11;
  const SAG = 0.005;
  const KICK = 1.0;

  const shootRoot = new Vector3(0.95, 0.04, 0.1);
  const shootAxis = new Vector3(0.45, 0.65, 0);
  const shootMove = new Vector3();
  const shootBend = new Vector3();
  const budBend = new Vector3();
  const carried = new Vector3();
  const stemAt = new Vector3();
  const tmp = new Vector3();
  const tmp2 = new Vector3();
  const cross = new Vector3();
  let hasShoot = false;
  let first = true;
  let loadX: number | null = null;
  let focusX = 0.2;
  let shearY = 0;
  let shearZ = 0;
  const shootQuat = new Quaternion();
  const baseMatrix = new Matrix4();
  const extraMatrix = new Matrix4();
  const rotMatrix = new Matrix4();
  const transMatrix = new Matrix4();
  const shootBendTotal = new Vector3();

  const sagTarget = (): number => {
    if (loadX === null) return 0;
    const p = phi(GRIP_X);
    if (p < 1e-6) return 0;
    return (-SAG * sway.give * phi(loadX)) / (p * p);
  };

  const sway: Sway = {
    give: 1,
    at(x: number, out: Vector3): Vector3 {
      const f = phi(x);
      return out.set(0, up.x * f, side.x * f);
    },
    load(x: number | null): void {
      loadX = x;
    },
    settle(): void {
      up.x = sagTarget();
      up.v = 0;
      side.x = 0;
      side.v = 0;
      first = true;
    },
    push(x: number, strength: number, s = 0): void {
      const f = phi(x) * KICK * strength * sway.give;
      up.kick(-f);
      side.kick(f * 0.35 * s);
    },
    attach(entries: readonly SwayEntry[]): void {
      const shoot = entries.find((e) => e.name === 'shoot');
      hasShoot = Boolean(shoot);
      if (!shoot) return;
      const prim = shoot.mesh.primitives[0];
      const pos = prim?.vertices.attributes.find((a) => a.semantic === 'POSITION');
      if (!prim || !pos) return;
      const stride = Math.max(1, Math.floor(pos.strideBytes / 4));
      const offset = Math.floor(pos.offsetBytes / 4);
      const data = prim.vertices.data;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < prim.vertices.vertexCount; i++) {
        const y = data[i * stride + offset + 1] ?? 0;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      let nl = 0;
      let nh = 0;
      let lx = 0;
      let ly = 0;
      let lz = 0;
      let hx = 0;
      let hy = 0;
      let hz = 0;
      for (let i = 0; i < prim.vertices.vertexCount; i++) {
        const base = i * stride + offset;
        const x = data[base] ?? 0;
        const y = data[base + 1] ?? 0;
        const z = data[base + 2] ?? 0;
        if (y < minY + 0.03) {
          lx += x;
          ly += y;
          lz += z;
          nl++;
        }
        if (y > maxY - 0.03) {
          hx += x;
          hy += y;
          hz += z;
          nh++;
        }
      }
      shootRoot.set(lx / Math.max(nl, 1), ly / Math.max(nl, 1), lz / Math.max(nl, 1));
      shootAxis.set(
        hx / Math.max(nh, 1) - shootRoot.x,
        hy / Math.max(nh, 1) - shootRoot.y,
        hz / Math.max(nh, 1) - shootRoot.z,
      );
      first = true;
    },
    setFocusX(x: number): void {
      focusX = x;
    },
    reach(rayOrigin: Vector3, rayDir: Vector3, out: Vector3): boolean {
      if (!hasShoot) return false;
      tmp2.copy(shootRoot).add(shootAxis);
      tmp.copy(shootRoot).lerp(tmp2, 0.15);
      return raySegmentSq(rayOrigin, rayDir, tmp, tmp2, out) < REACH * REACH;
    },
    brush(at: Vector3, velocity: Vector3, dt: number): void {
      const ax = shootAxis;
      const lenSq = ax.lengthSq() || 1;
      tmp.copy(at).sub(shootRoot);
      const u = Math.max(0, Math.min(1, tmp.dot(ax) / lenSq));
      tmp2.copy(ax).normalize();
      const speed = Math.max(0.3, Math.min(2, velocity.length()));
      hand.v.addScaledVector(velocity, BRUSH * dt * speed * (0.3 + u));
      hand.v.addScaledVector(tmp2, -hand.v.dot(tmp2) * 0.8);
      if (hand.v.length() > BRUSH_MAX) hand.v.scale(BRUSH_MAX / hand.v.length());
    },
    update(dt: number): void {
      if (dt <= 0) return;
      up.step(sagTarget(), dt);
      side.step(0, dt);
      // linearised cantilever shear matched to the current rider x
      const fx = Math.max(XA + 0.15, focusX);
      const denom = fx - XA;
      shearY = (phi(fx) * up.x) / denom;
      shearZ = (phi(fx) * side.x) / denom;

      const root = shootRoot;
      const axis = shootAxis;
      const slope = dphi(root.x);
      const ride = phi(root.x);
      shootMove.set(0, -slope * side.x, slope * up.x);
      carried.copy(axis);
      cross.crossVectors(shootMove, axis);
      carried.add(cross);
      carried.y += ride * up.x;
      carried.z += ride * side.x;
      if (first) {
        first = false;
        stem.reset(carried);
        heads.reset(carried);
        hand.reset(rest);
      }
      stem.step(carried, dt);
      hand.step(rest, dt);
      stemAt.copy(carried).lerp(stem.p, SHOOT).add(hand.p);
      heads.step(stemAt, dt);
      shootBend.copy(stemAt).sub(carried);
      budBend.copy(heads.p).sub(stemAt).scale(SHOOT);

      const angle = shootMove.length();
      if (angle > 1e-6) {
        tmp.copy(shootMove).scale(1 / angle);
        shootQuat.fromAxisAngle(tmp, angle);
      } else {
        shootQuat.identity();
      }
    },
    createBranchSwayExtension(name: string): MaterialShaderExtension {
      const ext = createShaderExtension({
        id: BRANCH_SWAY_EXT_ID,
        glsl: BRANCH_SWAY_GLSL,
        wgsl: BRANCH_SWAY_WGSL,
        affectsShadow: true,
      });
      sway.writeUniforms(name, ext.uniforms);
      return ext;
    },
    createBranchFuzzExtension(
      name: string,
      layerFraction: number,
      height: number,
      feltX0: number = -3.25,
    ): MaterialShaderExtension {
      const ext = createShaderExtension({
        id: BRANCH_FUZZ_EXT_ID,
        glsl: BRANCH_FUZZ_GLSL,
        wgsl: BRANCH_FUZZ_WGSL,
        affectsShadow: false,
      });
      sway.writeUniforms(name, ext.uniforms);
      ext.uniforms[24] = Math.min(1, Math.max(0, layerFraction));
      ext.uniforms[25] = Math.max(0, height);
      ext.uniforms[26] = 0;
      ext.uniforms[27] = 0;
      ext.uniforms[28] = GRIP_X;
      ext.uniforms[29] = feltX0;
      ext.uniforms[30] = 0;
      ext.uniforms[31] = 0;
      return ext;
    },
    writeUniforms(name: string, out: Float32Array): void {
      const invLenSq = 1 / Math.max(shootAxis.lengthSq(), 1e-6);
      out[0] = up.x;
      out[1] = side.x;
      out[2] = XA;
      out[3] = INV;
      out[4] = shootRoot.x;
      out[5] = shootRoot.y;
      out[6] = shootRoot.z;
      out[7] = swayModeFor(name);
      out[8] = shootAxis.x;
      out[9] = shootAxis.y;
      out[10] = shootAxis.z;
      out[11] = invLenSq;
      out[12] = shootBend.x;
      out[13] = shootBend.y;
      out[14] = shootBend.z;
      out[15] = 0;
      out[16] = budBend.x;
      out[17] = budBend.y;
      out[18] = budBend.z;
      out[19] = 0;
      out[20] = shootQuat.x;
      out[21] = shootQuat.y;
      out[22] = shootQuat.z;
      out[23] = shootQuat.w;
    },
    matrixFor(name: string, out: Matrix4): Matrix4 {
      if (Math.abs(shearY) < 1e-9 && Math.abs(shearZ) < 1e-9) {
        // shear is zero but shoot may still lag; fall through to shoot extra
        baseMatrix.identity();
      } else {
        const e = baseMatrix.elements;
        e[0] = 1;
        e[1] = shearY;
        e[2] = shearZ;
        e[3] = 0;
        e[4] = 0;
        e[5] = 1;
        e[6] = 0;
        e[7] = 0;
        e[8] = 0;
        e[9] = 0;
        e[10] = 1;
        e[11] = 0;
        e[12] = 0;
        e[13] = -shearY * XA;
        e[14] = -shearZ * XA;
        e[15] = 1;
      }
      const isShoot = name === 'shoot' || name === 'buds' || name === 'hairs';
      if (!isShoot) {
        return out.copy(baseMatrix);
      }
      // extra = T(bend) * T(root) * R * T(-root)
      transMatrix.makeTranslation(shootRoot.x, shootRoot.y, shootRoot.z);
      rotMatrix.identity();
      // compose quaternion rotation
      const q = shootQuat;
      const x = q.x;
      const y = q.y;
      const z = q.z;
      const w = q.w;
      const r = rotMatrix.elements;
      r[0] = 1 - 2 * (y * y + z * z);
      r[1] = 2 * (x * y + z * w);
      r[2] = 2 * (x * z - y * w);
      r[3] = 0;
      r[4] = 2 * (x * y - z * w);
      r[5] = 1 - 2 * (x * x + z * z);
      r[6] = 2 * (y * z + x * w);
      r[7] = 0;
      r[8] = 2 * (x * z + y * w);
      r[9] = 2 * (y * z - x * w);
      r[10] = 1 - 2 * (x * x + y * y);
      r[11] = 0;
      r[12] = 0;
      r[13] = 0;
      r[14] = 0;
      r[15] = 1;
      // extra = T(root) * R * T(-root)
      extraMatrix.multiplyMatrices(transMatrix, rotMatrix);
      tmp.set(-shootRoot.x, -shootRoot.y, -shootRoot.z);
      transMatrix.makeTranslation(tmp.x, tmp.y, tmp.z);
      extraMatrix.multiply(transMatrix);
      shootBendTotal.copy(shootBend);
      if (name === 'buds' || name === 'hairs') shootBendTotal.add(budBend);
      transMatrix.makeTranslation(shootBendTotal.x, shootBendTotal.y, shootBendTotal.z);
      extraMatrix.premultiply(transMatrix);
      return out.multiplyMatrices(baseMatrix, extraMatrix);
    },
  };
  return sway;
}
