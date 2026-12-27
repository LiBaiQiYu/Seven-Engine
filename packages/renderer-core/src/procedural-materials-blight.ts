import { clamp, smoothstep } from '@ure/math';
import {
  type ProceduralSurfaceSample,
  fbmPeriodic,
  ridgedFbmPeriodic,
  valueNoisePeriodic,
  voronoiCellPeriodic,
} from './procedural-noise';

/**
 * Seven from-scratch Dire Blight & riverbed procedural PBR material samplers modeled directly
 * after fractured basalt, ashen shale, scorched earth & molten fissure reference imagery (ADR-0135).
 * Strictly periodic over `[0, 1]^2` UV space with zero delegation to classic presets.
 */

export function sampleFracturedBasaltPaver(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const warpX = (fbmPeriodic(u, v, 6, 1103.1) - 0.5) * 0.032;
  const warpY = (fbmPeriodic(u + 0.27, v - 0.19, 6, 1117.7) - 0.5) * 0.032;

  // Irregular 5-7 sided fractured polygonal basalt slabs (zero rectangular brick courses).
  const slab = voronoiCellPeriodic(u + warpX, v + warpY, 4, 0.86, 1129.3);
  const shatter = voronoiCellPeriodic(u - warpY * 0.7, v + warpX * 0.7, 9, 0.88, 1151.9);
  const chipGrain = fbmPeriodic(u, v, 10, 1163.7);
  const wearRut = fbmPeriodic(u + 0.43, v - 0.31, 4, 1181.3);

  const joint = 1 - smoothstep(0.025, 0.088, slab.edge);
  const bevel = smoothstep(0.032, 0.12, slab.edge);
  const subCrack =
    slab.id > 0.48
      ? (1 - smoothstep(0.014, 0.046, shatter.edge)) * smoothstep(0.09, 0.2, slab.edge) * 0.78
      : 0;
  const crease = clamp(Math.max(joint, subCrack), 0, 1);

  // Cool desaturated blue-slate faces with dark soot-worn hollows and angular bevel highlights.
  const slabTint = (slab.id - 0.5) * 20;
  const edgeHighlight = (bevel - smoothstep(0.095, 0.175, slab.edge)) * 18;
  const soot = smoothstep(0.62, 0.9, 1 - wearRut) * 0.35;

  let r = 98 + slabTint + (chipGrain - 0.5) * 18 + edgeHighlight;
  let g = 108 + slabTint * 0.95 + (chipGrain - 0.5) * 18 + edgeHighlight * 0.96;
  let b = 114 + slabTint * 0.9 + (chipGrain - 0.5) * 16 + edgeHighlight * 0.98;

  r += (60 - r) * soot;
  g += (68 - g) * soot;
  b += (72 - b) * soot;

  r += (38 - r) * crease;
  g += (42 - g) * crease;
  b += (46 - b) * crease;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.04;
  out.roughness = clamp(0.72 + crease * 0.2 - edgeHighlight * 0.005 + soot * 0.12, 0.62, 0.93);
  out.height = clamp(
    0.1 + (0.76 + slab.id * 0.16 + (chipGrain - 0.5) * 0.07 - 0.1) * bevel - subCrack * 0.36,
    0.08,
    0.94,
  );
}

