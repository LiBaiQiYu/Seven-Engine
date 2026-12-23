import { Vector3 } from '@ure/math';
import type { Rig } from './rig';
import type { SurfacePoint } from './loft';
import { applyAxisAngleInPlace, colorHex } from '../mathx';
import {
  type Builder,
  iriNormal,
  lookAt,
  skinIdx,
  specFromLook,
  toneAt,
  wingShadow,
  type FeatherSpec,
} from './plumage-builder';
import { clamp, DEG, lerp, noise1, type Rng, smoothstep } from './util';

const sheetS = new Vector3();
const sheetA = new Vector3();
const sheetD = new Vector3();
/**
 * On the throat sheet (Loft.skin) a feather is bound vertex by vertex, each where it lies on
 * the skin, not as a whole at its root: when the head comes down the sheet shortens and
 * everything on it shortens with it, rows closing up over each other in the order they lie
 * in. No scale turns into the ones below it, lifts off them or sinks under the next tract.
 * Returns nothing off the sheet.
 */
export function sheetSkin(rig: Rig, s: number, a: number, root: Vector3): FeatherSpec['skinAt'] {
  const { loft } = rig;
  if (s < loft.species.throat[0] - 1.1 || Math.cos(a) < -0.5) return undefined;
  const s1 = Math.min(s + 0.02, loft.sMax);
  loft
    .point(s1, a, sheetS)
    .sub(loft.point(s - 0.02, a, sheetD))
    .scale(1 / (s1 - s + 0.02));
  loft
    .point(s, a + 0.02, sheetA)
    .sub(loft.point(s, a - 0.02, sheetD))
    .scale(1 / 0.04);
  const dS = sheetS.clone().scale(1 / (sheetS.lengthSq() || 1));
  const dA = sheetA.clone().scale(1 / (sheetA.lengthSq() || 1));
  const from = root.clone();
  const up = sheetS.clone().normalize();
  const l0 = loft.frontLength(s);
  return (p: Vector3) => {
    sheetD.copy(p).sub(from);
    // how far along the body the vertex is from the root: by the skin here or, where the
    // sections crowd together (under the chin), by plain distance down the throat
    const here = sheetD.dot(dS);
    const plain = loft.frontAt(l0 + sheetD.dot(up)) - s;
    const denom = Math.abs(plain) < Math.abs(here) ? plain : here;
    const sk = loft.skin(clamp(s + denom, 0, loft.sMax), a + sheetD.dot(dA));
    return { bones: skinIdx(rig, sk.bones), weights: sk.weights };
  };
}

/**
 * Contour feathers and scales over the whole loft.
 *
 * Rows are not loft rings. Walking from the bill to the tail in fine steps, every
 * direction around the body keeps its own odometer and starts a new row each time
 * it has travelled one row pitch of whatever tract it is in. Row r is then the
 * closed curve through every direction's r-th mark: a line of equal "feathers
 * from the bill". Rows stay evenly spaced on both the inside and the outside of
 * the neck's bend, and big body feathers come round less often than small face
 * feathers. Each row is then walked sideways from the belly line, both ways,
 * dropping a feather every feather-pitch, odd rows half a pitch off: bricks,
 * exact on the throat and breast where it shows, drifting gently toward the back.
 */
