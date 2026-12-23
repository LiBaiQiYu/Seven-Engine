import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { Species } from './species';
import { Loft, type SurfacePoint } from './loft';
import { applyAxisAngleInPlace, applyQuat, basisFromQuat, basisQuat } from '../mathx';
import { DEG, lerp } from './util';

// The skeleton. Plain bone hierarchy, every bone named, so a later behaviour
// (flight, preening) can grab what it needs:
//
// root
// ├─ hips ─ spine ─ chest ─ neck1 ─ neck2 ─ head ─ bill, jaw ─ tongue.1 ─ tongue.2 ─ tongue.3
// │   │              │                       ├─ eye.L/R
// │   │              │                       ├─ lidUpper.L/R, lidLower.L/R, nict.L/R
// │   │              ├─ sternum (breath)
// │   │              └─ shoulder.L/R ─ forearm.L/R ─ hand.L/R ─ primary.L/R.1…N
// │   │                                   └─ secondary.L/R.1…N
// │   └─ tail ─ rectrix.L/R.1…N
// └─ foot.L/R ─ tarsus.L/R, toe.L/R.1…4
//
// Feather bones (primary/secondary/rectrix) have +Z along the shaft and +Y out
// of the upper surface. Spine bones keep root-aligned axes at rest.

export type Side = 'L' | 'R';
export const SIDES: Side[] = ['L', 'R'];
export const sideSign = (s: Side) => (s === 'L' ? 1 : -1);

export class Bone {
  public readonly position = new Vector3(0, 0, 0);
  public readonly quaternion = new Quaternion();
  public readonly scale = new Vector3(1, 1, 1);
  public readonly children: Bone[] = [];
  public parent: Bone | null = null;

  public constructor(public readonly name: string) {}
}

export interface WingRig {
  side: Side;
  /** bones in a fixed order: shoulder, forearm, hand, primaries…, secondaries… */
  bones: Bone[];
  folded: Quaternion[];
  spread: Quaternion[];
  primaries: Bone[];
  secondaries: Bone[];
}

export interface RectrixRig {
  bone: Bone;
  /** signed index from the centre: ±0.5, ±1.5 … */
  k: number;
}

export interface EyeRig {
  side: Side;
  center: Vector3; // root space, rest
  out: Vector3;
  eye: Bone;
  lidUpper: Bone;
  lidLower: Bone;
  nict: Bone;
}

export interface RestPose {
  pos: Vector3;
  quat: Quaternion;
  worldPos: Vector3;
  worldQuat: Quaternion;
  /** rest bone-to-root matrix (column-major) */
  worldMatrix: Matrix4;
  /** inverse bind matrix in root space */
  inverseBind: Matrix4;
}

export interface Rig {
  species: Species;
  loft: Loft;
  rootBone: Bone;
  bones: Record<string, Bone>;
  list: Bone[];
  rest: Record<string, RestPose>;
  index(name: string): number;
  wings: Record<Side, WingRig>;
  rectrices: RectrixRig[];
  eyes: Record<Side, EyeRig>;
  /** hip sockets in hips-bone space, and ankles in root space */
  hipSocket: Record<Side, Vector3>;
  ankle: Record<Side, Vector3>;
  tarsusLength: number;
  /** flat 16-float skin matrices for every bone in `list` order */
  jointMatrices: Float32Array;
  /** world (root-space) matrices for every bone in `list` order */
  worldMatrices: Matrix4[];
  /** recomputes root-space matrices from current bone TRS, then skin matrices */
  updateMatrices(): Float32Array;
}

const V = (a: readonly [number, number, number]) => new Vector3(a[0], a[1], a[2]);
const mirror = (v: Vector3, sign: number) => new Vector3(v.x * sign, v.y, v.z);
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);