export function sampleAshenShaleGround(u: number, v: number, out: ProceduralSurfaceSample): void {
  const warp = (fbmPeriodic(u, v, 4, 1213.7) - 0.5) * 0.1;
  // Diagonal layered dry shale ridges & sharp strata crevices (strictly periodic: u + v).
  const strata = ridgedFbmPeriodic(u + warp, v - warp * 0.6, 5, 1229.3);
  const diagBand = Math.sin((u + v + warp * 1.6) * Math.PI * 6) * 0.5 + 0.5;
  const crevice = smoothstep(0.76, 0.94, strata);
  const ashDust = fbmPeriodic(u - 0.2, v + 0.35, 7, 1249.1);
  const rubble = voronoiCellPeriodic(u, v, 11, 0.85, 1277.3);
  const rubbleMask = (1 - smoothstep(0.11, 0.21, rubble.d1)) * (rubble.id > 0.66 ? 1 : 0);

  // Pale chalky blue-grey volcanic ash & dry shale ledges.
  let r = 108 + (130 - 108) * ashDust + diagBand * 8 - crevice * 56;
  let g = 114 + (134 - 114) * ashDust + diagBand * 8 - crevice * 58;
  let b = 120 + (138 - 120) * ashDust + diagBand * 9 - crevice * 58;

  r += (62 - r) * rubbleMask * 0.8;
  g += (66 - g) * rubbleMask * 0.8;
  b += (72 - b) * rubbleMask * 0.8;

  // Sparse dry crimson-rust dead leaves tucked into shale crevices.
  const leafNoise = fbmPeriodic(u * 2 + 0.17, v * 2 - 0.29, 7, 1291.7);
  const leafMask = clamp(smoothstep(0.74, 0.88, leafNoise) * (0.35 + crevice * 0.65), 0, 1);
  r += (142 - r) * leafMask * 0.82;
  g += (62 - g) * leafMask * 0.82;
  b += (52 - b) * leafMask * 0.82;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.03;
  out.roughness = clamp(0.84 + crevice * 0.11 - rubbleMask * 0.08, 0.76, 0.96);
  out.height = clamp(
    0.42 + diagBand * 0.16 + ashDust * 0.16 - crevice * 0.34 + rubbleMask * 0.22,
    0.12,
    0.88,
  );
}

export function sampleScorchedRustEarth(u: number, v: number, out: ProceduralSurfaceSample): void {
  const dust = fbmPeriodic(u, v, 4, 1307.9);
  const crimsonStain = smoothstep(0.52, 0.84, fbmPeriodic(u + 0.41, v - 0.17, 5, 1327.3));
  const boneStreak = smoothstep(0.64, 0.9, valueNoisePeriodic(u, v, 14, 5, 1361.1));
  const dryCracks = smoothstep(0.84, 0.96, ridgedFbmPeriodic(u, v, 9, 1381.7));

  let r = 126 + (148 - 126) * dust;
  let g = 88 + (104 - 88) * dust;
  let b = 78 + (92 - 78) * dust;

  r += (98 - r) * crimsonStain * 0.72;
  g += (56 - g) * crimsonStain * 0.72;
  b += (50 - b) * crimsonStain * 0.72;

  r += (138 - r) * boneStreak * 0.48;
  g += (120 - g) * boneStreak * 0.48;
  b += (112 - b) * boneStreak * 0.48;

  r *= 1 - dryCracks * 0.34;
  g *= 1 - dryCracks * 0.36;
  b *= 1 - dryCracks * 0.36;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(0.89 + dryCracks * 0.07 - dust * 0.04, 0.84, 0.96);
  out.height = clamp(0.32 + dust * 0.24 + boneStreak * 0.1 - dryCracks * 0.22, 0.18, 0.74);
}

function evaluateMagmaMasks(
  u: number,
  v: number,
): {
  readonly crust: number;
  readonly crack: number;
  readonly lip: number;
  readonly veinHeat: number;
} {
  const warpX = (fbmPeriodic(u, v, 4, 1409.1) - 0.5) * 0.11;
  const warpY = (fbmPeriodic(u + 0.33, v + 0.21, 4, 1427.3) - 0.5) * 0.11;
  const rA = ridgedFbmPeriodic(u + warpX, v + warpY, 4, 1439.9);
  const rB = ridgedFbmPeriodic(u - warpY * 0.8, v + warpX * 0.8, 7, 1459.1);
  const ridge = Math.max(rA, rB * 0.88);
  const crack = smoothstep(0.76, 0.9, ridge);
  const lip = smoothstep(0.56, 0.78, ridge) * (1 - crack);
  const heat = smoothstep(0.8, 0.98, ridge);
  return { crust: 1 - clamp(crack + lip, 0, 1), crack, lip, veinHeat: heat };
}

