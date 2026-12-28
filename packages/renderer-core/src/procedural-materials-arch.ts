import { clamp, smoothstep } from '@ure/math';
import {
  PROC_TWO_PI,
  type ProceduralSurfaceSample,
  fbmPeriodic,
  hash2Periodic,
  valueNoisePeriodic,
  voronoiPeriodic,
} from './procedural-noise';

/**
 * Architectural & crafted seamless procedural PBR presets: weathered timber/bark, forged metal,
 * oxidized temple bronze, and veined sanctuary marble (ADR-0025).
 */

export function sampleWeatheredWood(u: number, v: number, out: ProceduralSurfaceSample): void {
  const plankCount = 4;
  const pu = (((u % 1) + 1) % 1) * plankCount;
  const plankId = hash2Periodic(Math.floor(pu), 0, plankCount, 1, 91.2);
  const pf = pu - Math.floor(pu);
  const seam = 1 - smoothstep(0.02, 0.075, Math.min(pf, 1 - pf));

  const warp = fbmPeriodic(u, v, 4, 102.7) * 0.09;
  const rings = Math.sin((u * 18 + warp * 14 + plankId * 4) * PROC_TWO_PI) * 0.5 + 0.5;
  const fibers = valueNoisePeriodic(u, v, 24, 6, 113.5);
  const tone = (plankId - 0.5) * 24 + rings * 20 + (fibers - 0.5) * 18;

  out.r = clamp((118 + tone) * (1 - seam * 0.52), 0, 255);
  out.g = clamp((84 + tone * 0.78) * (1 - seam * 0.54), 0, 255);
  out.b = clamp((54 + tone * 0.56) * (1 - seam * 0.56), 0, 255);
  out.metallic = 0.0;
  out.roughness = clamp(0.82 - rings * 0.12 + seam * 0.14, 0.58, 0.96);
  out.height = clamp(0.54 + rings * 0.22 * (1 - seam) + fibers * 0.16 - seam * 0.56, 0.05, 0.96);
}

export function sampleForgedMetal(u: number, v: number, out: ProceduralSurfaceSample): void {
  const brush = valueNoisePeriodic(u, v, 6, 32, 131.4);
  const hammer = fbmPeriodic(u, v, 8, 141.8);
  const plateU = (((u % 1) + 1) % 1) * 2;
  const plateV = (((v % 1) + 1) % 1) * 2;
  const edge = Math.min(
    Math.min(plateU % 1, 1 - (plateU % 1)),
    Math.min(plateV % 1, 1 - (plateV % 1)),
  );
  const bevel = smoothstep(0.02, 0.07, edge);
  const rimWear = smoothstep(0.02, 0.055, edge) * (1 - smoothstep(0.06, 0.12, edge));

  const val = 112 + brush * 26 + (hammer - 0.5) * 24 + rimWear * 42;
  out.r = clamp(val * (0.52 + 0.48 * bevel) * 0.94, 0, 255);
  out.g = clamp(val * (0.52 + 0.48 * bevel) * 0.98, 0, 255);
  out.b = clamp(val * (0.52 + 0.48 * bevel) * 1.06, 0, 255);
  out.metallic = clamp(0.86 - (1 - bevel) * 0.35 + rimWear * 0.1, 0.3, 0.98);
  out.roughness = clamp(0.38 - brush * 0.1 - rimWear * 0.14 + (1 - bevel) * 0.25, 0.16, 0.85);
  out.height = clamp(0.18 + bevel * 0.64 + (hammer - 0.5) * 0.12 + brush * 0.06, 0.06, 0.96);
}

export function sampleOxidizedBronze(u: number, v: number, out: ProceduralSurfaceSample): void {
  const hammer = fbmPeriodic(u, v, 7, 157.3);
  const groove = Math.min(
    Math.abs(((((u * 2) % 1) + 1) % 1) - 0.5),
    Math.abs(((((v * 2) % 1) + 1) % 1) - 0.5),
  );
  const trim = 1 - smoothstep(0.41, 0.47, groove);
  const patina = clamp(
    smoothstep(0.56, 0.82, fbmPeriodic(u + 0.15, v + 0.3, 6, 169.1)) * (0.35 + (1 - trim) * 0.65),
    0,
    1,
  );

  const bR = 176 + (hammer - 0.5) * 32;
  const bG = 132 + (hammer - 0.5) * 26;
  const bB = 74 + (hammer - 0.5) * 18;
  out.r = clamp(bR + (76 - bR) * patina, 0, 255);
  out.g = clamp(bG + (148 - bG) * patina, 0, 255);
  out.b = clamp(bB + (132 - bB) * patina, 0, 255);
  out.metallic = clamp(0.82 - patina * 0.64, 0.12, 0.92);
  out.roughness = clamp(0.34 + (hammer - 0.5) * 0.1 + patina * 0.46, 0.2, 0.9);
  out.height = clamp(0.35 + trim * 0.46 + (hammer - 0.5) * 0.14, 0.08, 0.96);
}

