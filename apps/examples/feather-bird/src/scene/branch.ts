import { Vector3 } from '@ure/math';
import { Material } from '@ure/renderer-core';
import { colorHex } from '../mathx';
import { tube } from '../bird/parts-geometry';
import { MOUNTAIN_GEM } from '../bird/species';
import { clamp, mulberry32, noise1, smoothstep } from '../bird/util';
import { addEllipsoid, buildStaticMesh, emptyStaticArrays, type StaticColor } from './static-mesh';
import type { Mesh } from '@ure/geometry';

// The perch: a mossy twig along X whose top surface passes through y = 0, plus a
// side shoot with bright lime buds like in the reference footage.

const PERCH_R = MOUNTAIN_GEM.legs.perchRadius;
export const GRIP_X = 0.2;
export const PERCH_RANGE: [number, number] = [GRIP_X - 0.45, GRIP_X + 0.45];

/** The twig's radius at world x: PERCH_R at x = 0, thicker to the left. */
export function perchRadiusAt(x: number): number {
  return PERCH_R * Math.min(1 - 0.18 * x, 2.2);
}

/** Along-twig wander in Z (centimetre-scale). */
export function perchZ(x: number): number {
  const d = x - GRIP_X;
  return 0.035 * Math.sin(d * 2.4) + 0.012 * Math.sin(d * 7.1);
}

export function perchTopY(): number {
  return 0;
}

export interface PerchFrameOut {
  point: Vector3;
  up: Vector3;
  tangent: Vector3;
  radius: number;
}

export function perchFrame(x: number, out: PerchFrameOut): PerchFrameOut {
  const z = perchZ(x);
  const dx = 0.01;
  const z2 = perchZ(x + dx);
  out.point.set(x, perchTopY(), z);
  out.tangent.set(dx, 0, z2 - z).normalize();
  out.up.set(0, 1, 0);
  out.radius = perchRadiusAt(x);
  return out;
}

function colorMix(a: StaticColor, b: StaticColor, t: number, out: StaticColor): void {
  out.r = a.r + (b.r - a.r) * t;
  out.g = a.g + (b.g - a.g) * t;
  out.b = a.b + (b.b - a.b) * t;
}

export interface BranchVisual {
  perchMesh: Mesh;
  detailMesh: Mesh;
  perchMaterial: Material;
  detailMaterial: Material;
}