export function sampleMoltenFissureBasalt(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const plateGrain = fbmPeriodic(u, v, 8, 1471.7);
  const { crack, lip, veinHeat } = evaluateMagmaMasks(u, v);

  let r = 46 + plateGrain * 28;
  let g = 44 + plateGrain * 30;
  let b = 48 + plateGrain * 30;

  // Scorched ember-red crack lip surrounding glowing molten amber-orange veins.
  r += (148 - r) * lip;
  g += (46 - g) * lip;
  b += (22 - b) * lip;

  const mr = 244 + (255 - 244) * veinHeat;
  const mg = 118 + (168 - 118) * veinHeat;
  const mb = 28 + (50 - 28) * veinHeat;
  r += (mr - r) * crack;
  g += (mg - g) * crack;
  b += (mb - b) * crack;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = clamp(0.06 * (1 - crack), 0, 0.08);
  out.roughness = clamp(0.84 - lip * 0.14 - crack * 0.36, 0.44, 0.94);
  out.height = clamp(0.76 + (plateGrain - 0.5) * 0.18 - lip * 0.34 - crack * 0.68, 0.04, 0.92);
}

/** Companion emissive RGB (`0..255`) returning molten magma veins strictly inside fissures. */
export function sampleMoltenFissureEmissive(
  u: number,
  v: number,
  outRgb: [number, number, number],
): void {
  const { crack, lip, veinHeat } = evaluateMagmaMasks(u, v);
  const glow = clamp(crack + lip * 0.24, 0, 1);
  if (glow <= 0.01) {
    outRgb[0] = 0;
    outRgb[1] = 0;
    outRgb[2] = 0;
    return;
  }
  outRgb[0] = clamp(Math.round(glow * 255), 0, 255);
  outRgb[1] = clamp(Math.round(glow * (112 + veinHeat * 78)), 0, 255);
  outRgb[2] = clamp(Math.round(glow * (20 + veinHeat * 46)), 0, 255);
}

export function sampleCharredDeadwoodBark(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const twist = (fbmPeriodic(u, v, 4, 1511.3) - 0.5) * 0.14;
  const furrow = ridgedFbmPeriodic(u + twist, v + 0.1, 8, 1531.7);
  const grain = valueNoisePeriodic(u + twist * 0.5, v, 24, 6, 1553.1);
  const fissure = smoothstep(0.68, 0.9, furrow);
  const ridgeAsh = smoothstep(0.35, 0.04, furrow) * smoothstep(0.45, 0.85, grain);

  let r = 38 + grain * 24 - fissure * 20;
  let g = 34 + grain * 22 - fissure * 18;
  let b = 36 + grain * 22 - fissure * 18;
  r += (78 - r) * ridgeAsh * 0.72;
  g += (74 - g) * ridgeAsh * 0.72;
  b += (76 - b) * ridgeAsh * 0.72;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(0.88 + fissure * 0.08 - ridgeAsh * 0.06, 0.82, 0.96);
  out.height = clamp(0.58 + (grain - 0.5) * 0.24 - fissure * 0.48 + ridgeAsh * 0.24, 0.08, 0.94);
}

export function sampleCrimsonThornFoliage(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const tufts = voronoiCellPeriodic(u, v, 10, 0.86, 1607.3);
  const thorns = voronoiCellPeriodic(u + 0.21, v - 0.14, 18, 0.88, 1621.7);
  const macro = fbmPeriodic(u, v, 5, 1637.1);

  const leafTip =
    smoothstep(0.48, 0.04, tufts.d1) * 0.62 + smoothstep(0.36, 0.02, thorns.d1) * 0.38;
  const lit = clamp(leafTip * 0.76 + macro * 0.32, 0, 1);

  // Burgundy-charcoal inner twig shadow -> scarlet-crimson -> warm rust-orange tips.
  const mid = smoothstep(0.2, 0.6, lit);
  const tip = smoothstep(0.58, 0.92, lit);
  out.r = clamp(74 + (184 - 74) * mid + (220 - 184) * tip, 0, 255);
  out.g = clamp(22 + (56 - 22) * mid + (86 - 56) * tip, 0, 255);
  out.b = clamp(24 + (44 - 24) * mid + (58 - 44) * tip, 0, 255);
  out.metallic = 0.0;
  out.roughness = clamp(0.9 - tip * 0.16, 0.72, 0.92);
  out.height = clamp(0.16 + lit * 0.76, 0.16, 0.94);
}

