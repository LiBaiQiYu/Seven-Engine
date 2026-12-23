import { Vector3 } from '@ure/math';
import type { Rig, Side } from './rig';
import { sideSign } from './rig';
import type { SurfacePoint } from './loft';
import { applyAxisAngleInPlace, basisFromQuat, colorHex } from '../mathx';
import {
  type Builder,
  CH_FLIGHT,
  skinIdx,
  specFromLook,
  WING_REAL_L,
  WING_REAL_R,
  WING_REST_L,
  WING_REST_R,
} from './plumage-builder';
import { clamp, DEG, lerp, smoothstep, type Rng } from './util';

const at1 = (a: readonly [number, number], i: 0 | 1): number => a[i];
const at3 = (a: readonly [number, number, number], i: 0 | 1 | 2): number => a[i];

/** Remiges and wing coverts, built in the folded rest pose. */
export function addWing(b: Builder, rig: Rig, side: Side, rng: Rng) {
  const W = rig.species.wing;
  const wr = rig.wings[side];
  const sg = sideSign(side);
  const base = colorHex(W.color);
  const sheen = colorHex(W.sheen);
  const X = new Vector3();
  const Y = new Vector3();
  const Z = new Vector3();
  const blade = (boneName: string, length: number, width: number, asym: number) => {
    const r = rig.rest[boneName];
    if (!r) throw new Error(`missing rest ${boneName}`);
    basisFromQuat(r.worldQuat, X, Y, Z);
    // no two blades lie quite alike
    applyAxisAngleInPlace(Z, Y, (rng() - 0.5) * 0.02);
    applyAxisAngleInPlace(Y, Z, (rng() - 0.5) * 0.12);
    const i = rig.index(boneName);
    const j = 0.7 + rng() * 0.6;
    b.add({
      root: r.worldPos,
      dir: Z,
      normal: Y,
      skinNormal: null,
      iriNormal: Y,
      width,
      length,
      cols: 3,
      rows: 9,
      round: 0.75,
      cup: 0.12,
      curl: 0.012,
      // bone +X is the trailing edge on the left wing and the leading edge on the right
      asym: asym * sg,
      base: base.clone().scaleRGB(j),
      tip: base.clone().scaleRGB(j * 0.8),
      iri: sheen.clone(),
      iri2: sheen.clone(),
      iriStrength: 0.22,
      iriPower: 2.5,
      loose: 0,
      widen: 0.3,
      bones: [i, 0, 0, 0],
      weights: [1, 0, 0, 0],
      rand: rng(),
      // coord doubles as a wing id for the shader: REAL_L/REAL_R blades stay folded away
      // inside the body until the wing spreads
      coord: sg > 0 ? WING_REAL_L : WING_REAL_R,
      gain: 0,
      // for blades the cover slot says which edge is the leading one
      cover: sg > 0 ? 0.2 : 0.8,
      channel: CH_FLIGHT,
    });
  };
  wr.primaries.forEach((bone, i) => {
    const f = i / (wr.primaries.length - 1);
    blade(
      bone.name,
      lerp(W.primaryLen[0], W.primaryLen[1], Math.pow(f, 0.75)),
      W.primaryWidth * lerp(1.15, 0.8, f),
      lerp(0.2, 0.5, f),
    );
  });
  wr.secondaries.forEach((bone, j) => {
    const f = j / (wr.secondaries.length - 1);
    blade(bone.name, lerp(W.secondaryLen[0], W.secondaryLen[1], f), W.secondaryWidth, 0.15);
  });

  // coverts on the arm bones, for the spread wing only: rows shingled over the remex bases
  const look = rig.species.looks.covert;
  if (!look) return;
  const hand = rig.rest[`hand.${side}`];
  const fore = rig.rest[`forearm.${side}`];
  if (!hand || !fore) throw new Error(`missing arm rest ${side}`);
  basisFromQuat(hand.worldQuat, X, Y, Z);
  const trail = X.clone().scale(sg); // world-space trailing direction, either side
  const N = Y.clone();
  const hd = Z.clone();
  const tipOfHand = hand.worldPos.clone().addScaledVector(hd, W.hand);
  const rowsDef = [
    { off: -0.02, len: 0.075, w: 0.034, lift: 0.006, n: 15 },
    { off: 0.0, len: 0.1, w: 0.04, lift: 0.008, n: 14 },
    { off: 0.024, len: 0.13, w: 0.046, lift: 0.01, n: 14 },
    { off: 0.05, len: 0.17, w: 0.05, lift: 0.012, n: 13 },
  ];
  const p = new Vector3();
  const dir = new Vector3();
  const nrm = new Vector3();
  for (const rw of rowsDef) {
    for (let k = 0; k < rw.n; k++) {
      // a runs elbow(−0.5) → wrist(0) → along the hand(1)
      const a = lerp(-0.55, 0.9, (k + rng() * 0.7) / rw.n);
      if (a < 0) p.copy(hand.worldPos).lerp(fore.worldPos, -a / 0.5);
      else p.copy(hand.worldPos).lerp(tipOfHand, a);
      p.addScaledVector(trail, rw.off + (rng() - 0.5) * 0.016).addScaledVector(N, rw.lift);
      const tilt = 0.06 + rng() * 0.08;
      dir.copy(hd);
      applyAxisAngleInPlace(dir, N, sg * (0.1 + rng() * 0.3 + (a < 0 ? 0.25 : 0)));
      nrm.copy(N).scale(Math.cos(tilt)).addScaledVector(dir, -Math.sin(tilt));
      dir.scale(Math.cos(tilt)).addScaledVector(N, Math.sin(tilt));
      const bi = rig.index(a < 0 ? `forearm.${side}` : `hand.${side}`);
      const size = 0.8 + rng() * 0.4;
      b.add({
        ...specFromLook(look, rng, 0.8 + 0.3 * rng()),
        root: p,
        dir,
        normal: nrm,
        skinNormal: N,
        iriNormal: nrm,
        width: rw.w * size,
        length: rw.len * size,
        cols: 3,
        rows: 4,
        curl: 0.04 + rng() * 0.1,
        asym: 0,
        bones: [bi, 0, 0, 0],
        weights: [1, 0, 0, 0],
        rand: rng(),
        coord: sg > 0 ? WING_REAL_L : WING_REAL_R,
        gain: 0,
        cover: 0.55,
      });
    }
  }
}