export function sampleTempleMarble(u: number, v: number, out: ProceduralSurfaceSample): void {
  const warp = fbmPeriodic(u, v, 4, 181.2);
  const vein = Math.pow(Math.abs(Math.sin((u * 3 + v * 2 + warp * 1.4) * PROC_TWO_PI)), 0.35);
  const tileU = (((u % 1) + 1) % 1) * 2;
  const tileV = (((v % 1) + 1) % 1) * 2;
  const edge = Math.min(Math.min(tileU % 1, 1 - (tileU % 1)), Math.min(tileV % 1, 1 - (tileV % 1)));
  const joint = 1 - smoothstep(0.015, 0.048, edge);

  const baseR = 212 + (warp - 0.5) * 18 - (1 - vein) * 34;
  const baseG = 204 + (warp - 0.5) * 16 - (1 - vein) * 36;
  const baseB = 188 + (warp - 0.5) * 14 - (1 - vein) * 38;
  out.r = clamp(baseR + (148 - baseR) * joint, 0, 255);
  out.g = clamp(baseG + (132 - baseG) * joint, 0, 255);
  out.b = clamp(baseB + (102 - baseB) * joint, 0, 255);
  out.metallic = 0.04;
  out.roughness = clamp(0.34 + (1 - vein) * 0.16 + joint * 0.42, 0.24, 0.9);
  out.height = clamp(0.84 - joint * 0.68 - (1 - vein) * 0.06, 0.08, 0.96);
}

/** Smooth mossy riverbed cobbles and wet gravel pebbles nestled in dark river silt (ADR-0134). */
export function sampleRiverCobble(u: number, v: number, out: ProceduralSurfaceSample): void {
  const warp = (fbmPeriodic(u, v, 4, 211.7) - 0.5) * 0.05;
  const cobbles = voronoiPeriodic(u + warp, v - warp * 0.8, 5, 223.3);
  const pebbles = voronoiPeriodic(u - warp * 0.6, v + warp, 11, 239.9);
  const grain = fbmPeriodic(u, v, 10, 251.1);
  const mossNoise = fbmPeriodic(u + 0.22, v + 0.41, 6, 263.7);

  const cEdge = cobbles.d2 - cobbles.d1;
  const cMask = smoothstep(0.05, 0.22, cEdge);
  const cCrown = cMask * smoothstep(0.04, 0.34, cEdge);
  const pEdge = pebbles.d2 - pebbles.d1;
  const pMask = smoothstep(0.06, 0.2, pEdge) * (1 - cMask * 0.72);
  const stoneMask = clamp(cMask + pMask * 0.85, 0, 1);

  const id = cobbles.id * cMask + pebbles.id * (1 - cMask);
  const warmMix = smoothstep(0.25, 0.78, id);
  const moss = clamp(smoothstep(0.56, 0.86, mossNoise) * (0.45 + 0.55 * (1 - cCrown)), 0, 1);

  // Olive-slate & muted grey-brown rounded river stones over dark silt crevices.
  let sr = 72 + warmMix * 34 + (grain - 0.5) * 18;
  let sg = 82 + warmMix * 26 + (grain - 0.5) * 18;
  let sb = 78 + warmMix * 16 + (grain - 0.5) * 16;
  sr += (58 - sr) * moss * 0.52;
  sg += (86 - sg) * moss * 0.52;
  sb += (52 - sb) * moss * 0.52;

  const siltR = 32 + (grain - 0.5) * 12;
  const siltG = 40 + (grain - 0.5) * 12;
  const siltB = 38 + (grain - 0.5) * 10;

  out.r = clamp(siltR + (sr - siltR) * stoneMask, 0, 255);
  out.g = clamp(siltG + (sg - siltG) * stoneMask, 0, 255);
  out.b = clamp(siltB + (sb - siltB) * stoneMask, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(
    0.9 - cCrown * 0.36 - pMask * 0.16 + moss * 0.12 + (grain - 0.5) * 0.06,
    0.44,
    0.96,
  );
  const baseH = 0.09 + grain * 0.09;
  const cobbleH = 0.66 + cCrown * 0.26 + cobbles.id * 0.06;
  const pebbleH = 0.36 + pMask * 0.22 + pebbles.id * 0.08;
  out.height = clamp(Math.max(baseH, cMask * cobbleH, pMask * pebbleH), 0.05, 0.98);
}