export function sampleRiverbedSlateShale(u: number, v: number, out: ProceduralSurfaceSample): void {
  // Organic domain warp bends water-worn slabs so beds look natural rather than polygonal polka-dots.
  const warpX =
    (fbmPeriodic(u, v, 3, 1709.3) - 0.5) * 0.16 +
    (valueNoisePeriodic(u + 0.17, v - 0.23, 8, 8, 1717.1) - 0.5) * 0.06;
  const warpY =
    (fbmPeriodic(u + 0.19, v - 0.37, 3, 1723.7) - 0.5) * 0.16 +
    (valueNoisePeriodic(u - 0.31, v + 0.11, 8, 8, 1733.3) - 0.5) * 0.06;
  const slabs = voronoiCellPeriodic(u + warpX, v + warpY, 3, 0.88, 1741.1);
  const stones = voronoiCellPeriodic(u - warpY * 0.75, v + warpX * 0.75, 7, 0.88, 1759.3);
  const grain = fbmPeriodic(u, v, 9, 1777.9);
  const mossRim = fbmPeriodic(u + 0.25, v - 0.17, 6, 1789.3);

  // Broad flat water-worn slabs with soft gentle edge falloff blended with irregular cobbles.
  const slabCushion = smoothstep(0.03, 0.22, slabs.edge);
  const slabBroad = 1 - smoothstep(0.28, 0.64, slabs.d1);
  const slabMask = clamp(slabCushion * 0.7 + slabBroad * 0.38 - 0.04, 0, 1);
  const slabFace = slabMask * smoothstep(0.08, 0.58, slabCushion * 0.65 + slabBroad * 0.35);

  const stoneCushion = smoothstep(0.04, 0.2, stones.edge);
  const stoneDome = 1 - smoothstep(0.22, 0.56, stones.d1);
  const stoneMask = clamp(stoneCushion * 0.58 + stoneDome * 0.45, 0, 1) * (1 - slabMask * 0.58);
  const cover = clamp(Math.max(slabMask, stoneMask * 0.92), 0, 1);

  const stoneId = (slabs.id * slabMask + stones.id * stoneMask) / Math.max(0.05, cover);
  const warmMix = smoothstep(0.2, 0.85, stoneId);
  // Warm olive-slate water-worn rock faces matching the shallow forest river reference.
  let sr = 52 + warmMix * 22 + (grain - 0.5) * 14;
  let sg = 74 + warmMix * 20 + (grain - 0.5) * 14;
  let sb = 66 + warmMix * 14 + (grain - 0.5) * 12;

  const rimBand = clamp((1 - slabFace) * slabMask * 0.85 + stoneMask * 0.45, 0, 1);
  const moss = clamp(smoothstep(0.38, 0.78, mossRim) * (0.28 + rimBand * 0.72), 0, 1);
  sr += (38 - sr) * moss * 0.62;
  sg += (60 - sg) * moss * 0.62;
  sb += (48 - sb) * moss * 0.62;

  // Cohesive dark olive-teal river silt between flat slabs.
  const siltR = 26 + (grain - 0.5) * 7;
  const siltG = 44 + (grain - 0.5) * 8;
  const siltB = 42 + (grain - 0.5) * 7;

  out.r = clamp(siltR + (sr - siltR) * cover, 0, 255);
  out.g = clamp(siltG + (sg - siltG) * cover, 0, 255);
  out.b = clamp(siltB + (sb - siltB) * cover, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(0.94 - slabFace * 0.14 - stoneMask * 0.08 + moss * 0.06, 0.72, 0.96);
  out.height = clamp(
    Math.max(
      0.08 + grain * 0.06,
      slabMask * (0.36 + slabFace * 0.4 + slabs.id * 0.08),
      stoneMask * (0.28 + stoneDome * 0.24),
    ),
    0.08,
    0.88,
  );
}
