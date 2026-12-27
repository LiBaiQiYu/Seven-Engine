import { clamp, smoothstep } from '@ure/math';
import {
  PROC_TWO_PI,
  type ProceduralSurfaceSample,
  fbmPeriodic,
  hash2Periodic,
  ridgedFbmPeriodic,
  valueNoisePeriodic,
  voronoiCellPeriodic,
} from './procedural-noise';

/**
 * Six from-scratch Radiant Sanctuary procedural PBR material samplers modeled directly after
 * bright spring-meadow stone-and-blossom reference imagery (ADR-0135).
 * Strictly periodic over `[0, 1]^2` UV space with zero delegation to classic presets.
 */

export function sampleSpringMeadowTurf(u: number, v: number, out: ProceduralSurfaceSample): void {
  const dapple = fbmPeriodic(u, v, 3, 311.3);
  const patch = fbmPeriodic(u + 0.19, v - 0.13, 5, 337.1);
  // Broad anisotropic directional grass brushstrokes (zero gritty high-frequency static).
  const warpX = (fbmPeriodic(u, v, 4, 349.7) - 0.5) * 0.08;
  const warpY = (fbmPeriodic(u + 0.31, v + 0.47, 4, 367.3) - 0.5) * 0.08;
  const sweepA = valueNoisePeriodic(u + warpX, v + warpY * 0.5, 18, 7, 383.9);
  const sweepB = valueNoisePeriodic(u - warpX * 0.6, v + warpY, 10, 22, 401.3);
  const blades = sweepA * 0.58 + sweepB * 0.42;

  const clover = smoothstep(0.62, 0.88, fbmPeriodic(u + 0.41, v + 0.17, 6, 419.1));
  const sunlit = smoothstep(0.45, 0.86, blades * 0.65 + dapple * 0.35);

  // Warm chartreuse-apple spring meadow with deep olive-emerald shade pockets.
  let r = 68 + (106 - 68) * dapple + (148 - 106) * sunlit * 0.72 + clover * 10;
  let g = 108 + (148 - 108) * dapple + (180 - 148) * sunlit * 0.78 + clover * 14;
  let b = 38 + (50 - 38) * dapple + (68 - 50) * sunlit * 0.68 + clover * 6;

  // Sparse clustered wildflower buds (cream-ivory & golden-amber).
  const cells = 10;
  const gx = (((u % 1) + 1) % 1) * cells;
  const gy = (((v % 1) + 1) % 1) * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const clusterGate = hash2Periodic(ix, iy, cells, cells, 431.7);
  let flowerH = 0;
  if (clusterGate > 0.72) {
    const isGold = clusterGate > 0.86;
    const petalCount = clusterGate > 0.92 ? 3 : 2;
    for (let k = 0; k < petalCount; k++) {
      const px = 0.22 + hash2Periodic(ix + k * 3, iy + k, cells, cells, 449.3 + k * 19.1) * 0.56;
      const py = 0.22 + hash2Periodic(ix + k, iy + k * 5, cells, cells, 463.7 + k * 23.3) * 0.56;
      const dist = Math.hypot(fx - px, fy - py);
      const bud = 1 - smoothstep(0.035, 0.095, dist);
      if (bud > 0.01) {
        const fr = isGold ? 236 : 236;
        const fg = isGold ? 184 : 238;
        const fb = isGold ? 54 : 214;
        r += (fr - r) * bud * 0.92;
        g += (fg - g) * bud * 0.92;
        b += (fb - b) * bud * 0.92;
        flowerH = Math.max(flowerH, bud * 0.14);
      }
    }
  }

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.0;
  out.roughness = clamp(0.92 - sunlit * 0.14 - patch * 0.03, 0.78, 0.94);
  out.height = clamp(0.2 + dapple * 0.22 + blades * 0.28 + flowerH, 0.18, 0.72);
}