/**
 * The wing you see at rest. It is not on the wing bones at all: it is a set of tracts
 * planted on the wing strip of the body and skinned to the spine like every contour
 * feather. From the shoulder down: rows of coverts (lesser, median, greater), then the
 * remiges as long blades lying flat, inner over outer, the two wingtips crossing over the
 * tail. The shader lifts these feathers a little for a wing flick and folds them away as
 * the real wing spreads.
 */
export function addRestWing(b: Builder, rig: Rig, side: Side, rng: Rng) {
  const { loft, species } = rig;
  const W = species.wing;
  const sg = sideSign(side);
  const id = sg > 0 ? WING_REST_L : WING_REST_R;
  const sfc: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const sfc2: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const at = (u: number, v: number, out: SurfacePoint) => {
    const q = loft.wingAt(u, v, sg);
    loft.surface(clamp(q.s, 0.02, loft.sMax), q.ang, out);
    return q;
  };
  // length of the strip, to turn feather lengths into steps of u
  at(0, 0, sfc);
  at(1, 0, sfc2);
  const span = sfc.p.distanceTo(sfc2.p);
  const root = new Vector3();
  const dir = new Vector3();
  const nrm = new Vector3();
  const base = colorHex(W.color);
  const sheen = colorHex(W.sheen);
  const covert = species.looks.wingCovert;
  if (!covert) return;

  /** Plant one feather at (u, v) lying along the strip; v drifts by dv over its length. */
  const lay = (u: number, v: number, len: number, dv: number, lift: number, tiltDeg: number) => {
    const q = at(u, v, sfc);
    at(u + len / span, v + dv, sfc2);
    root.copy(sfc.p).addScaledVector(sfc.n, lift);
    dir
      .copy(sfc2.p)
      .addScaledVector(sfc2.n, lift + len * Math.sin(tiltDeg * DEG))
      .sub(root)
      .normalize();
    nrm
      .copy(sfc.n)
      .add(sfc2.n)
      .addScaledVector(dir, -sfc.n.dot(dir) - sfc2.n.dot(dir))
      .normalize();
    const sk = loft.skin(clamp(q.s, 0.02, loft.sMax), q.ang);
    return { bones: skinIdx(rig, sk.bones), weights: sk.weights };
  };

  // --- coverts: lesser at the shoulder, growing toward the greater coverts
  const rows = 7;
  for (let r = 0; r < rows; r++) {
    const f = r / (rows - 1);
    const u = lerp(0.03, 0.3, f * f * 0.4 + f * 0.6);
    const w = lerp(0.024, 0.05, f);
    const len = w * lerp(2.2, 3.4, f);
    const half = lerp(at3(W.rest.width, 0), at3(W.rest.width, 1), smoothstep(0, 0.35, u));
    const n = Math.max(3, Math.round((2 * half) / (w * 0.62)));
    for (let k = 0; k < n; k++) {
      const v = clamp(-0.98 + (2 * (k + (r % 2 ? 0.5 : 0) + (rng() - 0.5) * 0.3)) / n, -1.02, 1.02);
      const size = 0.85 + rng() * 0.3;
      const skin = lay(
        u + (rng() - 0.5) * 0.012,
        v,
        len * size,
        -v * 0.12 + (rng() - 0.5) * 0.1,
        0.004 + f * 0.004,
        7 + rng() * 5,
      );
      b.add({
        ...specFromLook(covert, rng, 0.8 + 0.4 * rng()),
        root,
        dir,
        normal: nrm,
        skinNormal: sfc.n,
        iriNormal: nrm,
        width: w * size,
        length: len * size,
        cols: 3,
        rows: 4,
        curl: 0.05 + rng() * 0.08,
        asym: 0,
        ...skin,
        rand: rng(),
        coord: id,
        gain: 0,
        cover: clamp(1 - covert.rowStep, 0.1, 0.9),
      });
    }
  }

  // --- a few plain dark feathers along the lower strip, under the blades, so no skin shows
  // beside them near the rump
  for (let u = 0.42; u < 0.98; u += 0.04) {
    for (const v0 of [-0.82, -0.3, 0.3, 0.82]) {
      const size = 0.85 + rng() * 0.3;
      const skin = lay(
        u + (rng() - 0.5) * 0.02,
        v0 + (rng() - 0.5) * 0.2,
        0.085 * size,
        -v0 * 0.1,
        0.002,
        4,
      );
      b.add({
        ...specFromLook(covert, rng, 0.7 + 0.3 * rng()),
        root,
        dir,
        normal: nrm,
        skinNormal: sfc.n,
        iriNormal: nrm,
        width: 0.05 * size,
        length: 0.085 * size,
        cols: 3,
        rows: 4,
        curl: 0.04,
        asym: 0,
        ...skin,
        rand: rng(),
        coord: id,
        gain: 0,
        cover: 0.5,
      });
    }
  }

  // --- remiges: real full-length blades. Each is rooted on the strip under the coverts and
  // runs straight (a feather does not bend round the body) down and back.
  const grid: { p: Vector3; n: Vector3 }[] = [];
  for (let i = 0; i <= 26; i++) {
    for (let j = 0; j <= 14; j++) {
      at(i / 20, lerp(-2.2, 2.2, j / 14), sfc);
      grid.push({ p: sfc.p.clone(), n: sfc.n.clone() });
    }
  }
  const P = new Vector3();
  const clearTmp = new Vector3();
  const clearance = (pt: Vector3) => {
    let best = grid[0];
    let bd = Infinity;
    for (const g of grid) {
      const d = g.p.distanceToSq(pt);
      if (d < bd) {
        bd = d;
        best = g;
      }
    }
    if (!best) return 0;
    return clearTmp.copy(pt).sub(best.p).dot(best.n);
  };
  const T = species.tail;
  const ta = T.droop * DEG;
  const tailDir = new Vector3(0, -Math.sin(ta), -Math.cos(ta));
  const tailUp = new Vector3(0, Math.cos(ta), -Math.sin(ta));
  const meet = loft
    .center(species.spine.tail, new Vector3())
    .addScaledVector(tailDir, at1(T.length, 1) * at1(W.rest.cross, 0))
    .addScaledVector(tailUp, 0.035);
  // (the two wingtips cross over the tail: the left one lies on top)
  meet.x = at1(W.rest.cross, 1) * sg;
  if (sg > 0) meet.addScaledVector(tailUp, 0.014);
  const tip = new Vector3();
  const out = new Vector3();
  const blades: {
    u: number;
    v: number;
    w: number;
    reach: number;
    to: Vector3 | null;
    len: number;
    dv: number;
    asym: number;
  }[] = [];
  for (let j = 0; j < W.secondaries; j++) {
    const f = j / (W.secondaries - 1);
    blades.push({
      u: lerp(0.2, 0.3, f),
      v: lerp(0.82, 0.3, f),
      w: 0.066,
      reach: 1,
      to: null,
      len: lerp(0.19, 0.27, f),
      dv: -0.3,
      asym: 0.15,
    });
  }
  for (let i = 0; i < W.primaries; i++) {
    const f = i / (W.primaries - 1);
    // the outer primaries are the long ones; they also sit a little further down the strip
    blades.push({
      u: lerp(0.3, 0.42, f),
      v: lerp(0.25, -0.8, f),
      w: lerp(0.068, 0.05, f),
      reach: lerp(0.52, 1, Math.pow(f, 0.8)),
      to: meet
        .clone()
        .addScaledVector(tailUp, (1 - f) * 0.05)
        .addScaledVector(tailDir, -(1 - f) * 0.02),
      len: 0,
      dv: 0,
      asym: lerp(0.2, 0.45, f),
    });
  }
  blades.forEach((bl, k) => {
    const q = at(bl.u, bl.v, sfc);
    const lift = 0.016 - k * 0.0007;
    root.copy(sfc.p).addScaledVector(sfc.n, lift);
    out.copy(sfc.n);
    let len = bl.len;
    if (bl.to) {
      tip.copy(bl.to);
      len = tip.distanceTo(root) * bl.reach;
    } else {
      at(bl.u + len / span, bl.v + bl.dv, sfc2);
      tip.copy(sfc2.p).addScaledVector(sfc2.n, lift);
      out.add(sfc2.n).normalize();
    }
    const curl = 0.035;
    for (let it = 0; it < 60; it++) {
      dir.copy(tip).sub(root).normalize();
      nrm.copy(out).addScaledVector(dir, -out.dot(dir)).normalize();
      let ok = true;
      for (const t of [0.25, 0.45, 0.65, 0.85, 1]) {
        P.copy(root)
          .addScaledVector(dir, t * len)
          .addScaledVector(nrm, -curl * len * t * t);
        if (clearance(P) < 0.005 + 0.012 * t - k * 0.0003) {
          ok = false;
          break;
        }
      }
      if (ok) break;
      tip.addScaledVector(out, 0.005);
    }
    const sk = loft.skin(clamp(q.s, 0.02, loft.sMax), q.ang);
    const j = 0.75 + rng() * 0.5;
    b.add({
      root,
      dir,
      normal: nrm,
      skinNormal: null,
      iriNormal: nrm,
      width: bl.w,
      length: len,
      cols: 3,
      rows: 9,
      round: 0.75,
      cup: 0.1,
      curl,
      asym: bl.asym * sg,
      base: base.clone().scaleRGB(j),
      tip: base.clone().scaleRGB(j * 0.8),
      iri: sheen.clone(),
      iri2: sheen.clone(),
      iriStrength: 0.22,
      iriPower: 2.5,
      loose: 0,
      widen: 0.2,
      bones: skinIdx(rig, sk.bones),
      weights: sk.weights,
      rand: rng(),
      coord: id,
      gain: 0,
      cover: sg > 0 ? 0.2 : 0.8,
      channel: CH_FLIGHT,
    });
  });
}