export function addContour(b: Builder, rig: Rig, rng: Rng) {
  const { loft, species } = rig;
  const sfc: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const sfc2: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  const skinN = new Vector3();
  const tmpA = new Vector3();
  const tmpB = new Vector3();
  const dir = new Vector3();
  const nrm = new Vector3();
  const iriN = new Vector3();
  const root = new Vector3();
  const eyeR = species.eye.radius;
  const TAU = Math.PI * 2;
  const phiOf = (ang: number) => {
    const a = ((ang % TAU) + TAU) % TAU;
    return a <= Math.PI ? a / Math.PI : (TAU - a) / Math.PI;
  };
  /** look and graded width at a point of the loft */
  const sizeAt = (s: number, phi: number, rnd = 0.5) => {
    const look = lookAt(species, s, phi, rnd);
    let width = look.width;
    if (!look.fine) {
      // plain contour feathers grade in size across tract borders; show scales keep theirs
      const la = lookAt(species, s - 0.45, phi);
      const lb = lookAt(species, s + 0.45, phi);
      width = (width * 2 + (la.fine ? width : la.width) + (lb.fine ? width : lb.width)) / 4;
    }
    return { look, width };
  };

  // --- pass 1: odometers. rowS[r][bin] = the s at which direction `bin` starts its r-th row
  const BINS = 240;
  const COARSE = 40;
  const acc = new Float32Array(BINS).fill(1); // everything is due a first row at the bill
  const count = new Uint16Array(BINS);
  const rowS: Float32Array[] = [];
  const cS = new Float32Array(COARSE + 1);
  const FINE = 0.001; // travel per step on the fastest side
  let s = loft.sMax - 0.015;
  while (s > 0.03) {
    let maxS = 0;
    for (let k = 0; k <= COARSE; k++) {
      const a = (k / COARSE) * TAU;
      const v =
        loft
          .point(Math.min(s + 0.01, loft.sMax), a, tmpA)
          .distanceTo(loft.point(s - 0.01, a, tmpB)) / 0.02;
      cS[k] = v;
      maxS = Math.max(maxS, v);
    }
    const ds = FINE / maxS;
    for (let i = 0; i < BINS; i++) {
      const f = (i / BINS) * COARSE;
      const k = Math.min(Math.floor(f), COARSE - 1);
      const { look, width } = sizeAt(s, phiOf((i / BINS) * TAU));
      const pitch = width * look.aspect * look.rowStep;
      acc[i] = (acc[i] ?? 0) + lerp(cS[k] ?? 0, cS[k + 1] ?? 0, f - k) * ds;
      if ((acc[i] ?? 0) >= pitch) {
        acc[i] = Math.min((acc[i] ?? 0) - pitch, pitch * 0.5);
        const r = count[i] ?? 0;
        count[i] = r + 1;
        (rowS[r] ??= new Float32Array(BINS).fill(NaN))[i] = s;
      }
    }
    s -= ds;
  }

  // --- pass 2: walk each row sideways from the belly line and plant feathers
  const P0 = new Vector3();
  const P1 = new Vector3();
  const plant = (sj: number, a: number) => {
    loft.surface(sj, a, sfc);
    for (const side of ['L', 'R'] as const) {
      const eye = rig.eyes[side];
      if (sfc.p.distanceTo(eye.center) < eyeR * 1.02) return;
    }
    // the folded wings are feathered separately (addRestWing); the coat stops at their edge
    const wuv = loft.wingUV(sj, a);
    // (but flank fluff drapes over its bend: soft feathers spill onto the leading edge near the wrist)
    const inWing = wuv.u > 0.04 && wuv.u < 0.97 && Math.abs(wuv.v) < 0.9;
    const drape =
      inWing &&
      wuv.v < -0.3 &&
      wuv.u < 0.5 &&
      0.5 + 0.5 * noise1(sj * 53 + a * 91, 77) <
        0.75 * smoothstep(-0.3, -0.75, wuv.v) * (1 - smoothstep(0.32, 0.5, wuv.u));
    if (inWing && !drape) return;
    // ragged tract borders: look the feather itself up with a little jitter
    const phi = phiOf(a);
    const sized = sizeAt(
      sj + (rng() - 0.5) * 0.06,
      clamp(phi + (rng() - 0.5) * 0.012, 0, 1),
      rng(),
    );
    const width = sized.width;
    // the haircut: on the top and back of the head the dark feathers do not lie on the skull,
    // they stand up and back, uneven, with the crown scales glinting underneath.
    const rise = Math.pow(1 - smoothstep(7.1, 9.0, sj), 1.4);
    const hair = smoothstep(0.56, 0.86, phi) * rise * smoothstep(6.25, 7.0, sj);
    const sleek = smoothstep(0.5, 0.8, phi) * smoothstep(8.5, 9.2, sj);
    // so half of what would be crown scales up there are dark standing feathers instead
    const look = drape
      ? (species.looks.flank ?? sized.look)
      : sized.look === species.looks.crown && sj < 8.5 && rng() < 0.5 * smoothstep(0.7, 0.9, phi)
        ? (species.looks.head ?? sized.look)
        : sized.look;
    const standing = look.fine ? 0 : hair;
    // and nothing up there is regular: rows broken by gaps, clumps that lean together
    const unruly =
      look.fine || look === species.looks.stripe
        ? 0
        : smoothstep(6.0, 6.7, sj) * smoothstep(0.35, 0.6, phi) * (0.35 + 0.65 * rise);
    const clump = noise1(sj * 11 + phi * 37, 51);
    if (unruly > 0 && clump > 0.45 && rng() < 0.4 * unruly) return;
    // the gorget is laid out on its own, in arcs around the chin (addGorget)
    const lookGorget = species.looks.gorget;
    if (lookGorget && look === lookGorget) return;
    // and nothing beside it leans in over its edge: the feathers right along its sides are left
    // out, the next ones lie flat, so no green shows inside the purple
    const G = species.looks.gorget;
    const beside =
      G && sj > 4.6 && sj < 8.2 && phi < 0.5
        ? lookAt(species, sj, Math.max(phi - 0.035, 0)) === G
          ? 2
          : lookAt(species, sj, Math.max(phi - 0.08, 0)) === G
            ? 1
            : 0
        : 0;
    if (beside === 2) return;
    // nor does anything under its lower rim stand up through it: the collar feathers the last
    // rows of scales lie on are pressed flat
    const under =
      beside === 0 &&
      G !== undefined &&
      sj > 4.2 &&
      sj < 5.6 &&
      phi < 0.4 &&
      lookAt(species, sj + 0.5, phi) === G;
    const sh = species.shading;
    const tone = toneAt(species, look, sj, phi);
    const { gold, glit } = tone;
    const shade = tone.shade * wingShadow(loft, sj, a);
    // tousle: every soft feather is a little off in length, lie and twist, and whole
    // patches lean together (slow noise), so there are clumps and partings
    const loose = look.loose ?? 0;
    const nA = noise1(sj * 4.3 + phi * 17, 21);
    const nB = noise1(sj * 3.1 - phi * 23, 22);
    const size = 1 + (rng() - 0.5) * lerp(0.26, 0.65, loose);
    const len =
      width *
      look.aspect *
      size *
      (1 + standing * (0.3 + 1.3 * rng() * rng()) + unruly * (rng() - 0.5) * 0.5);
    // a few strays per hundred stand off the coat at an odd angle
    const stray = rng() < 0.035 * loose + 0.14 * standing ? 1 : 0;
    let tilt =
      (look.tilt + (rng() - 0.5) * lerp(6, 17, loose) + nB * 7 * loose + stray * (8 + rng() * 10)) *
      DEG;
    const yaw =
      (rng() - 0.5) * lerp(0.17, 0.72, loose) +
      nA * 0.4 * loose +
      stray * (rng() - 0.5) * 0.9 +
      ((rng() - 0.5) * 0.9 + clump * 0.45) * unruly;
    const roll =
      ((rng() - 0.5) * 0.7 + nB * 0.3) * loose + ((rng() - 0.5) * 1.1 + clump * 0.5) * unruly;
    // right beside the folded wing the coat lies closer, so the wing is not sunk in a trench
    if (beside || under) tilt *= 0.35;
    if (drape) tilt += 9 * DEG;
    else if (wuv.u > 0 && wuv.u < 1 && Math.abs(wuv.v) < 1.7 && !stray) {
      const near = 1 - smoothstep(0.9, 1.7, Math.abs(wuv.v));
      tilt *= 1 - 0.6 * near;
    }
    const gain = look.lift + standing * 0.9;
    tilt = tilt * (1 - 0.55 * sleek) + standing * (14 + 30 * rng() * rng() + 9 * clump) * DEG;
    // lay the feather along the skin: aim it at the surface point under its tip, raised by the
    // tilt, so it rides over bulges and bridges hollows instead of cutting through them
    const local =
      loft
        .point(Math.min(sj + 0.01, loft.sMax), a, tmpA)
        .distanceTo(loft.point(Math.max(sj - 0.01, 0), a, tmpB)) / 0.02;
    root.copy(sfc.p);
    skinN.copy(sfc.n);
    loft.surface(Math.max(sj - (len * 0.85) / Math.max(local, 0.02), 0), a, sfc2);
    dir
      .copy(sfc2.p)
      .addScaledVector(sfc2.n, len * Math.sin(tilt))
      .sub(root);
    if (dir.lengthSq() < 1e-8) dir.copy(sfc.t);
    dir.normalize();
    nrm
      .copy(skinN)
      .add(sfc2.n)
      .addScaledVector(dir, -skinN.dot(dir) - sfc2.n.dot(dir))
      .normalize();
    applyAxisAngleInPlace(dir, nrm, yaw);
    applyAxisAngleInPlace(nrm, dir, roll);

    // platelet normal: skin-following, pulled toward the tract's aim, plus per-feather noise
    iriNormal(iriN, nrm, look, rng);

    const sk = loft.skin(sj, a);
    b.add({
      ...specFromLook(look, rng, shade, gold, sh.gold, glit),
      root,
      dir,
      normal: nrm,
      skinNormal: skinN,
      iriNormal: iriN,
      width: width * size,
      length: len,
      cols: look.fine ? 5 : 3,
      rows: 4,
      curl: lerp(0.1, 0.02 + rng() * 0.22, loose),
      asym: 0,
      bones: skinIdx(rig, sk.bones),
      weights: sk.weights,
      skinAt: sheetSkin(rig, sj, a, root),
      rand: rng(),
      coord: loft.bodyCoord(sj) * 0.8,
      gain,
      cover: clamp(1 - look.rowStep, 0.1, 0.9),
    });
  };

  for (let r = 0; r < rowS.length; r++) {
    const row = rowS[r];
    if (!row) continue;
    for (const sign of [1, -1]) {
      // q counts feather pitches along the row; a feather drops at every whole number
      let q = r & 1 ? 0.5 : sign > 0 ? 1 : 0;
      let broken = false;
      for (let i = 0; i < BINS / 2; i++) {
        const b0 = (((sign * i) % BINS) + BINS) % BINS;
        const b1 = (((sign * (i + 1)) % BINS) + BINS) % BINS;
        const s0 = row[b0] ?? NaN;
        const s1 = row[b1] ?? NaN;
        if (Number.isNaN(s0) || Number.isNaN(s1)) {
          broken = true;
          continue;
        }
        if (broken) {
          q = rng(); // a row fragment starts on its own phase
          broken = false;
        }
        const a0 = (sign * i * TAU) / BINS;
        const a1 = (sign * (i + 1) * TAU) / BINS;
        loft.point(s0, a0, P0);
        loft.point(s1, a1, P1);
        const { look, width } = sizeAt((s0 + s1) / 2, phiOf((a0 + a1) / 2));
        const span = P0.distanceTo(P1) / (width * (look.spacing ?? 0.6));
        // feathers falling inside this span
        while (q + span >= 1) {
          const f = (1 - q) / span;
          const jitterS = ((rng() - 0.5) * 0.25 * width * look.aspect * look.rowStep) / 0.11;
          const lj =
            lerp(0.12, 0.5, look.loose ?? 0) *
            (look.fine ? 1 : 1 + 1.8 * smoothstep(6.0, 6.7, (s0 + s1) / 2));
          plant(
            clamp(lerp(s0, s1, f) + jitterS * (1 + 2 * (look.loose ?? 0)), 0.02, loft.sMax),
            lerp(a0, a1, f) + ((rng() - 0.5) * lj * width) / 0.15,
          );
          q -= 1;
        }
        q += span;
      }
    }
  }
}