export function sampleMossAshlarPaver(u: number, v: number, out: ProceduralSurfaceSample): void {
  const rows = 4;
  const warpX = (fbmPeriodic(u, v, 7, 503.1) - 0.5) * 0.022;
  const warpY = (fbmPeriodic(u + 0.29, v + 0.41, 7, 521.7) - 0.5) * 0.022;
  const wu = (((u + warpX) % 1) + 1) % 1;
  const wv = (((v + warpY) % 1) + 1) % 1;

  const gy = wv * rows;
  const row = Math.floor(gy) % rows;
  const fy = gy - Math.floor(gy);

  // Staggered variable-width ashlar courses (alternating 3/4 slabs with per-block width jitter).
  const cols = (row & 1) === 0 ? 4 : 3;
  const rowOffset = row === 1 ? 0.34 : row === 2 ? 0.58 : row === 3 ? 0.19 : 0.0;
  const rawX = (((wu + rowOffset) % 1) + 1) % 1;
  const colJitter = (hash2Periodic(0, row, 1, rows, 541.3) - 0.5) * 0.06;
  const gx = ((((rawX + Math.sin(rawX * PROC_TWO_PI) * colJitter) % 1) + 1) % 1) * cols;
  const col = Math.floor(gx) % cols;
  const fx = gx - Math.floor(gx);

  const idA = hash2Periodic(col, row, cols, rows, 557.9);
  const idB = hash2Periodic(col + 2, row + 1, cols, rows, 571.3);

  const ex = Math.min(fx, 1 - fx) * (3.6 / cols);
  const ey = Math.min(fy, 1 - fy);
  const cornerRad = 0.12;
  const cornerDist = Math.hypot(Math.max(0, cornerRad - ex), Math.max(0, cornerRad - ey));
  const rawEdge = Math.min(ex, ey) - Math.max(0, cornerDist - 0.03) * 0.62;

  // Wide living-moss recessed seams and softly worn rounded stone bevels.
  const bevel = smoothstep(0.055, 0.145, rawEdge);
  const jointMask = 1 - smoothstep(0.04, 0.1, rawEdge);
  const chisel = fbmPeriodic(u, v, 8, 587.1);
  const fine = valueNoisePeriodic(u, v, 20, 20, 601.7);
  const mossCreepNoise = fbmPeriodic(u + 0.17, v - 0.23, 6, 617.3);
  const cornerWear = smoothstep(0.02, 0.16, cornerDist);
  const mossOnCorner = clamp(
    cornerWear * smoothstep(0.42, 0.78, mossCreepNoise) * (1 - bevel * 0.75),
    0,
    1,
  );

  const crackNoise = ridgedFbmPeriodic(u + idB * 0.3, v - idA * 0.2, 6, 631.9);
  const hairline = idB > 0.56 ? smoothstep(0.84, 0.96, crackNoise) * bevel * 0.65 : 0;

  // Sun-bleached sage-beige / pale olive-limestone pavers with warm-buff vs cool-sage shift.
  const buffShift = (idA - 0.5) * 20;
  const wearLift = Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI);
  const edgeRim = (bevel - smoothstep(0.11, 0.21, rawEdge)) * 16;

  const stoneR = 160 + buffShift + (chisel - 0.5) * 18 + (fine - 0.5) * 9 + edgeRim;
  const stoneG = 167 + buffShift * 0.75 + (chisel - 0.5) * 16 + (fine - 0.5) * 9 + edgeRim * 0.95;
  const stoneB = 136 + buffShift * 0.45 + (chisel - 0.5) * 14 + (fine - 0.5) * 8 + edgeRim * 0.85;

  const mossTone = fbmPeriodic(u * 2, v * 2, 5, 647.1);
  const mossR = 74 + (98 - 74) * mossTone;
  const mossG = 118 + (138 - 118) * mossTone;
  const mossB = 42 + (52 - 42) * mossTone;

  const mossMask = clamp(Math.max(jointMask, mossOnCorner * 0.88), 0, 1);
  let r = stoneR * (1 - hairline * 0.42);
  let g = stoneG * (1 - hairline * 0.42);
  let b = stoneB * (1 - hairline * 0.42);
  r += (mossR - r) * mossMask;
  g += (mossG - g) * mossMask;
  b += (mossB - b) * mossMask;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(0.68 - wearLift * 0.08 + mossMask * 0.24 + hairline * 0.14, 0.64, 0.92);

  const mortarBed = 0.08 + mossTone * 0.08;
  const crown = 0.76 + idA * 0.12 + wearLift * 0.07 + (chisel - 0.5) * 0.05;
  out.height = clamp(mortarBed + (crown - mortarBed) * bevel - hairline * 0.24, 0.08, 0.96);
}

