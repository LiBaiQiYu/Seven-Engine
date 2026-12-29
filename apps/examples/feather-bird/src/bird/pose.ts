import { Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { FeatherParams } from '@ure/renderer-core/experimental';
import type { Rig, Side } from './rig';
import { requireBone, requireRest, SIDES, sideSign } from './rig';
import { LID } from './parts';
import { applyQuatInPlace, basisQuat, mat4MakeBasis } from '../mathx';
import { clamp, DEG, lerp, smoothstep } from './util';

// The pose is the seam between motion and rig. Behaviour layers never touch
// bones: they add to these channels, and applyPose() turns the channels into
// bone transforms and feather uniforms. A new behaviour (flight, preening)
// writes the same channels, or adds its own and teaches the solver about it.

export interface WingPose {
  /** 0 folded … 1 spread */
  spread: number;
  /** wing swung away from the body, radians */
  lift: number;
  /** wingtips lowered, radians */
  droop: number;
  /** spread wing only: swung forward (+) or back (−) about the body's long axis, and raised (+), radians */
  sweep: number;
  raise: number;
  /**
   * Folded wing held off the flank (preening under it): out swings the whole resting wing away
   * from the body about the shoulder (the tip leaves the rump), twist turns its leading edge up
   * off the flank, radians.
   */
  out: number;
  twist: number;
}

const REST_WING: WingPose = { spread: 0, lift: 0, droop: 0, sweep: 0, raise: 0, out: 0, twist: 0 };

export class Pose {
  // gaze: where the bill points, in root space. yaw + = bird's left, pitch + = up.
  headYaw = 0;
  headPitch = 0;
  headRoll = 0;
  /** extra head translation, root space */
  headShift = new Vector3();
  /** 1 = head position fully held against body motion */
  headStabil = 0.85;

  /**
   * Reach: put the bill TIP on this root-space point. weight 0 = ignore, 1 = exactly there.
   */
  reachTarget = new Vector3();
  reachWeight = 0;
  /**
   * Reach along a given line: with reachPin 1 the bill lies along reachDir (unit, root space,
   * base to tip) with its tip on the target, wherever that puts the head.
   */
  reachDir = new Vector3(0, 0, 1);
  reachPin = 0;
  reachRoll = 0;

  // body (hips)
  bodyYaw = 0;
  bodyPitch = 0; // + = lean forward
  bodyRoll = 0;
  bodyShift = new Vector3();
  chestPitch = 0;

  /** -1 … 1, drives the sternum */
  breath = 0;

  // feathers
  fluff = 0; // radians of lift, global
  lift = new Float32Array(8); // extra lift along the body: [0] bill … [7] tail
  gorget = 0;
  crest = 0;

  // eyes: 0 open … 1 closed
  lidUpper = 0;
  lidLower = 0;
  nict = 0;
  // feet: the perch's slope under them, thickness relative to the rest perch, and grip
  feetSlope = 0;
  feetScale = 1;
  grip = 1;

  /** 0 shut … 1 wide open (about 18 degrees) */
  jaw = 0;
  /** 0 inside the bill … 1 as far out past the tip as it goes */
  tongueOut = 0;
  /** tip curled down (+) or up (−), radians */
  tongueCurl = 0;
  /** where a carried item sits along the bill */
  carryAt = 1;

  tailPitch = 0; // + = lifted
  tailYaw = 0;
  tailRoll = 0;
  tailFan = 0; // 0 folded … 1 fanned

  wing: Record<Side, WingPose> = {
    L: { ...REST_WING },
    R: { ...REST_WING },
  };

  /** Back to rest, every frame. (reachTarget and reachDir keep theirs: they only count while reachWeight is up.) */
  reset() {
    this.headYaw = 0;
    this.headPitch = 0;
    this.headRoll = 0;
    this.headStabil = 0.85;
    this.reachWeight = 0;
    this.reachPin = 0;
    this.reachRoll = 0;
    this.bodyYaw = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.chestPitch = 0;
    this.breath = 0;
    this.fluff = 0;
    this.lift.fill(0);
    this.gorget = 0;
    this.crest = 0;
    this.lidUpper = 0;
    this.lidLower = 0;
    this.nict = 0;
    this.feetSlope = 0;
    this.feetScale = 1;
    this.grip = 1;
    this.jaw = 0;
    this.tongueOut = 0;
    this.tongueCurl = 0;
    this.carryAt = 1;
    this.tailPitch = 0;
    this.tailYaw = 0;
    this.tailRoll = 0;
    this.tailFan = 0;
    this.headShift.set(0, 0, 0);
    this.bodyShift.set(0, 0, 0);
    for (const s of SIDES) Object.assign(this.wing[s], REST_WING);
  }

  /** Add a bump to the lift profile centred at body coordinate c (0 bill … 1 tail). */
  addLift(c: number, width: number, amount: number) {
    for (let i = 0; i < 8; i++) {
      const d = (i / 7 - c) / width;
      this.lift[i] = (this.lift[i] ?? 0) + amount * Math.exp(-d * d);
    }
  }
}

/** applyPose plus what the solve found out. */
export interface Solver {
  (p: Pose): void;
  /** bill tip after the last solve, root space */
  tip: Vector3;
  /** where a carried item sits after the last solve, root space */
  carry: Vector3;
  /** distance from head pivot to bill tip */
  billReach: number;
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const I = new Quaternion();

export function createSolver(rig: Rig, feather: FeatherParams): Solver {
  const { bones, rest, species } = rig;
  const qHips = new Quaternion();
  const qChestL = new Quaternion();
  const qChestW = new Quaternion();
  const qHead = new Quaternion();
  const qRel = new Quaternion();
  const qA = new Quaternion();
  const qB = new Quaternion();
  const qC = new Quaternion();
  const v = new Vector3();
  const v2 = new Vector3();
  const pFk = new Vector3();
  const pStill = new Vector3();
  const [n1, n2] = species.behaviour.neckShare;
  const hipsB = requireBone(rig, 'hips');
  const chestB = requireBone(rig, 'chest');
  const sternumB = requireBone(rig, 'sternum');
  const neck1B = requireBone(rig, 'neck1');
  const neck2B = requireBone(rig, 'neck2');
  const headB = requireBone(rig, 'head');
  const throatB = requireBone(rig, 'throat');
  const gularB = requireBone(rig, 'gular');
  const jawB = requireBone(rig, 'jaw');
  const tailB = requireBone(rig, 'tail');
  const hipsRest = requireRest(rig, 'hips');
  const spineRest = requireRest(rig, 'spine');
  const chestRest = requireRest(rig, 'chest');
  const sternumRest = requireRest(rig, 'sternum');
  const neck1Rest = requireRest(rig, 'neck1');
  const neck2Rest = requireRest(rig, 'neck2');
  const headRest = requireRest(rig, 'head');
  const restChestToHead = headRest.worldPos.distanceTo(chestRest.worldPos);
  const throatRestBone = requireRest(rig, 'throat');
  const jawRest = requireRest(rig, 'jaw');
  const tailRest = requireRest(rig, 'tail');
  const billRest = requireRest(rig, 'bill');

  // axes for swinging the folded wing, expressed in forearm space
  const wingAxes = {} as Record<Side, { out: Vector3; fan: Vector3 }>;
  for (const s of SIDES) {
    const hq = requireRest(rig, `hand.${s}`).quat;
    const out = X.clone();
    applyQuatInPlace(out, hq);
    const fan = Y.clone();
    applyQuatInPlace(fan, hq);
    wingAxes[s] = { out, fan };
  }
  // the resting wing is feathers on the body: held off the flank, the shader turns them as one
  // piece about the shoulder end of the strip (left wing's frame; the right is its mirror)
  {
    const sfc = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
    const on = (u: number, vv: number) => {
      const q = rig.loft.wingAt(u, vv, 1);
      return rig.loft.surface(q.s, q.ang, sfc);
    };
    const pivot = on(0.03, 0.3).p.clone();
    const span = on(0.95, 0).p.clone().sub(pivot).normalize();
    const n = on(0.4, 0).n.clone();
    n.addScaledVector(span, -n.dot(span)).normalize();
    feather.wingPivot[0] = pivot.x;
    feather.wingPivot[1] = pivot.y;
    feather.wingPivot[2] = pivot.z;
    feather.wingSpan[0] = span.x;
    feather.wingSpan[1] = span.y;
    feather.wingSpan[2] = span.z;
    const chord = new Vector3().crossVectors(n, span);
    feather.wingChord[0] = chord.x;
    feather.wingChord[1] = chord.y;
    feather.wingChord[2] = chord.z;
  }
  // the bill tip in head space, and how far the neck may unfold or tuck to carry it somewhere
  const tipLocal = new Vector3(0, -species.bill.droop, species.bill.length);
  applyQuatInPlace(tipLocal, billRest.worldQuat).add(billRest.worldPos).sub(headRest.worldPos);
  const tipLen = tipLocal.length();
  const tipElev = Math.atan2(tipLocal.y, tipLocal.z);
  const NECK_OUT = 0.34;
  const NECK_IN = 0.24;
  const NECK_PIN_MAX_SCALE = 1.14;
  const throatYawShare = clamp(n1, 0, 0.5);
  const gularSlerp = clamp(n2 / Math.max(1 - throatYawShare, 1e-4), 0.25, 0.75);
  const tip = new Vector3();
  const carry = new Vector3();
  // the tongue rests with its tip at 0.8 of the bill and can reach 0.45 of a bill past the end
  const TONGUE_TRAVEL = species.bill.length * 0.65;
  // the three tongue bones ride the bill's centre line: y = -droop (z/L)^2, straight beyond the tip
  const TONGUE = ['tongue.1', 'tongue.2', 'tongue.3'] as const;
  const TONGUE_AT = [0.06, 0.5, 0.7].map((k) => k * species.bill.length);
  const TONGUE_CURL = [0, 0.3, 0.7];
  /** point on that line at z (bill space) into `out`; returns the angle the line dips there */
  const tonguePath = (z: number, out: Vector3) => {
    const L = species.bill.length;
    const zc = Math.min(z, L);
    const slope = (-2 * species.bill.droop * zc) / (L * L);
    out.set(0, -species.bill.droop * (zc / L) * (zc / L) + slope * (z - zc), z);
    return -Math.atan(slope);
  };
  const tongueRest = TONGUE_AT.map(() => new Vector3());
  const tongueNow = TONGUE_AT.map(() => new Vector3());
  const tongueRestA = TONGUE_AT.map((z, i) => tonguePath(z, tongueRest[i] ?? new Vector3()));
  const hWant = new Vector3();
  const qAim = new Quaternion();
  const mLook = new Matrix4();
  const lx = new Vector3();
  const ly = new Vector3();
  // the throat sheet at rest
  const throatRest = (() => {
    const [t0, t1] = species.throat;
    const sfc = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
    const o = headRest.worldPos;
    const chin = rig.loft.point(t1, 0, new Vector3()).sub(o);
    const rim = rig.loft.point(t0, 0, new Vector3()).sub(o);
    const mid = rig.loft
      .surface((t0 + t1) / 2, 0, sfc)
      .p.clone()
      .sub(o);
    const out = sfc.n.clone();
    const down = rig.loft.surface(t0, 0, sfc).t.clone();
    return {
      chin,
      rim,
      mid,
      out,
      down,
      span: chin.distanceTo(rim),
      pivot: o.clone().sub(chestRest.worldPos),
    };
  })();
  const THROAT_POUT = 0.12;
  const chestW = new Vector3();
  const qYaw = new Quaternion();
  const qT = new Quaternion();
  const tA = new Vector3();
  const tB = new Vector3();
  const tN = new Vector3();
  const tS = new Vector3();
  const sternumDir = sternumRest.worldPos.clone().sub(chestRest.worldPos);
  sternumDir.x = 0;
  sternumDir.normalize();
  // each leg's bones, looked up once (not by name every frame)
  const legs = SIDES.map((s) => {
    const foot = bones[`foot.${s}`];
    const tarsus = bones[`tarsus.${s}`];
    const footRest = rest[`foot.${s}`];
    if (!foot || !tarsus || !footRest) throw new Error(`missing leg ${s}`);
    const toes: Bone[] = [];
    for (let i = 1; i <= 4; i++) {
      const toe = bones[`toe.${s}.${i}`];
      if (!toe) throw new Error(`missing toe ${s}.${i}`);
      toes.push(toe);
    }
    return { s, foot, footRest, toes, tarsus };
  });

  // the neck's share of the head's turn relative to the chest
  const solveNeck = () => {
    qRel.copy(qChestW).invert().multiply(qHead);
    qA.copy(I).slerp(qRel, n1);
    qB.copy(I).slerp(qRel, n2);
  };

  /** Root-space position of the head bone for a given hips transform and neck rotations. */
  const headPos = (
    hipsPos: Vector3,
    hipsQ: Quaternion,
    chestL: Quaternion,
    neckA: Quaternion,
    neckB: Quaternion,
    out: Vector3,
  ): Vector3 => {
    out.copy(headRest.pos);
    applyQuatInPlace(out, neckB).add(neck2Rest.pos);
    applyQuatInPlace(out, neckA).add(neck1Rest.pos);
    applyQuatInPlace(out, chestL).add(chestRest.pos);
    out.add(requireRest(rig, 'spine').pos);
    applyQuatInPlace(out, hipsQ).add(hipsPos);
    return out;
  };

  const solver: Solver = (p: Pose) => {
    // --- body -------------------------------------------------------------------
    qHips.fromEuler(p.bodyPitch, p.bodyYaw, p.bodyRoll, 'YXZ');
    hipsB.quaternion.copy(qHips);
    hipsB.position.copy(hipsRest.pos).add(p.bodyShift);
    qChestL.fromAxisAngle(X, p.chestPitch);
    chestB.quaternion.copy(qChestL);
    qChestW.copy(qHips).multiply(qChestL);

    // breath: sternum swings out and the flanks widen
    sternumB.position.copy(sternumRest.pos).addScaledVector(sternumDir, p.breath * 0.011);
    sternumB.scale.set(1 + p.breath * 0.028, 1, 1 + p.breath * 0.012);

    // --- neck and head: world-stabilised gaze, optionally reaching with the bill ----------
    qHead.fromEuler(-p.headPitch, p.headYaw, p.headRoll, 'YXZ');
    solveNeck();
    // where the head sits with the body's motion taken out (held still in space) and the
    // layers' own shifts added
    headPos(hipsB.position, qHips, qChestL, qA, qB, pFk);
    headPos(hipsRest.pos, I, I, qA, qB, pStill);
    v.copy(pStill)
      .sub(pFk)
      .scale(clamp(p.headStabil, 0, 1))
      .add(p.headShift);
    const w = clamp(p.reachWeight, 0, 1);
    if (w > 0) {
      // IK for the bill tip. The head pivot must end up exactly one bill-length from the
      // target, on the line from where it is now: slide it along that line, within what the
      // neck can give, then turn the head so the tip lies on the target.
      hWant.copy(pFk).add(v);
      v2.copy(p.reachTarget).sub(hWant);
      const dist = v2.length() || 1e-6;
      const slide = clamp(dist - tipLen, -NECK_IN, NECK_OUT);
      hWant.addScaledVector(v2, slide / dist);
      const pin = clamp(p.reachPin, 0, 1);
      if (pin > 0) {
        hWant.lerp(v2.copy(p.reachDir).scale(-tipLen).add(p.reachTarget), pin);
        chestW.copy(chestRest.pos).add(spineRest.pos);
        applyQuatInPlace(chestW, qHips).add(hipsB.position);
        v2.copy(hWant).sub(chestW);
        const maxNeck = restChestToHead * NECK_PIN_MAX_SCALE;
        const curNeck = v2.length();
        if (curNeck > maxNeck) {
          hWant.copy(chestW).addScaledVector(v2, maxNeck / curNeck);
        }
      }
      v2.copy(p.reachTarget).sub(hWant).normalize();
      const yaw = clamp(Math.atan2(v2.x, v2.z), -2.2, 2.2);
      const pitch = clamp(Math.asin(clamp(v2.y, -1, 1)) - tipElev, -1.1, 1.25);
      qAim.fromEuler(-pitch, yaw, p.headRoll * (1 - w), 'YXZ');
      if (pin > 0) {
        // along a given line the head may be turned right round and tipped steeply: no yaw or
        // pitch limits, crown kept as near up as the line allows, then rolled about the bill
        lx.crossVectors(Y, v2).normalize();
        ly.crossVectors(v2, lx);
        qB.fromRotationMatrix(mat4MakeBasis(lx, ly, v2, mLook));
        qB.multiply(qA.fromAxisAngle(Z, p.reachRoll)).multiply(qA.fromAxisAngle(X, tipElev));
        qAim.slerp(qB, pin);
      }
      qHead.slerp(qAim, w);
      solveNeck();
      headPos(hipsB.position, qHips, qChestL, qA, qB, pFk);
      v.lerp(hWant.sub(pFk), w);
    }
    neck1B.quaternion.copy(qA);
    neck2B.quaternion.copy(qB);
    // whatever the neck did not do, the head does: world orientation is exact
    qC.copy(qA).multiply(qB).invert().multiply(qRel);
    headB.quaternion.copy(qC);
    // the head's translation is shared down the neck
    tip.copy(pFk).add(v);
    qC.copy(qChestW).invert();
    v2.copy(v).scale(0.38);
    applyQuatInPlace(v2, qC);
    neck1B.position.copy(neck1Rest.pos).add(v2);
    qC.copy(qChestW).multiply(qA).invert();
    v2.copy(v).scale(0.3);
    applyQuatInPlace(v2, qC);
    neck2B.position.copy(neck2Rest.pos).add(v2);
    qC.copy(qChestW).multiply(qA).multiply(qB).invert();
    v2.copy(v).scale(0.32);
    applyQuatInPlace(v2, qC);
    headB.position.copy(headRest.pos).add(v2);

    // --- the throat sheet: foot, middle, chin (all in chest space) -----------------------
    qYaw.set(0, qRel.y, 0, qRel.w);
    if (qYaw.lengthSq() < 1e-6) qYaw.set(0, 0, 0, 1);
    else qYaw.normalize();
    qT.copy(I).slerp(qYaw, throatYawShare);
    throatB.quaternion.copy(qT);
    v.copy(headB.position);
    applyQuatInPlace(v, neck2B.quaternion).add(neck2B.position);
    applyQuatInPlace(v, neck1B.quaternion).add(neck1B.position);
    tA.copy(throatRest.chin);
    applyQuatInPlace(tA, qRel).add(v);
    tB.copy(throatRest.rim);
    applyQuatInPlace(tB, qT).add(throatRest.pivot);
    tA.sub(tB);
    const short = throatRest.span * 0.5 - tA.length();
    const slide = 0.5 * (short + Math.sqrt(short * short + 1e-4));
    tS.copy(throatRest.down);
    applyQuatInPlace(tS, qT).scale(slide);
    throatB.position.copy(throatRestBone.pos).add(tS);
    qC.copy(qT).slerp(qRel, gularSlerp);
    gularB.quaternion.copy(qC);
    v2.copy(throatRest.mid);
    applyQuatInPlace(v2, qC);
    // (pressed short it pouts a little, pulled long it flattens)
    const pout = clamp(THROAT_POUT * (throatRest.span - tA.length()), -0.006, 0.03);
    tN.copy(throatRest.out);
    applyQuatInPlace(tN, qC);
    gularB.position
      .copy(v)
      .add(throatRest.pivot)
      .add(tS)
      .scale(0.5)
      .add(v2)
      .addScaledVector(tN, pout);
    // bill tip, root space, for whoever wants to know (picking, carrying)
    v2.copy(tipLocal);
    applyQuatInPlace(v2, qHead);
    tip.add(v2);

    jawB.quaternion.copy(jawRest.quat).multiply(qA.fromAxisAngle(X, clamp(p.jaw, 0, 1.1) * 0.31));
    // tongue: slides out along the bill's own curve and carries on straight past the tip
    const out = clamp(p.tongueOut, 0, 1) * TONGUE_TRAVEL;
    let prevA = 0;
    for (let i = 0; i < 3; i++) {
      const at = TONGUE_AT[i] ?? 0;
      const curl = TONGUE_CURL[i] ?? 0;
      const name = TONGUE[i];
      if (!name) continue;
      const now = tongueNow[i] ?? new Vector3();
      const restP = tongueRest[i] ?? new Vector3();
      const restA = tongueRestA[i] ?? 0;
      const a = tonguePath(at + out, now) - restA;
      const b = requireBone(rig, name);
      const ownRest = requireRest(rig, name);
      b.quaternion.fromAxisAngle(X, a - prevA + p.tongueCurl * curl);
      if (i === 0) {
        b.position.copy(ownRest.pos).add(now).sub(restP);
      } else {
        const prevNow = tongueNow[i - 1] ?? new Vector3();
        const prevRest = tongueRest[i - 1] ?? new Vector3();
        b.position.copy(now).sub(prevNow).sub(restP).add(prevRest).add(ownRest.pos);
        applyQuatInPlace(b.position, qA.fromAxisAngle(X, -prevA));
      }
      prevA = a;
    }
    // where a carried item sits
    const k = Math.max(p.carryAt, 0);
    carry.set(
      0,
      -species.bill.droop * Math.min(k, 1) * Math.min(k, 1) - (k < 1 ? 0.003 * (1 - k) : 0),
      k * species.bill.length,
    );
    applyQuatInPlace(carry, billRest.worldQuat).add(billRest.worldPos).sub(headRest.worldPos);
    applyQuatInPlace(carry, qHead).add(tip);
    v2.copy(tipLocal);
    applyQuatInPlace(v2, qHead);
    carry.sub(v2);

    // --- eyes -------------------------------------------------------------------
    for (const s of SIDES) {
      const eye = rig.eyes[s];
      const up = lerp(LID.upperOpen, 0, smoothstep(0, 1, p.lidUpper));
      const lo = lerp(LID.lowerOpen, 0, smoothstep(0, 1, p.lidLower));
      // sweeping from +Z toward +Y is a negative turn about X
      eye.lidUpper.quaternion
        .copy(requireRest(rig, eye.lidUpper.name).quat)
        .multiply(qA.fromAxisAngle(X, -up));
      eye.lidLower.quaternion
        .copy(requireRest(rig, eye.lidLower.name).quat)
        .multiply(qA.fromAxisAngle(X, -lo));
      // the membrane parks toward the bill: -X on the left eye, +X on the right
      const na = -sideSign(s) * LID.nictOpen * (1 - clamp(p.nict, 0, 1));
      eye.nict.quaternion
        .copy(requireRest(rig, eye.nict.name).quat)
        .multiply(qA.fromAxisAngle(Y, na));
      // parked lids tuck under the skin
      const ns = p.nict > 0.002 ? 1 : 0.001;
      eye.nict.scale.set(ns, ns, ns);
      const us = lerp(0.93, 1, smoothstep(0, 0.5, p.lidUpper));
      const ls = lerp(0.93, 1, smoothstep(0, 0.5, p.lidLower));
      eye.lidUpper.scale.set(us, us, us);
      eye.lidLower.scale.set(ls, ls, ls);
    }

    // --- tail -------------------------------------------------------------------
    qA.fromEuler(-p.tailPitch, p.tailYaw, p.tailRoll, 'YXZ');
    tailB.quaternion.copy(tailRest.quat).multiply(qA);
    const fan = lerp(species.tail.restFan, species.tail.maxFan, clamp(p.tailFan, -0.5, 1)) * DEG;
    for (const r of rig.rectrices) {
      r.bone.quaternion.fromAxisAngle(Y, r.k * fan);
    }

    // --- wings ------------------------------------------------------------------
    for (const s of SIDES) {
      const w = rig.wings[s];
      const wp = p.wing[s];
      const k = smoothstep(0, 1, wp.spread);
      for (let i = 0; i < w.bones.length; i++) {
        const bone = w.bones[i];
        const folded = w.folded[i];
        const spread = w.spread[i];
        if (!bone || !folded || !spread) continue;
        bone.quaternion.copy(folded).slerp(spread, k);
      }
      const first = w.bones[0];
      if (first && k > 0 && (wp.sweep !== 0 || wp.raise !== 0)) {
        // the stroke: the whole spread wing swung about the shoulder, in the chest's frame
        qA.fromAxisAngle(Y, -sideSign(s) * wp.sweep * k);
        qB.fromAxisAngle(Z, sideSign(s) * wp.raise * k);
        first.quaternion.premultiply(qB).premultiply(qA);
      }
      const fold = 1 - k;
      if (fold > 0) {
        const ax = wingAxes[s];
        const fore = w.bones[1];
        if (fore) {
          // (the free tips follow a flick only a little: most of it is the resting wing's feathers lifting)
          fore.quaternion.multiply(qA.fromAxisAngle(ax.out, -wp.lift * 0.3 * fold));
          fore.quaternion.multiply(qA.fromAxisAngle(ax.fan, -sideSign(s) * wp.droop * fold));
        }
      }
    }

    // --- legs: feet stay planted, the tarsus reaches for the hip ---------
    qA.fromAxisAngle(Z, p.feetSlope);
    const open = (1 - clamp(p.grip, 0, 1)) * 0.6;
    for (const { s, foot, footRest, toes, tarsus: b } of legs) {
      // each foot sits on the twig where it is: along its slope, sized to its thickness
      foot.position.copy(footRest.pos);
      applyQuatInPlace(foot.position, qA);
      foot.quaternion.copy(qA);
      foot.scale.set(p.feetScale, p.feetScale, p.feetScale);
      for (let i = 0; i < 4; i++) {
        const toe = toes[i];
        if (toe) toe.quaternion.fromAxisAngle(X, i === 3 ? open : -open);
      }
      // ankle in root space, then the tarsus reaches for the hip (in the foot's frame)
      v2.copy(rig.ankle[s]).sub(footRest.worldPos).scale(p.feetScale);
      applyQuatInPlace(v2, qA).add(foot.position);
      v.copy(rig.hipSocket[s]);
      applyQuatInPlace(v, qHips).add(hipsB.position).sub(v2);
      const len = v.length();
      qB.copy(qA).invert();
      applyQuatInPlace(v, qB);
      basisQuat(v, X, b.quaternion);
      b.scale.set(1, 1, len / rig.tarsusLength / p.feetScale);
    }

    // --- feathers -----------------------------------------------------------------
    feather.fluff = p.fluff;
    feather.lift.set(p.lift);
    // the crest channel also stands the plain head feathers up (they sit at the bill end of the profile)
    feather.lift[0] = (feather.lift[0] ?? 0) + p.crest * 0.9;
    feather.lift[1] = (feather.lift[1] ?? 0) + p.crest * 0.7;
    feather.gorget = p.gorget;
    feather.crest = p.crest;
    feather.wingSpread[0] = p.wing.L.spread;
    feather.wingSpread[1] = p.wing.R.spread;
    feather.wingOut[0] = p.wing.L.out;
    feather.wingOut[1] = p.wing.L.twist;
    feather.wingOut[2] = p.wing.R.out;
    feather.wingOut[3] = p.wing.R.twist;
    feather.wingLift[0] = p.wing.L.lift;
    feather.wingLift[1] = p.wing.R.lift;
  };
  solver.tip = tip;
  solver.carry = carry;
  solver.billReach = tipLen;
  return solver;
}

type Bone = Rig['bones'][string];