export function buildBranchVisual(): BranchVisual {
  const rng = mulberry32(31);
  // --- main twig --------------------------------------------------------------
  const pts: Vector3[] = [];
  const N = 130;
  const X0 = -3.4;
  const X1 = 3.4;
  for (let i = 0; i <= N; i++) {
    const x = X0 + ((X1 - X0) * i) / N;
    const r = perchRadiusAt(x);
    // little knobbly bumps while keeping the top near y = 0
    const knob = 1 + 0.045 * Math.sin(x * 9.1) + 0.03 * Math.sin(x * 21.3 + 1.7);
    const centerY = -r * knob;
    pts.push(new Vector3(x, centerY, perchZ(x)));
  }
  const twig = tube(
    pts,
    (t) => {
      const x = X0 + (X1 - X0) * t;
      const r = perchRadiusAt(x);
      const knob = 1 + 0.045 * Math.sin(x * 9.1) + 0.03 * Math.sin(x * 21.3 + 1.7);
      const taper = 1 - 0.16 * smoothstep(0.82, 1, t) - 0.12 * (1 - smoothstep(0, 0.08, t));
      return [r * knob * taper, r * knob * 0.95 * taper];
    },
    new Vector3(0, 1, 0),
    14,
  );
  const branch = emptyStaticArrays();
  const bark = colorHex(0x34221a);
  const barkDark = colorHex(0x160e09);
  const barkWarm = colorHex(0x593a25);
  const moss = colorHex(0x2c381d);
  const mossLight = colorHex(0x4a5630);
  const c: StaticColor = { r: 0, g: 0, b: 0 };
  const tmp: StaticColor = { r: 0, g: 0, b: 0 };
  const vc = twig.pos.length / 3;
  for (let i = 0; i < vc; i++) {
    const x = twig.pos[i * 3] ?? 0;
    const y = twig.pos[i * 3 + 1] ?? 0;
    const z = twig.pos[i * 3 + 2] ?? 0;
    branch.pos.push(x, y, z);
    branch.nor.push(twig.nor?.[i * 3] ?? 0, twig.nor?.[i * 3 + 1] ?? 1, twig.nor?.[i * 3 + 2] ?? 0);
    branch.uv.push((x - X0) / (X1 - X0), (y + 0.15) / 0.3);
    const r = perchRadiusAt(x);
    const rel = (y - -r) / Math.max(r, 1e-3); // -1 bottom … +1 top
    const n1 = noise1(x * 13 + z * 21, 7) * 0.5 + 0.5;
    const n2 = noise1(x * 3.1 + z * 5.3, 11) * 0.5 + 0.5;
    const topMoss = smoothstep(-0.1, 0.55, rel);
    const grain = 0.68 + 0.42 * (0.5 + 0.5 * Math.sin(x * 24 + n1 * 5.5 + rel * 3.2));
    colorMix(bark, barkWarm, n1 * 0.75, c);
    colorMix(c, barkDark, smoothstep(0.45, -0.6, rel) * 0.75, c);
    const mossAmt = clamp(topMoss * smoothstep(0.46, 0.86, n2) * 0.7 + 0.04 * n1, 0, 0.72);
    colorMix(c, moss, mossAmt, tmp);
    c.r = tmp.r;
    c.g = tmp.g;
    c.b = tmp.b;
    colorMix(c, mossLight, mossAmt * smoothstep(0.55, 0.95, n1) * 0.55, c);
    branch.col.push(c.r * grain, c.g * grain, c.b * grain);
  }
  branch.idx.push(...twig.idx);

  // --- buds and side shoot (foreground colour) --------------------------------
  const detail = emptyStaticArrays();
  const lime = colorHex(0x9bbf4e);
  const limeDeep = colorHex(0x5a7a2c);
  const stemCol = colorHex(0x4a5c2c);
  const leafCol = colorHex(0x355225);
  const leafLime = colorHex(0x5d7c35);

  const stemPts: Vector3[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const baseX = 0.72;
    const x = baseX + 0.26 * t + 0.015 * Math.sin(t * 9);
    const y = 0.015 + 0.075 * t * t + 0.02 * Math.sin(t * Math.PI);
    const z = 0.02 + 0.2 * t;
    stemPts.push(new Vector3(x, y, z));
  }
  const stem = tube(
    stemPts,
    (t) => {
      const r = 0.006 * (1 - 0.5 * t);
      return [r, r];
    },
    new Vector3(0, 1, 0),
    7,
  );
  appendColoredTube(detail, stem, stemCol);
  const budTip = stemPts[stemPts.length - 1] ?? new Vector3(0.98, 0.09, 0.22);
  addEllipsoid(
    detail,
    { x: budTip.x + 0.01, y: budTip.y + 0.012, z: budTip.z + 0.01 },
    0.036,
    0.05,
    0.032,
    lime,
    14,
    10,
  );
  addEllipsoid(
    detail,
    { x: budTip.x + 0.04, y: budTip.y - 0.034, z: budTip.z + 0.03 },
    0.023,
    0.034,
    0.024,
    limeDeep,
    12,
    8,
  );
  // a tiny leaf on the shoot
  addEllipsoid(detail, { x: 0.86, y: 0.05, z: 0.17 }, 0.095, 0.014, 0.045, leafCol, 14, 6);
  addEllipsoid(detail, { x: 0.93, y: 0.075, z: 0.23 }, 0.05, 0.012, 0.03, leafLime, 12, 6);

  // a second small sprig on the other side of the twig, mostly out of focus
  const sprigPts: Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    sprigPts.push(new Vector3(-0.95 - 0.12 * t, 0.005 + 0.02 * t, 0.03 + 0.14 * t));
  }
  const sprig = tube(
    sprigPts,
    (t) => [0.005 * (1 - 0.5 * t), 0.005 * (1 - 0.5 * t)],
    new Vector3(0, 1, 0),
    6,
  );
  appendColoredTube(detail, sprig, stemCol);
  addEllipsoid(detail, { x: -1.1, y: 0.035, z: 0.19 }, 0.03, 0.042, 0.028, limeDeep, 12, 8);
  addEllipsoid(detail, { x: -1.03, y: 0.012, z: 0.16 }, 0.075, 0.01, 0.04, leafCol, 12, 6);

  // random extra buds along the twig to break up the moss
  for (let i = 0; i < 9; i++) {
    const bx = -2.8 + rng() * 5.2;
    if (Math.abs(bx - GRIP_X) < 0.26) continue;
    const r = perchRadiusAt(bx);
    const ang = -0.5 + rng() * 2.2;
    const by = -r + Math.sin(ang) * r * 0.95;
    const bz = perchZ(bx) + Math.cos(ang) * r * 0.95;
    addEllipsoid(
      detail,
      { x: bx, y: by + 0.008, z: bz + 0.01 },
      0.012 + rng() * 0.01,
      0.018 + rng() * 0.015,
      0.012 + rng() * 0.008,
      rng() < 0.4 ? lime : limeDeep,
      8,
      6,
    );
  }

  const perchMaterial = new Material({
    id: 'branch.perch.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.95,
    metallic: 0,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  const detailMaterial = new Material({
    id: 'branch.detail.mat',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    roughness: 0.72,
    metallic: 0,
    doubleSided: true,
    castShadow: true,
    receiveShadow: true,
  });
  return {
    perchMesh: buildStaticMesh('branch.perch', branch),
    detailMesh: buildStaticMesh('branch.detail', detail),
    perchMaterial,
    detailMaterial,
  };
}

function appendColoredTube(
  dst: ReturnType<typeof emptyStaticArrays>,
  g: ReturnType<typeof tube>,
  col: StaticColor,
): void {
  const start = dst.pos.length / 3;
  const count = g.pos.length / 3;
  for (let i = 0; i < count; i++) {
    dst.pos.push(g.pos[i * 3] ?? 0, g.pos[i * 3 + 1] ?? 0, g.pos[i * 3 + 2] ?? 0);
    dst.nor.push(g.nor?.[i * 3] ?? 0, g.nor?.[i * 3 + 1] ?? 1, g.nor?.[i * 3 + 2] ?? 0);
    dst.uv.push(0, 0);
    dst.col.push(col.r * 0.85, col.g * 0.85, col.b * 0.85);
  }
  for (const i of g.idx) dst.idx.push(start + i);
}