export function sampleWoodlandLoamPath(u: number, v: number, out: ProceduralSurfaceSample): void {
  const loam = fbmPeriodic(u, v, 4, 701.3);
  const hollow = smoothstep(0.32, 0.68, fbmPeriodic(u + 0.37, v + 0.11, 6, 719.9));
  const softGrain = valueNoisePeriodic(u, v, 16, 16, 733.1);
  const pebbles = voronoiCellPeriodic(u, v, 8, 0.82, 751.7);
  const pebbleMask = (1 - smoothstep(0.14, 0.25, pebbles.d1)) * stepMask(pebbles.id, 0.62);
  const mossFleck = smoothstep(0.68, 0.9, fbmPeriodic(u - 0.21, v + 0.33, 7, 769.3));

  let r = 92 + (136 - 92) * loam + (softGrain - 0.5) * 14 + (hollow - 0.5) * 14;
  let g = 82 + (122 - 82) * loam + (softGrain - 0.5) * 12 + (hollow - 0.5) * 12;
  let b = 60 + (90 - 60) * loam + (softGrain - 0.5) * 10 + (hollow - 0.5) * 9;

  r += (152 - r) * pebbleMask * 0.78;
  g += (148 - g) * pebbleMask * 0.78;
  b += (124 - b) * pebbleMask * 0.78;

  r += (82 - r) * mossFleck * 0.38;
  g += (118 - g) * mossFleck * 0.38;
  b += (54 - b) * mossFleck * 0.38;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.01;
  out.roughness = clamp(0.92 - pebbleMask * 0.14 - loam * 0.04, 0.78, 0.95);
  out.height = clamp(0.2 + loam * 0.22 + hollow * 0.1 + pebbleMask * 0.22, 0.2, 0.72);
}

export function sampleCarvedSanctuaryLimestone(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const rows = 3;
  const cols = 2;
  const warp = (fbmPeriodic(u, v, 6, 809.1) - 0.5) * 0.015;
  const gy = ((((v + warp) % 1) + 1) % 1) * rows;
  const row = Math.floor(gy) % rows;
  const fy = gy - Math.floor(gy);
  const gx = ((((u + (row & 1) * 0.5 + warp) % 1) + 1) % 1) * cols;
  const col = Math.floor(gx) % cols;
  const fx = gx - Math.floor(gx);

  const edgeX = Math.min(fx, 1 - fx);
  const edgeY = Math.min(fy, 1 - fy);
  const ashlarDist = Math.min(edgeX, edgeY);
  const ashlarJoint = 1 - smoothstep(0.018, 0.055, ashlarDist);
  const bevel = smoothstep(0.025, 0.09, ashlarDist);

  // Horizontal carved sanctuary relief flute channel.
  const flute = 1 - smoothstep(0.06, 0.16, Math.abs(fy - 0.22));
  const flute2 = 1 - smoothstep(0.03, 0.09, Math.abs(fy - 0.78));
  const carving = Math.max(flute * 0.85, flute2 * 0.55) * bevel;
  const vein = fbmPeriodic(u + 0.1, v, 5, 827.3);
  const patinaNoise = smoothstep(0.42, 0.82, fbmPeriodic(u - 0.2, v + 0.15, 4, 839.7));
  const upperFacet = smoothstep(0.55, 0.92, fy) * bevel;
  const blockTone = (hash2Periodic(col, row, cols, rows, 853.1) - 0.5) * 14;

  // Creamy ivory-travertine with warm terracotta-ochre recesses & pale celadon-sky glaze.
  let r = 208 + blockTone + (vein - 0.5) * 18;
  let g = 200 + blockTone * 0.95 + (vein - 0.5) * 16;
  let b = 184 + blockTone * 0.85 + (vein - 0.5) * 15;

  const recess = clamp(ashlarJoint * 0.88 + carving * 0.76, 0, 1);
  r += (166 - r) * recess;
  g += (124 - g) * recess;
  b += (96 - b) * recess;

  const celadon = upperFacet * patinaNoise * 0.42;
  r += (182 - r) * celadon;
  g += (208 - g) * celadon;
  b += (210 - b) * celadon;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.03;
  out.roughness = clamp(0.62 + recess * 0.22 - upperFacet * 0.08, 0.54, 0.88);
  out.height = clamp(0.82 + (vein - 0.5) * 0.1 - ashlarJoint * 0.64 - carving * 0.34, 0.14, 0.96);
}