export function addTail(b: Builder, rig: Rig, rng: Rng) {
  const T = rig.species.tail;
  const base = colorHex(T.color);
  const sheen = colorHex(0x46546c);
  const X = new Vector3();
  const Y = new Vector3();
  const Z = new Vector3();
  for (const r of rig.rectrices) {
    const rest = rig.rest[r.bone.name];
    if (!rest) continue;
    basisFromQuat(rest.worldQuat, X, Y, Z);
    const f = (Math.abs(r.k) - 0.5) / Math.max(T.rectrices - 1, 1);
    const j = 0.85 + rng() * 0.3;
    b.add({
      root: rest.worldPos,
      dir: Z,
      normal: Y,
      skinNormal: null,
      iriNormal: Y,
      width: T.width,
      length: lerp(at1(T.length, 0), at1(T.length, 1), Math.pow(f, 1.4)),
      cols: 5,
      rows: 14,
      round: 1,
      cup: 0.06,
      curl: 0.01,
      asym: 0.12 * Math.sign(r.k),
      base: base.clone().scaleRGB(j),
      tip: base.clone().scaleRGB(j * 0.8),
      // the central pair, uppermost on the closed tail, carries a little of the back's green
      iri: f < 0.1 ? colorHex(0x1f6a58) : sheen.clone(),
      iri2: sheen.clone(),
      iriStrength: f < 0.1 ? 0.13 : 0.2,
      iriPower: 3,
      loose: 0,
      widen: 0.45,
      bones: [rig.index(r.bone.name), 0, 0, 0],
      weights: [1, 0, 0, 0],
      rand: rng(),
      coord: 1,
      gain: 0,
      cover: r.k > 0 ? 0.8 : 0.2,
      channel: CH_FLIGHT,
    });
  }
}