/**
 * The gorget. Its scales are not on the body's rows: they lie in concentric arcs around
 * the chin, like fish scales radiating from the base of the bill, each pointing straight
 * away from that centre, small at the chin and growing toward the rim, where the last arc
 * makes the gorget's scalloped lower edge. Hue runs with the same distance: indigo at the
 * chin, the look's own violet through the middle, magenta at the rim.
 */
export function addGorget(b: Builder, rig: Rig, rng: Rng) {
  const { loft, species } = rig;
  const look = species.looks.gorget;
  if (!look) return;
  const sfc: SurfacePoint = { p: new Vector3(), n: new Vector3(), t: new Vector3() };
  // the centre: under the base of the bill
  interface Sample {
    s: number;
    a: number;
    x: number;
    y: number;
  }
  const samples: Sample[] = [];
  const d = new Vector3();
  const e = new Vector3();
  // the arcs' centre sits a little above the top of the tract, on the midline, so the arcs
  // cross the throat as shallow bows instead of closing into rings round the chin
  let sTop = loft.sMax;
  while (sTop > 4.3 && lookAt(species, sTop, 0) !== look) sTop -= 0.02;
  const sC = Math.min(sTop + 0.5, loft.sMax - 0.3);
  let rhoMax = 0;
  let rhoMin = Infinity;
  const DS = 0.02;
  const DA = 0.02;
  // distance down the midline, by section
  const downAt = new Map<number, number>();
  {
    let acc = 0;
    for (let i = 0; ; i++) {
      const s = sC - i * DS;
      if (s < 4.3) break;
      if (i > 0) acc += loft.point(s, 0, d).distanceTo(loft.point(s + DS, 0, e));
      downAt.set(i, acc);
    }
    acc = 0;
    for (let i = -1; ; i--) {
      const s = sC - i * DS;
      if (s > loft.sMax - 0.05) break;
      acc -= loft.point(s, 0, d).distanceTo(loft.point(s - DS, 0, e));
      downAt.set(i, acc);
    }
  }
  for (const [i, y] of downAt) {
    const s = sC - i * DS;
    let lat = 0;
    for (let j = 0; j * DA <= 1.3; j++) {
      const a = j * DA;
      if (j > 0) lat += loft.point(s, a, d).distanceTo(loft.point(s, a - DA, e));
      if (lookAt(species, s, a / Math.PI) !== look) continue;
      for (const sg of j === 0 ? [1] : [1, -1]) samples.push({ s, a: a * sg, x: lat * sg, y });
      rhoMax = Math.max(rhoMax, Math.hypot(lat, y));
      rhoMin = Math.min(rhoMin, Math.hypot(lat, y));
    }
  }
  if (!samples.length) return;
  const nearest = (x: number, y: number) => {
    let best = samples[0];
    if (!best) return { q: { s: 0, a: 0, x: 0, y: 0 }, miss: Infinity };
    let bd = Infinity;
    for (const q of samples) {
      const ex = q.x - x;
      const ey = q.y - y;
      const err = ex * ex + ey * ey;
      if (err < bd) {
        bd = err;
        best = q;
      }
    }
    return { q: best, miss: Math.sqrt(bd) };
  };
  const latV = new Vector3();
  const root = new Vector3();
  const dir = new Vector3();
  const nrm = new Vector3();
  const iriN = new Vector3();

  const indigo = colorHex(0x3a34ff);
  const magenta = colorHex(0xd62cc8);
  const spacing = look.spacing ?? 0.8;
  let rho = Math.max(rhoMin, look.width * 0.3);
  let row = 0;
  while (rho <= rhoMax + look.width * 0.3) {
    const t = clamp((rho - rhoMin) / (rhoMax - rhoMin), 0, 1);
    const w = look.width * lerp(0.6, 1.3, t);
    const len = w * look.aspect;
    const n = Math.max(1, Math.round((Math.PI * 2 * rho) / (w * spacing)));
    for (let j = 0; j < n; j++) {
      const th =
        ((j + (row % 2 ? 0.5 : 0)) / n) * Math.PI * 2 -
        Math.PI +
        (rng() - 0.5) * 0.12 * (w / Math.max(rho, w));
      const { q, miss } = nearest(rho * Math.sin(th), rho * Math.cos(th));
      if (miss > 0.03) continue; // outside the tract
      // the top of the gorget has no scale lying over it: those show their whole disc
      const exposed = nearest(rho * Math.sin(th), rho * Math.cos(th) - len * 0.7).miss > 0.02;
      loft.surface(q.s, q.a, sfc);
      // down the throat: straight down on the midline, leaning outward toward the sides of
      // the gorget but never more than ~35 degrees off the fall line
      const thd = Math.sign(th) * Math.min(Math.abs(th) * 0.5, 0.6) + (rng() - 0.5) * 0.14;
      const tilt = (look.tilt + (rng() - 0.5) * 3) * DEG;
      root.copy(sfc.p);
      latV.crossVectors(sfc.n, sfc.t);
      if (latV.x < 0) latV.scale(-1);
      dir.copy(sfc.t).scale(Math.cos(thd)).addScaledVector(latV, Math.sin(thd)).normalize();
      nrm.copy(sfc.n).scale(Math.cos(tilt)).addScaledVector(dir, -Math.sin(tilt));
      dir.scale(Math.cos(tilt)).addScaledVector(sfc.n, Math.sin(tilt));
      iriNormal(iriN, nrm, look, rng);
      const sp = specFromLook(look, rng);
      // hue by distance from the chin, with a little scatter from scale to scale
      const h = clamp(t + (rng() - 0.5) * 0.16, 0, 1);
      if (h < 0.45) sp.iri.lerp(indigo, (1 - h / 0.45) * 0.85);
      else sp.iri.lerp(magenta, ((h - 0.45) / 0.55) * 0.8);
      const skinAt = sheetSkin(rig, q.s, q.a, root);
      const sk = loft.skin(q.s, q.a);
      const size = 0.94 + rng() * 0.12;
      b.add({
        ...sp,
        root,
        dir,
        normal: nrm,
        skinNormal: sfc.n,
        iriNormal: iriN,
        width: w * size,
        length: len * size,
        cols: 9,
        rows: 6,
        scallop: true,
        cup: 0.16,
        curl: 0.05,
        asym: 0,
        bones: skinIdx(rig, sk.bones),
        weights: sk.weights,
        skinAt,
        rand: rng(),
        coord: loft.bodyCoord(q.s) * 0.8,
        gain: look.lift,
        cover: exposed ? 0.25 : clamp(1 - look.rowStep, 0.1, 0.9),
      });
    }
    rho += w * look.aspect * look.rowStep;
    row++;
  }
}