export function sampleVerdigrisSunInlay(u: number, v: number, out: ProceduralSurfaceSample): void {
  const dx = u - 0.5;
  const dy = v - 0.5;
  const rad = Math.hypot(dx, dy);
  const ang = Math.atan2(dy, dx);
  const grain = fbmPeriodic(u, v, 8, 907.3);

  // Concentric carved rings + radial sun-crest rays (strictly periodic across unit boundary).
  const outerRing = 1 - smoothstep(0.018, 0.036, Math.abs(rad - 0.41));
  const midRing = 1 - smoothstep(0.015, 0.03, Math.abs(rad - 0.27));
  const innerDisc = 1 - smoothstep(0.11, 0.135, rad);
  const rays =
    Math.pow(Math.max(0, Math.cos(ang * 12)), 4) *
    smoothstep(0.12, 0.16, rad) *
    (1 - smoothstep(0.37, 0.41, rad));
  const rimGroove = Math.max(
    1 - smoothstep(0.008, 0.022, Math.abs(rad - 0.445)),
    1 - smoothstep(0.008, 0.022, Math.abs(rad - 0.38)),
    1 - smoothstep(0.008, 0.02, Math.abs(rad - 0.245)),
  );

  const goldRelief = clamp(Math.max(outerRing, midRing, innerDisc * 0.95, rays * 0.92), 0, 1);
  const bed = 1 - goldRelief;

  // Deep emerald-verdigris jade bed vs antique gilded-sandstone raised sun crest.
  let r = (64 + grain * 20) * bed + (178 + grain * 20) * goldRelief;
  let g = (98 + grain * 18) * bed + (166 + grain * 18) * goldRelief;
  let b = (78 + grain * 14) * bed + (110 + grain * 14) * goldRelief;

  r *= 1 - rimGroove * 0.52;
  g *= 1 - rimGroove * 0.48;
  b *= 1 - rimGroove * 0.5;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = clamp(0.04 * bed + (0.42 + grain * 0.16) * goldRelief, 0.04, 0.58);
  out.roughness = clamp(0.76 * bed + 0.46 * goldRelief + rimGroove * 0.12, 0.44, 0.86);
  out.height = clamp(
    0.32 + goldRelief * 0.54 - rimGroove * 0.18 + (grain - 0.5) * 0.06,
    0.14,
    0.94,
  );
}

export function sampleSakuraBlossomCluster(
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  const clusters = voronoiCellPeriodic(u, v, 9, 0.82, 971.3);
  const petals = voronoiCellPeriodic(u + 0.13, v - 0.09, 17, 0.86, 991.7);
  const canopyMacro = fbmPeriodic(u, v, 4, 1009.3);

  const dome =
    smoothstep(0.55, 0.04, clusters.d1) * 0.68 + smoothstep(0.42, 0.02, petals.d1) * 0.32;
  const crown = clamp(dome * 0.72 + canopyMacro * 0.34, 0, 1);

  // Sunlit pastel shell-pink crowns -> rose midtones -> warm plum-magenta interior shadows.
  const shadowToMid = smoothstep(0.18, 0.58, crown);
  const midToCrown = smoothstep(0.56, 0.9, crown);
  const r = 150 + (232 - 150) * shadowToMid + (248 - 232) * midToCrown;
  const g = 76 + (146 - 76) * shadowToMid + (206 - 146) * midToCrown;
  const b = 106 + (176 - 106) * shadowToMid + (220 - 176) * midToCrown;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.0;
  out.roughness = clamp(0.89 - midToCrown * 0.14, 0.72, 0.92);
  out.height = clamp(0.18 + crown * 0.74, 0.18, 0.94);
}

function stepMask(value: number, threshold: number): number {
  return value >= threshold ? 1 : 0;
}
