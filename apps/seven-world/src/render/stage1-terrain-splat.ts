import type { QualityTier } from '@ure/core';
import { clamp, smoothstep } from '@ure/math';
import type {
  ForwardRenderer,
  TerrainSplatParamsOptions,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import { resolveGroundQualityBudget, type GroundQualityBudget } from './env-assets/env-asset-spec';
import { createRefactoredDualBiomeGroundAtlas } from './env-assets/ground-material-library';

/**
 * P0 Refactored dual-biome terrain splat builder:
 * Uses a single `4×2` atlas built from `ground-material-library.ts` (zero shader rewrites,
 * zero extra GPU texture bindings, quality-tier scaled resolution & POM budget):
 * - Biome A (Radiant, `alpha = 0`): `mossy-highland-turf`, `weathered-earth-gravel`, `ancient-ashlar-flagstone`, `riverbed-slate-shale`
 * - Biome B (Dire, `alpha = 1`):    `ashen-shale-ground`, `scorched-rust-earth`, `weathered-basalt-flagstone`, `riverbed-slate-shale`
 */

function hash2Int(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x: number, y: number, seed = 42): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2Int(xi, yi, seed);
  const b = hash2Int(xi + 1, yi, seed);
  const c = hash2Int(xi, yi + 1, seed);
  const d = hash2Int(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm2(x: number, y: number, seed = 42): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    sum += valueNoise2(x * freq, y * freq, seed + i * 29) * amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function computeApproxVoidDistance(map: CompiledMap, wx: number, wz: number): number {
  let nearDist = 9.0;
  const radii: readonly number[] = [1.4, 2.8, 4.4, 6.2, 8.2];
  for (let i = 0; i < radii.length; i++) {
    const r = radii[i] ?? 2;
    if (
      map.sampleAt(wx + r, wz).zone === 'void' ||
      map.sampleAt(wx - r, wz).zone === 'void' ||
      map.sampleAt(wx, wz + r).zone === 'void' ||
      map.sampleAt(wx, wz - r).zone === 'void'
    ) {
      nearDist = r;
      break;
    }
  }
  return nearDist;
}

function buildWeightAndBiomeMaps(
  map: CompiledMap,
  w = 768,
  h = 384,
): { weightMap: TextureDesc; biomeTint: TextureDesc } {
  const hm = map.heightmap;
  const worldW = (hm.widthSamples - 1) * hm.cellSizeX;
  const worldD = (hm.depthSamples - 1) * hm.cellSizeZ;
  const waterY = map.blueprint.waterLevel;
  const structures = map.blueprint.structures;

  const weightData = new Uint8Array(w * h * 4);
  const tintData = new Uint8Array(w * h * 4);

  for (let iy = 0; iy < h; iy++) {
    const v = iy / Math.max(1, h - 1);
    const wz = hm.originZ + v * worldD;
    const absZ = Math.abs(wz);
    for (let ix = 0; ix < w; ix++) {
      const u = ix / Math.max(1, w - 1);
      const wx = hm.originX + u * worldW;
      const wy = map.getHeightAt(wx, wz);
      const sample = map.sampleAt(wx, wz);
      const inBrush = map.getBrushAt(wx, wz) !== null;

      // Domain-warped organic noise breaks every straight corridor seam.
      const nA = fbm2(wx * 0.085, wz * 0.085, 11);
      const nB = fbm2(wx * 0.21 + 4.3, wz * 0.21 - 2.9, 29);
      const nMoss = fbm2(wx * 0.14 - 3.7, wz * 0.14 + 2.1, 61);
      const stoneEdgeWarp = absZ + (nA - 0.5) * 2.4 + (nB - 0.5) * 1.4;
      const biomeAlpha = smoothstep(-6.0, 6.0, wx + (nA - 0.5) * 4.5);
      const rimDist =
        sample.zone === 'void' ? 0 : computeApproxVoidDistance(map, wx, wz) + (nB - 0.5) * 1.4;

      let w0 = 0; // Radiant: mossy-highland-turf / Dire: ashen-shale-ground
      let w1 = 0; // Radiant: weathered-earth-gravel / Dire: scorched-rust-earth
      let w2 = 0; // Radiant: ancient-ashlar-flagstone / Dire: weathered-basalt-flagstone
      let w3 = 0; // Both: riverbed-slate-shale

      if (sample.zone === 'river') {
        w3 = 0.9 + nB * 0.1;
        w1 = 0.1 * (1 - nB);
        const bankCrawl = smoothstep(waterY - 0.32, waterY + 0.32, wy);
        w3 *= 1 - bankCrawl * 0.42;
        w0 += bankCrawl * 0.28;
        w1 += bankCrawl * 0.14;
      } else if (sample.zone === 'void') {
        // Neutral stone/shale weights prevent bilinear rim bleed from pulling river slate onto rims.
        w2 = 0.45;
        w0 = 0.55;
      } else if (sample.zone === 'bridge') {
        w2 = 0.9;
        w1 = 0.08 * nB;
        w0 = 0.04 * nMoss;
      } else if (biomeAlpha < 0.5) {
        // RADIANT (Iteration 02b): preserve P0 flagstones with dry center mortar & balanced olive moss ribbons.
        if (sample.zone === 'highground') {
          const rimCreep = 1 - smoothstep(0.6, 6.2, rimDist);
          const mossIsland = smoothstep(0.46, 0.78, nMoss) * 0.42;
          const inCentralWalkway = absZ < 3.6 && Math.abs(wx) > 102 && Math.abs(wx) < 132;
          const centerDust = (1 - smoothstep(1.5, 8.5, absZ)) * smoothstep(0.45, 0.85, nA);
          w0 = inCentralWalkway
            ? clamp(0.06 + smoothstep(0.56, 0.82, nMoss) * 0.18, 0.06, 0.24)
            : clamp(0.18 + rimCreep * 0.56 + mossIsland, 0.16, 0.84);
          w1 = clamp(centerDust * 0.15 + 0.09 + (rimCreep > 0.35 ? 0.08 : 0.0), 0.08, 0.28);
          w2 = clamp(0.9 - w0 * 0.6 - w1 * 0.32, 0.24, 0.88);
        } else if (sample.zone === 'ramp') {
          if (absZ > 6.5) {
            const riverNear = smoothstep(waterY + 0.72, waterY - 0.05, wy);
            w3 = riverNear * 0.94;
            w1 = (1 - w3) * 0.42;
            w0 = (1 - w3) * 0.58;
            w2 = 0;
          } else {
            const stairBand = 1 - smoothstep(4.2, 6.8, stoneEdgeWarp);
            w2 = lerp(0.28, 0.88, stairBand);
            w1 = lerp(0.28, 0.12, stairBand);
            w0 = lerp(0.44, 0.06, stairBand);
          }
        } else {
          // Wide ancient stone roadway: clean dry mortar center, organic mossy shoulders & rims
          const roadCore = 1 - smoothstep(5.8, 9.0, stoneEdgeWarp);
          const mossPatch = smoothstep(0.52, 0.8, nMoss);
          const shoulderMoss = smoothstep(3.4, 8.2, stoneEdgeWarp) * (0.3 + mossPatch * 0.66);
          const rimCreep = 1 - smoothstep(0.6, 5.4, rimDist);
          const centerGrit = (1 - smoothstep(0.8, 4.4, absZ)) * smoothstep(0.42, 0.82, nA) * 0.24;
          const inCenterLane = absZ < 3.2;
          w2 = clamp(roadCore * 0.94 - shoulderMoss * 0.22, 0.05, 0.94);
          w0 = inCenterLane
            ? clamp(
                0.06 + smoothstep(0.56, 0.82, nMoss) * 0.18 + (inBrush ? 0.16 : 0.0),
                0.06,
                0.24,
              )
            : clamp(
                0.14 +
                  (1 - roadCore) * 0.74 +
                  shoulderMoss * 0.46 +
                  rimCreep * 0.28 +
                  (inBrush ? 0.18 : 0.0),
                0.12,
                0.88,
              );
          w1 = clamp(
            centerGrit + smoothstep(5.4, 9.0, stoneEdgeWarp) * smoothstep(0.56, 0.82, nB) * 0.22,
            0.05,
            0.34,
          );
          const bankWet = smoothstep(waterY + 0.85, waterY, wy) * smoothstep(22, 14, Math.abs(wx));
          w3 = bankWet * 0.62;
        }
      } else {
        // DIRE: broad fractured basalt roadway with ash shale rim encroachment & scorched earth clearings.
        const dTower1 = Math.hypot(wx - 36, wz) + (nA - 0.5) * 4.2;
        const dTower2 = Math.hypot(wx - 70, wz) + (nA - 0.5) * 4.2;
        const dTower3 = Math.hypot(wx - 96, wz) + (nA - 0.5) * 4.2;
        const bonePit1 = Math.hypot(wx - 33, wz + 7.8) + (nB - 0.5) * 2.2;
        const bonePit2 = Math.hypot(wx - 33, wz - 7.8) + (nB - 0.5) * 2.2;
        const clearing = Math.max(
          1 - smoothstep(6.2, 11.4, dTower1),
          1 - smoothstep(6.2, 11.4, dTower2),
          1 - smoothstep(6.2, 11.4, dTower3),
          (1 - smoothstep(2.4, 5.2, bonePit1)) * 0.8,
          (1 - smoothstep(2.4, 5.2, bonePit2)) * 0.8,
        );

        if (sample.zone === 'highground') {
          const rimCreep = 1 - smoothstep(1.2, 6.2, rimDist);
          w2 = clamp(0.86 - rimCreep * 0.38 - clearing * 0.22, 0.42, 0.9);
          w1 = clamp(clearing * 0.56 + 0.1, 0.08, 0.64);
          w0 = clamp(0.14 + rimCreep * 0.44 + smoothstep(0.6, 0.9, nMoss) * 0.16, 0.08, 0.62);
        } else if (sample.zone === 'ramp') {
          if (absZ > 6.5) {
            const riverNear = smoothstep(waterY + 0.55, waterY - 0.18, wy);
            w3 = riverNear * 0.92;
            w1 = (1 - w3) * 0.42;
            w0 = (1 - w3) * 0.58;
            w2 = 0;
          } else {
            const stairBand = 1 - smoothstep(4.2, 6.8, stoneEdgeWarp);
            w2 = lerp(0.32, 0.86, stairBand);
            w1 = lerp(0.28, 0.12, stairBand);
            w0 = lerp(0.4, 0.06, stairBand);
          }
        } else {
          const roadCore = 1 - smoothstep(5.8, 9.0, stoneEdgeWarp);
          w2 = clamp(roadCore * (1 - clearing * 0.34) * 0.92, 0.06, 0.92);
          w1 = clamp(clearing * 0.64 + smoothstep(0.55, 0.85, nA) * 0.2, 0.06, 0.72);
          w0 = clamp(
            (1 - roadCore) * 0.82 + smoothstep(4.6, 8.8, stoneEdgeWarp) * nMoss * 0.34,
            0.06,
            0.88,
          );
          const bankWet = smoothstep(waterY + 0.85, waterY, wy) * smoothstep(22, 14, Math.abs(wx));
          w3 = bankWet * 0.65;
        }
      }

      // Feather damp earth / root-soil organically into outermost noise-warped rim meeting cliff brow.
      const rimWarp = rimDist + (nA - 0.5) * 1.45 + (nB - 0.5) * 0.65;
      if (sample.zone !== 'river' && sample.zone !== 'bridge' && sample.zone !== 'void') {
        if (rimWarp < 2.8) {
          const edgeSoil = (1 - smoothstep(0.25, 2.8, rimWarp)) * (0.5 + nB * 0.34);
          w1 += edgeSoil * 0.62;
          w0 += edgeSoil * 0.68;
          w2 *= 1 - Math.min(0.62, edgeSoil * 0.72);
        }
      }

      const sum = Math.max(1e-4, w0 + w1 + w2 + w3);
      const o = (iy * w + ix) * 4;
      weightData[o] = Math.round((w0 / sum) * 255);
      weightData[o + 1] = Math.round((w1 / sum) * 255);
      weightData[o + 2] = Math.round((w2 / sum) * 255);
      weightData[o + 3] = Math.round((w3 / sum) * 255);

      // Architectural contact AO & natural mineral weathering centered cleanly at 128 (= 1.0x)
      let aoMul = 1.0;
      if (sample.zone !== 'void' && sample.zone !== 'river') {
        for (let sIdx = 0; sIdx < structures.length; sIdx++) {
          const st = structures[sIdx];
          if (!st) continue;
          const dist = Math.hypot(wx - st.x, wz - st.z);
          if (dist < st.radius + 1.8) {
            const k = smoothstep(st.radius * 0.65, st.radius + 1.8, dist);
            aoMul = Math.min(aoMul, 0.76 + 0.24 * k);
          }
        }
        if (Math.abs(wx) <= 15.2 && absZ >= 4.4 && absZ <= 5.45) {
          const pDist = Math.abs(absZ - 5.15);
          aoMul = Math.min(aoMul, 0.82 + 0.18 * smoothstep(0.15, 0.65, pDist));
        }
        if (rimWarp < 2.5) {
          aoMul *= 0.8 + 0.2 * smoothstep(0.0, 2.5, rimWarp);
        }
      }

      const macroVar = 0.92 + nB * 0.16;
      const mineralShift = (nMoss - 0.5) * 14;
      const brushDark = inBrush ? 0.86 : 1.0;
      let tr = lerp(128 + mineralShift * 0.5, 124, biomeAlpha);
      let tg = lerp(129 + mineralShift * 0.2, 126, biomeAlpha);
      let tb = lerp(126 - mineralShift * 0.45, 130, biomeAlpha);
      if (sample.zone === 'river') {
        const depthT = smoothstep(waterY, waterY - 1.35, wy);
        tr = lerp(112, 96, depthT);
        tg = lerp(120, 108, depthT);
        tb = lerp(114, 102, depthT);
      } else if (Math.abs(wx) < 21 && absZ > 6.2) {
        const bankShade = smoothstep(waterY + 1.15, waterY - 0.1, wy);
        tr = lerp(tr, tr * 0.84, bankShade);
        tg = lerp(tg, tg * 0.9, bankShade);
        tb = lerp(tb, tb * 0.88, bankShade);
      }
      const shadeMul = macroVar * brushDark * aoMul;
      tintData[o] = Math.round(clamp(tr * shadeMul, 40, 210));
      tintData[o + 1] = Math.round(clamp(tg * shadeMul, 40, 210));
      tintData[o + 2] = Math.round(clamp(tb * shadeMul, 40, 210));
      tintData[o + 3] = Math.round(biomeAlpha * 255);
    }
  }

  return {
    weightMap: {
      id: 'sw.p0.terrain.weights',
      width: w,
      height: h,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear',
      magFilter: 'linear',
      generateMipmaps: false,
      data: weightData,
    },
    biomeTint: {
      id: 'sw.p0.terrain.biomeTint',
      width: w,
      height: h,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: tintData,
    },
  };
}

export interface Stage1TerrainSplatBundle {
  readonly biomeTint: TextureHandle;
  readonly params: TerrainSplatParamsOptions;
}

export interface PrebakedGroundAtlasBuffers {
  readonly width: number;
  readonly height: number;
  readonly albedoData: Uint8Array;
  readonly nhData: Uint8Array;
}

export interface Stage1TerrainSplatOptions {
  readonly budgetOverride?: GroundQualityBudget;
  readonly prebakedAtlas?: PrebakedGroundAtlasBuffers;
}

export function buildStage1TerrainSplat(
  renderer: ForwardRenderer,
  map: CompiledMap,
  qualityTier: QualityTier = 'balanced',
  options?: Stage1TerrainSplatOptions,
): Stage1TerrainSplatBundle {
  const budget = options?.budgetOverride ?? resolveGroundQualityBudget(qualityTier);
  const maps = buildWeightAndBiomeMaps(map, budget.weightMapWidth, budget.weightMapHeight);

  // Shaders sample `albedoAtlas` with explicit `srgbToLinear`, so upload as linear.
  let albedoTex: TextureHandle;
  let nhTex: TextureHandle;
  if (options?.prebakedAtlas) {
    const pb = options.prebakedAtlas;
    albedoTex = renderer.uploadTexture({
      id: 'sw.p0.ground:dual-albedo-atlas',
      width: pb.width,
      height: pb.height,
      format: 'rgba8',
      colorSpace: 'linear',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: budget.maxAnisotropy,
      data: pb.albedoData,
    });
    nhTex = renderer.uploadTexture({
      id: 'sw.p0.ground:dual-normal-height-atlas',
      width: pb.width,
      height: pb.height,
      format: 'rgba8',
      colorSpace: 'linear',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: budget.maxAnisotropy,
      data: pb.nhData,
    });
  } else {
    const atlas = createRefactoredDualBiomeGroundAtlas(
      'sw.p0.ground',
      budget.atlasTileSize,
      budget.maxAnisotropy,
    );
    albedoTex = renderer.uploadTexture({ ...atlas.albedoAtlas, colorSpace: 'linear' });
    nhTex = renderer.uploadTexture({ ...atlas.normalHeightAtlas, colorSpace: 'linear' });
  }
  const weightTex = renderer.uploadTexture(maps.weightMap);
  const biomeTint = renderer.uploadTexture(maps.biomeTint);

  const hm = map.heightmap;
  const worldW = (hm.widthSamples - 1) * hm.cellSizeX;
  const worldD = (hm.depthSamples - 1) * hm.cellSizeZ;
  const aspectX = Math.max(0.5, worldW / Math.max(1, worldD));

  return {
    biomeTint,
    params: {
      weightMap: weightTex,
      albedoAtlas: albedoTex,
      normalHeightAtlas: nhTex,
      layerTileScales: [16, 14, 12, 12],
      layerTileAspect: [aspectX, 1.0],
      layerPomWeights: [0.0, 0.14, 0.72, 0.72],
      layerNormalScales: [1.0, 1.15, 1.45, 1.65],
      heightBlendContrast: 0.24,
      triplanarCliffLayer: 2,
      triplanarScale: 0.34,
      cliffSlopeRange: [0.64, 0.86],
      macroVariationStrength: 0.18,
      macroScale: 0.048,
      biomeTintStrength: 0.48,
      pomScale: budget.pomScale * 0.58,
      pomSteps: budget.pomSteps,
      pomSelfShadow: 0.42,
      pomCavity: 0.2,
      shoreWetLevel: map.blueprint.waterLevel,
      shoreWetBandHeight: 0.68,
      shoreWetStrength: 0.88,
      dualBiome: true,
    },
  };
}