export function buildRig(species: Species): Rig {
  const loft = new Loft(species);
  const bones: Record<string, Bone> = {};
  const list: Bone[] = [];
  const rest: Record<string, RestPose> = {};

  function add(
    name: string,
    parent: string | null,
    worldPos: Vector3,
    worldQuat: Quaternion = new Quaternion(),
  ): Bone {
    const b = new Bone(name);
    const wp = worldPos.clone();
    const wq = worldQuat.clone();
    const r: RestPose = {
      pos: new Vector3(),
      quat: new Quaternion(),
      worldPos: wp,
      worldQuat: wq,
      worldMatrix: new Matrix4(),
      inverseBind: new Matrix4(),
    };
    if (parent) {
      const p = rest[parent];
      if (!p) throw new Error(`missing parent bone ${parent}`);
      const inv = p.worldQuat.clone().invert();
      applyQuat(wp.clone().sub(p.worldPos), inv, r.pos);
      r.quat.copy(inv).multiply(wq);
      const pb = bones[parent];
      if (!pb) throw new Error(`missing parent bone ${parent}`);
      pb.children.push(b);
      b.parent = pb;
    } else {
      r.pos.copy(wp);
      r.quat.copy(wq);
    }
    b.position.copy(r.pos);
    b.quaternion.copy(r.quat);
    bones[name] = b;
    rest[name] = r;
    list.push(b);
    return b;
  }

  const c = (s: number) => loft.center(s, new Vector3());
  const sp = species.spine;

  const rootBone = add('root', null, new Vector3());
  add('hips', 'root', c(sp.hips));
  add('spine', 'hips', c(sp.spine));
  add('chest', 'spine', c(sp.chest));
  add('neck1', 'chest', c(sp.neck1));
  add('neck2', 'neck1', c(sp.neck2));
  add('head', 'neck2', c(sp.head));

  // the throat sheet (species.throat): its foot on the breast, turning with the head, and its
  // middle, which the solver places between foot and chin
  add('throat', 'chest', c(sp.head));
  add('gular', 'chest', loft.point((species.throat[0] + species.throat[1]) / 2, 0, new Vector3()));

  // leaf bone the breath moves: breast and flanks hang off it
  add('sternum', 'chest', loft.point(sp.spine + 0.4, 0, new Vector3()));

  // bill
  const billBase = c(loft.sMax);
  const billDir = loft.axis(loft.sMax, new Vector3());
  const billQ = basisQuat(billDir, AXIS_Y);
  add('bill', 'head', billBase, billQ);
  add('jaw', 'head', billBase.clone().add(new Vector3(0, -0.012, -0.04)), billQ);
  // tongue: three segments along the lower mandible; the first slides out along the bill
  const billZ = new Vector3(0, 0, 1);
  applyQuat(billZ, billQ, billZ);
  const billY = new Vector3(0, 1, 0);
  applyQuat(billY, billQ, billY);
  const BL = species.bill.length;
  const tongueAt = (k: number) =>
    billBase
      .clone()
      .addScaledVector(billZ, k * BL)
      .addScaledVector(billY, -0.004 - species.bill.droop * k * k);
  add('tongue.1', 'jaw', tongueAt(0.06), billQ);
  add('tongue.2', 'tongue.1', tongueAt(0.5), billQ);
  add('tongue.3', 'tongue.2', tongueAt(0.7), billQ);

  // eyes
  const eyes = {} as Record<Side, EyeRig>;
  const sfc: SurfacePoint = {
    p: new Vector3(),
    n: new Vector3(),
    t: new Vector3(),
  };
  for (const side of SIDES) {
    const sg = sideSign(side);
    loft.surface(species.eye.s, species.eye.phi * Math.PI, sfc);
    const out = sfc.n
      .clone()
      .scale(0.7)
      .add(new Vector3(0.3, 0.02, 0.04))
      .normalize();
    const center = sfc.p.clone().addScaledVector(out, -species.eye.radius * species.eye.inset);
    out.x *= sg;
    center.x *= sg;
    const q = basisQuat(out, AXIS_Y);
    eyes[side] = {
      side,
      center,
      out,
      eye: add(`eye.${side}`, 'head', center, q),
      lidUpper: add(`lidUpper.${side}`, 'head', center, q),
      lidLower: add(`lidLower.${side}`, 'head', center, q),
      nict: add(`nict.${side}`, 'head', center, q),
    };
  }

  // wings
  const W = species.wing;
  const wings = {} as Record<Side, WingRig>;
  {
    const S = V(W.shoulder);
    const under = (u: number, v: number, depth: number) => {
      const q = loft.wingAt(u, v, 1);
      loft.surface(q.s, q.ang, sfc);
      return sfc.p.clone().addScaledVector(sfc.n, -depth);
    };
    const ta = species.tail.droop * DEG;
    const tailDir = new Vector3(0, -Math.sin(ta), -Math.cos(ta));
    const tailUp = new Vector3(0, Math.cos(ta), -Math.sin(ta));
    const meet = c(sp.tail)
      .addScaledVector(tailDir, species.tail.length[1] * W.rest.cross[0])
      .addScaledVector(tailUp, 0.03);
    meet.x = W.rest.cross[1];
    const E = under(0.03, 0.4, 0.02);
    const wrist = under(0.2, -0.35, 0.014);
    const N = sfc.n.clone();
    const hd = meet.clone().sub(wrist).normalize();
    N.addScaledVector(hd, -N.dot(hd)).normalize();
    const trail = new Vector3().crossVectors(N, hd);

    // spread pose directions (left wing): out along +X, trailing edge toward the tail
    const caudal = loft.axis(sp.spine, new Vector3()).scale(-1);
    const dorsal = new Vector3(0, -caudal.z, caudal.y);
    if (dorsal.z > 0) dorsal.scale(-1);
    const X = new Vector3(1, 0, 0);
    const rotIn = (dir: Vector3, n: Vector3, ang: number) => {
      const out = dir.clone();
      return applyAxisAngleInPlace(out, n, ang);
    };

    interface Spec {
      name: string;
      parent: string;
      pos: Vector3;
      dir: Vector3;
      n: Vector3;
      sDir: Vector3;
    }
    const specs: Spec[] = [];
    specs.push({
      name: 'shoulder',
      parent: 'chest',
      pos: S,
      dir: E.clone().sub(S),
      n: N,
      sDir: X.clone().scale(0.85).addScaledVector(caudal, 0.5),
    });
    specs.push({
      name: 'forearm',
      parent: 'shoulder',
      pos: E,
      dir: wrist.clone().sub(E),
      n: N,
      sDir: X.clone().scale(0.9).addScaledVector(caudal, -0.35),
    });
    specs.push({
      name: 'hand',
      parent: 'forearm',
      pos: wrist,
      dir: hd,
      n: N,
      sDir: X.clone(),
    });
    const np = W.primaries;
    for (let i = 0; i < np; i++) {
      const f = i / (np - 1);
      const base = wrist
        .clone()
        .addScaledVector(hd, (W.hand * (i + 0.4)) / np)
        .addScaledVector(trail, (1 - f) * 0.04)
        .addScaledVector(N, (1 - f) * 0.004);
      const dir = meet
        .clone()
        .addScaledVector(trail, (1 - f) * 0.05)
        .sub(base)
        .normalize();
      specs.push({
        name: `primary#${i + 1}`,
        parent: 'hand',
        pos: base,
        dir,
        n: N,
        sDir: rotIn(X, dorsal, lerp(58, -4, Math.pow(f, 0.62)) * DEG),
      });
    }
    const ns = W.secondaries;
    for (let j = 0; j < ns; j++) {
      const f = j / (ns - 1);
      const base = wrist
        .clone()
        .lerp(E, (j + 0.7) / (ns + 0.4))
        .addScaledVector(trail, 0.03 + f * 0.015);
      specs.push({
        name: `secondary#${j + 1}`,
        parent: 'forearm',
        pos: base,
        dir: rotIn(hd, N, lerp(7, 16, f) * DEG),
        n: N,
        sDir: rotIn(X, dorsal, lerp(82, 97, f) * DEG),
      });
    }

    for (const side of SIDES) {
      const sg = sideSign(side);
      const nm = (n: string) => (n.includes('#') ? n.replace('#', `.${side}.`) : `${n}.${side}`);
      const wr: WingRig = {
        side,
        bones: [],
        folded: [],
        spread: [],
        primaries: [],
        secondaries: [],
      };
      const spreadWorld: Record<string, Quaternion> = { chest: new Quaternion() };
      for (const s of specs) {
        const name = nm(s.name);
        const parent = s.parent === 'chest' ? 'chest' : nm(s.parent);
        const q = basisQuat(mirror(s.dir, sg), mirror(s.n, sg));
        const b = add(name, parent, mirror(s.pos, sg), q);
        const qs = basisQuat(mirror(s.sDir, sg), mirror(dorsal, sg));
        spreadWorld[name] = qs;
        wr.bones.push(b);
        const ownRest = rest[name];
        const pRest = spreadWorld[parent];
        if (!ownRest || !pRest) throw new Error(`missing wing rest ${name}`);
        wr.folded.push(ownRest.quat.clone());
        wr.spread.push(pRest.clone().invert().multiply(qs));
        if (s.name.startsWith('primary')) wr.primaries.push(b);
        if (s.name.startsWith('secondary')) wr.secondaries.push(b);
      }
      wings[side] = wr;
    }
  }

  // tail
  const T = species.tail;
  const rectrices: RectrixRig[] = [];
  {
    const a = T.droop * DEG;
    const dir = new Vector3(0, -Math.sin(a), -Math.cos(a));
    const up = new Vector3(0, Math.cos(a), -Math.sin(a));
    const q = basisQuat(dir, up);
    const base = c(sp.tail);
    add('tail', 'hips', base, q);
    const right = new Vector3(1, 0, 0);
    applyQuat(right, q, right);
    for (const side of SIDES) {
      for (let i = 0; i < T.rectrices; i++) {
        // bone +X is the bird's right, so left feathers sit at negative k
        const k = (i + 0.5) * (side === 'L' ? -1 : 1);
        // closed, the rectrices lie stacked almost on top of each other, the central pair uppermost
        const pos = base
          .clone()
          .addScaledVector(right, k * 0.006)
          .addScaledVector(up, -i * 0.004 - (side === 'L' ? 0.002 : 0))
          .addScaledVector(dir, 0.02);
        const qk = q.clone().multiply(new Quaternion().fromAxisAngle(AXIS_Y, k * T.restFan * DEG));
        rectrices.push({
          bone: add(`rectrix.${side}.${i + 1}`, 'tail', pos, qk),
          k,
        });
      }
    }
  }

  // legs: feet are planted on the perch (children of root), the tarsus aims at the hip
  const L = species.legs;
  const hipSocket = {} as Record<Side, Vector3>;
  const ankle = {} as Record<Side, Vector3>;
  let tarsusLength = 0.1;
  for (const side of SIDES) {
    const sg = sideSign(side);
    const foot = new Vector3(L.spread * sg, 0, 0);
    add(`foot.${side}`, 'root', foot);
    const ank = foot.clone().add(new Vector3(0, 0.014, -0.012));
    const hipW = new Vector3(L.hip[0] * sg, L.hip[1], L.hip[2]);
    ankle[side] = ank;
    const hipsRest = rest.hips;
    if (!hipsRest) throw new Error('missing hips rest');
    hipSocket[side] = hipW.clone().sub(hipsRest.worldPos);
    tarsusLength = hipW.distanceTo(ank);
    add(`tarsus.${side}`, `foot.${side}`, ank, basisQuat(hipW.clone().sub(ank), AXIS_X));
    for (let i = 0; i < 4; i++) add(`toe.${side}.${i + 1}`, `foot.${side}`, foot);
  }

  // rest world matrices + inverse binds
  const ONE = new Vector3(1, 1, 1);
  for (const b of list) {
    const r = rest[b.name];
    if (!r) continue;
    r.worldMatrix.compose(r.worldPos, r.worldQuat, ONE);
    r.inverseBind.copy(r.worldMatrix).invert();
  }

  const idx = new Map(list.map((b, i) => [b.name, i]));
  const jointMatrices = new Float32Array(list.length * 16);
  const worldMatrices = list.map(() => new Matrix4());

  const rig: Rig = {
    species,
    loft,
    rootBone,
    bones,
    list,
    rest,
    index: (n) => {
      const i = idx.get(n);
      if (i === undefined) throw new Error(`no bone ${n}`);
      return i;
    },
    wings,
    rectrices,
    eyes,
    hipSocket,
    ankle,
    tarsusLength,
    jointMatrices,
    worldMatrices,
    updateMatrices() {
      // compute root-space bone matrices in list order (parents always come before children)
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!b) continue;
        const wm = worldMatrices[i];
        if (!wm) continue;
        wm.compose(b.position, b.quaternion, b.scale);
        if (b.parent) {
          const pi = idx.get(b.parent.name);
          const pw = pi === undefined ? undefined : worldMatrices[pi];
          if (pw) wm.premultiply(pw);
        }
        const r = rest[b.name];
        if (r) {
          // skinMat = boneWorld * inverseBind, write straight into the palette
          writeMatrixProduct(wm, r.inverseBind, jointMatrices, i * 16);
        }
      }
      return jointMatrices;
    },
  };
  rig.updateMatrices();
  return rig;
}

function writeMatrixProduct(a: Matrix4, b: Matrix4, out: Float32Array, offset: number): void {
  const ae = a.elements;
  const be = b.elements;
  for (let c = 0; c < 4; c++) {
    const b0 = be[c * 4] ?? 0;
    const b1 = be[c * 4 + 1] ?? 0;
    const b2 = be[c * 4 + 2] ?? 0;
    const b3 = be[c * 4 + 3] ?? 0;
    for (let r = 0; r < 4; r++) {
      out[offset + c * 4 + r] =
        (ae[r] ?? 0) * b0 + (ae[4 + r] ?? 0) * b1 + (ae[8 + r] ?? 0) * b2 + (ae[12 + r] ?? 0) * b3;
    }
  }
}

export function restBasis(rest: RestPose, x: Vector3, y: Vector3, z: Vector3): void {
  basisFromQuat(rest.worldQuat, x, y, z);
}

export function requireRest(rig: Rig, name: string): RestPose {
  const r = rig.rest[name];
  if (!r) throw new Error(`missing rest ${name}`);
  return r;
}

export function requireBone(rig: Rig, name: string): Bone {
  const b = rig.bones[name];
  if (!b) throw new Error(`missing bone ${name}`);
  return b;
}
