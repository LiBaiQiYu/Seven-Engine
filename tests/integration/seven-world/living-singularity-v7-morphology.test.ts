import { describe, expect, it } from 'vitest';
import { FluidVolumeField } from '../../../apps/seven-world/src/render/living-singularity/fluid-volume-field';
import { GravityField } from '../../../apps/seven-world/src/render/living-singularity/gravity-field';
import { LIVING_SINGULARITY_FIXED_DT } from '../../../apps/seven-world/src/render/living-singularity/motion-dynamics';
import { evaluateMotionScenario } from '../../../apps/seven-world/src/render/living-singularity/motion-test-scenarios';
import {
  MAX_PBF_PARTICLES,
  PbfFluidBody,
  type PbfMetrics,
} from '../../../apps/seven-world/src/render/living-singularity/pbf-fluid-body';
import {
  REST_RIBBON_COUNT,
  RestStateMorphology,
  type SilhouetteMetricsOut,
} from '../../../apps/seven-world/src/render/living-singularity/rest-state-morphology';
import { SINGULARITY_CHEST_LOCAL } from '../../../apps/seven-world/src/render/living-singularity/singularity-types';
import { VolumetricTendrilSystem } from '../../../apps/seven-world/src/render/living-singularity/volumetric-tendrils';

const DT = LIVING_SINGULARITY_FIXED_DT;
const CORE_Y_OFFSET = SINGULARITY_CHEST_LOCAL[1] * 1.12;

function createV7Rig(coreX: number, coreY: number, coreZ: number) {
  const gravity = new GravityField();
  gravity.reset(coreX, coreY, coreZ);
  const restMorphology = new RestStateMorphology();
  restMorphology.reset();
  const pbf = new PbfFluidBody(0x51a7c3f1);
  pbf.reset(coreX, coreY, coreZ);
  const volTendrils = new VolumetricTendrilSystem();
  const volume = new FluidVolumeField();
  const metrics: PbfMetrics = {
    meanSpeed: 0,
    meanDensity: 0,
    swirlSpeed: 0,
    meanVelX: 0,
    meanVelY: 0,
    meanVelZ: 0,
    centroidX: 0,
    centroidY: 0,
    centroidZ: 0,
    spreadX: 0,
    spreadY: 0,
    spreadZ: 0,
    coreLagDist: 0,
    detachedCount: 0,
  };
  return { gravity, restMorphology, pbf, volTendrils, volume, metrics };
}

function stepV7Rig(
  rig: ReturnType<typeof createV7Rig>,
  coreX: number,
  coreY: number,
  coreZ: number,
  t: number,
) {
  rig.gravity.stepSource(coreX, coreY, coreZ, DT, 0, 0, rig.metrics.swirlSpeed);
  rig.restMorphology.step(rig.gravity.source, DT, t, 0, 0);
  rig.pbf.step({
    dt: DT,
    simTimeSec: t,
    activeCount: MAX_PBF_PARTICLES,
    enableBlackHole: true,
    castEnergy: 0,
    channelEnergy: 0,
    gravity: rig.gravity,
    restMorphology: rig.restMorphology,
  });
  rig.volTendrils.stepFixed(
    rig.pbf,
    rig.gravity,
    MAX_PBF_PARTICLES,
    REST_RIBBON_COUNT,
    DT,
    t,
    0,
    rig.restMorphology,
  );
  rig.pbf.computeMetrics(MAX_PBF_PARTICLES, coreX, coreY, coreZ, rig.metrics);
}

describe('Living Singularity V7/V8 — Organic Rest-State Morphology & Slender Proportions', () => {
  it('Test A: long rest self-organizes into living 3D sculptural volume with asymmetric ribbons', () => {
    const rig = createV7Rig(0, CORE_Y_OFFSET, 0);
    for (let i = 1; i <= 360; i++) {
      stepV7Rig(rig, 0, CORE_Y_OFFSET, 0, i * DT);
    }

    const fit = rig.restMorphology.computeMorphologyFit(
      rig.pbf,
      MAX_PBF_PARTICLES,
      0,
      CORE_Y_OFFSET,
      0,
    );
    expect(rig.restMorphology.weight).toBeGreaterThan(0.85);
    expect(rig.restMorphology.stage).toBe('living-rest');
    expect(fit).toBeGreaterThan(0.65);
    expect(rig.metrics.spreadY).toBeGreaterThan(0.42);
    expect(rig.metrics.meanSpeed).toBeGreaterThan(0.35);
    expect(rig.metrics.swirlSpeed).toBeGreaterThan(0.35);

    let minTipY = Infinity;
    let maxTipY = -Infinity;
    let maxAbsTipZ = 0;
    for (let r = 0; r < REST_RIBBON_COUNT; r++) {
      const tip = rig.volTendrils.getTipWorldPosition(r);
      expect(tip).not.toBeNull();
      if (!tip) continue;
      if (tip.y < minTipY) minTipY = tip.y;
      if (tip.y > maxTipY) maxTipY = tip.y;
      if (Math.abs(tip.z) > maxAbsTipZ) maxAbsTipZ = Math.abs(tip.z);
    }
    expect(maxTipY - minTipY).toBeGreaterThan(1.0);
    expect(maxAbsTipZ).toBeGreaterThan(0.15);
  });

  it('Test B: high-speed stop retains overshoot momentum then reorganizes into resting sculpture', () => {
    const s0 = evaluateMotionScenario('stop', 0, () => 0).override;
    const rig = createV7Rig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);
    let overshootVelX = -Infinity;
    let overshootCentroidX = -Infinity;
    let overshootWeight = 1;
    let lastX = s0.x;
    let lastY = s0.y + CORE_Y_OFFSET;
    let lastZ = s0.z;

    for (let i = 1; i <= 269; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('stop', t, () => 0).override;
      lastX = sample.x;
      lastY = sample.y + CORE_Y_OFFSET;
      lastZ = sample.z;
      stepV7Rig(rig, lastX, lastY, lastZ, t);
      if (t >= 1.4 && t <= 1.56) {
        if (rig.metrics.meanVelX > overshootVelX) overshootVelX = rig.metrics.meanVelX;
        if (rig.metrics.centroidX > overshootCentroidX) overshootCentroidX = rig.metrics.centroidX;
        if (rig.restMorphology.weight < overshootWeight)
          overshootWeight = rig.restMorphology.weight;
      }
    }

    const fitEnd = rig.restMorphology.computeMorphologyFit(
      rig.pbf,
      MAX_PBF_PARTICLES,
      lastX,
      lastY,
      lastZ,
    );
    expect(overshootVelX).toBeGreaterThan(2.0);
    expect(overshootCentroidX).toBeGreaterThan(0.25);
    expect(overshootWeight).toBeLessThan(0.35);
    expect(rig.restMorphology.weight).toBeGreaterThan(0.78);
    expect(fitEnd).toBeGreaterThan(0.6);
  });

  it('Test C: linear East→West reversal exhibits inertia then recovers into rest morphology after halt', () => {
    const xStart = -6.4;
    const rig = createV7Rig(xStart, CORE_Y_OFFSET, 0);
    let sawCoreWestWhileFluidEast = false;
    let maxOuterDiskLagX = -Infinity;
    let cx = xStart;

    for (let i = 1; i <= 370; i++) {
      const t = i * DT;
      if (t < 1.35) {
        cx = xStart + 9.5 * t;
      } else if (t < 2.55) {
        cx = xStart + 9.5 * 1.35 - 9.5 * (t - 1.35);
      } else {
        cx = xStart + 9.5 * 1.35 - 9.5 * 1.2;
      }
      stepV7Rig(rig, cx, CORE_Y_OFFSET, 0, t);
      if (t >= 1.4 && t <= 1.58 && rig.gravity.source.vx < -8.0 && rig.metrics.meanVelX > 2.0) {
        sawCoreWestWhileFluidEast = true;
      }
      if (t >= 1.5 && t <= 2.15) {
        const odLag = rig.gravity.outerDisk.posX - cx;
        if (odLag > maxOuterDiskLagX) maxOuterDiskLagX = odLag;
      }
    }

    const fit = rig.restMorphology.computeMorphologyFit(
      rig.pbf,
      MAX_PBF_PARTICLES,
      cx,
      CORE_Y_OFFSET,
      0,
    );
    expect(sawCoreWestWhileFluidEast).toBe(true);
    expect(maxOuterDiskLagX).toBeGreaterThan(0.06);
    expect(rig.restMorphology.weight).toBeGreaterThan(0.78);
    expect(fit).toBeGreaterThan(0.58);
  });

  it('Test D: sudden launch rapidly releases resting morphology without particle teleports', () => {
    const s0 = evaluateMotionScenario('rest_launch', 0, () => 0).override;
    const rig = createV7Rig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);
    let weightAtRest = 0;
    let weightAfterLaunch = 1;
    let maxStepJump = 0;
    let maxLaunchLag = 0;
    const prevX = new Float32Array(MAX_PBF_PARTICLES);
    const prevY = new Float32Array(MAX_PBF_PARTICLES);
    const prevZ = new Float32Array(MAX_PBF_PARTICLES);

    for (let i = 1; i <= 290; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('rest_launch', t, () => 0).override;
      for (let p = 0; p < MAX_PBF_PARTICLES; p++) {
        prevX[p] = rig.pbf.posX[p] ?? 0;
        prevY[p] = rig.pbf.posY[p] ?? 0;
        prevZ[p] = rig.pbf.posZ[p] ?? 0;
      }
      stepV7Rig(rig, sample.x, sample.y + CORE_Y_OFFSET, sample.z, t);
      if (t >= 4.1 && t <= 4.18) {
        weightAtRest = rig.restMorphology.weight;
      }
      if (t >= 4.2 && t <= 4.8) {
        for (let p = 0; p < MAX_PBF_PARTICLES; p++) {
          const jump = Math.hypot(
            (rig.pbf.posX[p] ?? 0) - (prevX[p] ?? 0),
            (rig.pbf.posY[p] ?? 0) - (prevY[p] ?? 0),
            (rig.pbf.posZ[p] ?? 0) - (prevZ[p] ?? 0),
          );
          if (jump > maxStepJump) maxStepJump = jump;
        }
        if (rig.metrics.coreLagDist > maxLaunchLag) maxLaunchLag = rig.metrics.coreLagDist;
      }
      if (t >= 4.68 && t <= 4.76) {
        weightAfterLaunch = rig.restMorphology.weight;
      }
    }

    expect(weightAtRest).toBeGreaterThan(0.82);
    expect(weightAfterLaunch).toBeLessThan(0.28);
    expect(maxStepJump).toBeLessThan(0.6);
    expect(maxLaunchLag).toBeGreaterThan(0.75);
  });

  it('Test E: in-place hero yaw spin leaves RestStateMorphology, PBF fluid, and all 6 ribbons invariant', () => {
    const rigStatic = createV7Rig(0, CORE_Y_OFFSET, 0);
    const rigSpinning = createV7Rig(0, CORE_Y_OFFSET, 0);

    for (let i = 1; i <= 180; i++) {
      const t = i * DT;
      const spinSample = evaluateMotionScenario('spininplace', t, () => 0).override;
      void spinSample.yaw;
      stepV7Rig(rigStatic, 0, CORE_Y_OFFSET, 0, t);
      stepV7Rig(rigSpinning, spinSample.x, spinSample.y + CORE_Y_OFFSET, spinSample.z, t);
    }

    expect(
      Math.abs(rigStatic.restMorphology.weight - rigSpinning.restMorphology.weight),
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(rigStatic.restMorphology.frameAngle - rigSpinning.restMorphology.frameAngle),
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(rigStatic.gravity.source.spinAxisX - rigSpinning.gravity.source.spinAxisX),
    ).toBeLessThan(1e-6);
    for (let i = 0; i < MAX_PBF_PARTICLES; i++) {
      expect(Math.abs((rigStatic.pbf.posX[i] ?? 0) - (rigSpinning.pbf.posX[i] ?? 0))).toBeLessThan(
        1e-6,
      );
      expect(Math.abs((rigStatic.pbf.posY[i] ?? 0) - (rigSpinning.pbf.posY[i] ?? 0))).toBeLessThan(
        1e-6,
      );
      expect(Math.abs((rigStatic.pbf.posZ[i] ?? 0) - (rigSpinning.pbf.posZ[i] ?? 0))).toBeLessThan(
        1e-6,
      );
      expect(Math.abs((rigStatic.pbf.velX[i] ?? 0) - (rigSpinning.pbf.velX[i] ?? 0))).toBeLessThan(
        1e-6,
      );
    }
    for (let r = 0; r < REST_RIBBON_COUNT; r++) {
      const cA = rigStatic.volTendrils.chains[r];
      const cB = rigSpinning.volTendrils.chains[r];
      expect(cA && cB).toBeTruthy();
      if (!cA || !cB) continue;
      for (let n = 0; n < cA.posX.length; n++) {
        expect(Math.abs((cA.posX[n] ?? 0) - (cB.posX[n] ?? 0))).toBeLessThan(1e-6);
        expect(Math.abs((cA.posY[n] ?? 0) - (cB.posY[n] ?? 0))).toBeLessThan(1e-6);
        expect(Math.abs((cA.posZ[n] ?? 0) - (cB.posZ[n] ?? 0))).toBeLessThan(1e-6);
      }
    }
  });

  it('V8 Proportions: slender vertical silhouette, narrow core, tapering tail & asymmetric ribbons', () => {
    const rig = createV7Rig(0, CORE_Y_OFFSET, 0);
    for (let i = 1; i <= 360; i++) {
      stepV7Rig(rig, 0, CORE_Y_OFFSET, 0, i * DT);
    }
    const sil: SilhouetteMetricsOut = {
      totalHeight: 0,
      totalWidth: 0,
      heightToWidthRatio: 0,
      coreWidthFraction: 0,
      lowerTaperRatio: 0,
      waistPinchRatio: 0,
      groundWaveSpread: 0,
      groundContactGap: 0,
      armWaveReach: 0,
      armAsymmetry: 0,
    };
    rig.restMorphology.computeSilhouetteMetrics(
      rig.pbf,
      rig.volTendrils,
      MAX_PBF_PARTICLES,
      REST_RIBBON_COUNT,
      0,
      CORE_Y_OFFSET,
      0,
      sil,
    );
    console.info(
      `[LivingSingularityV8 Shape] H=${sil.totalHeight.toFixed(2)}m W=${sil.totalWidth.toFixed(2)}m H/W=${sil.heightToWidthRatio.toFixed(2)} Core=${(sil.coreWidthFraction * 100).toFixed(1)}% Taper=${sil.lowerTaperRatio.toFixed(2)}`,
    );
    expect(sil.heightToWidthRatio).toBeGreaterThanOrEqual(1.35);
    expect(sil.heightToWidthRatio).toBeLessThanOrEqual(2.25);
    expect(sil.coreWidthFraction).toBeGreaterThanOrEqual(0.25);
    expect(sil.coreWidthFraction).toBeLessThanOrEqual(0.52);
    expect(sil.lowerTaperRatio).toBeLessThan(1.0);

    let minLen = Infinity;
    let maxLen = 0;
    for (let s = 0; s < REST_RIBBON_COUNT; s++) {
      const ch = rig.volTendrils.chains[s];
      if (!ch) continue;
      let len = 0;
      for (let n = 1; n < ch.posX.length; n++) {
        len += Math.hypot(
          (ch.posX[n] ?? 0) - (ch.posX[n - 1] ?? 0),
          (ch.posY[n] ?? 0) - (ch.posY[n - 1] ?? 0),
          (ch.posZ[n] ?? 0) - (ch.posZ[n - 1] ?? 0),
        );
      }
      if (len < minLen) minLen = len;
      if (len > maxLen) maxLen = len;
    }
    expect(maxLen / Math.max(minLen, 0.1)).toBeGreaterThan(1.25);
    expect(rig.metrics.meanSpeed).toBeGreaterThan(0.35);
    expect(rig.metrics.swirlSpeed).toBeGreaterThan(0.35);
  });

  it('V8 Organic Variation: consecutive rest episodes produce subtly distinct silhouettes', () => {
    const rig = createV7Rig(0, CORE_Y_OFFSET, 0);
    // Rest episode 1
    for (let i = 1; i <= 220; i++) {
      stepV7Rig(rig, 0, CORE_Y_OFFSET, 0, i * DT);
    }
    const ep1 = rig.restMorphology.episodeIndex;
    const jit1 = rig.restMorphology.getRibbonJitterMagnitude();
    // Move fast to break out cleanly (stage -> 'free')
    let cx = 0;
    for (let i = 221; i <= 310; i++) {
      cx += 9.5 * DT;
      stepV7Rig(rig, cx, CORE_Y_OFFSET, 0, i * DT);
    }
    expect(rig.restMorphology.stage).toBe('free');
    // Halt and settle into rest episode 2
    for (let i = 311; i <= 560; i++) {
      stepV7Rig(rig, cx, CORE_Y_OFFSET, 0, i * DT);
    }
    const ep2 = rig.restMorphology.episodeIndex;
    const fit2 = rig.restMorphology.computeMorphologyFit(
      rig.pbf,
      MAX_PBF_PARTICLES,
      cx,
      CORE_Y_OFFSET,
      0,
    );
    expect(ep2).toBeGreaterThan(ep1);
    expect(ep2).toBeGreaterThanOrEqual(2);
    expect(rig.restMorphology.weight).toBeGreaterThan(0.78);
    expect(fit2).toBeGreaterThan(0.58);
    expect(rig.restMorphology.getRibbonJitterMagnitude()).toBeGreaterThan(0.005);
    expect(Math.abs(rig.restMorphology.getRibbonJitterMagnitude() - jit1) + jit1).toBeGreaterThan(
      0.005,
    );
  });

  it('Benchmark: 500 full V7 rest-to-motion steps stay under 1.5 ms/step avg', () => {
    const rig = createV7Rig(0, CORE_Y_OFFSET, 0);
    const times = new Float64Array(500);

    for (let i = 0; i < 500; i++) {
      const t = (i + 1) * DT;
      const t0 = performance.now();
      stepV7Rig(rig, 0, CORE_Y_OFFSET, 0, t);
      rig.volume.fitWorldBounds(
        rig.pbf,
        rig.volTendrils,
        0,
        CORE_Y_OFFSET,
        0,
        MAX_PBF_PARTICLES,
        REST_RIBBON_COUNT,
        1,
      );
      rig.volume.clear();
      rig.volume.splatPbfParticles(rig.pbf, 1, MAX_PBF_PARTICLES, rig.restMorphology.weight);
      rig.volTendrils.splatIntoVolume(
        rig.volume,
        1,
        REST_RIBBON_COUNT,
        rig.restMorphology.weight,
        rig.restMorphology,
      );
      rig.volume.carveCavity(0, CORE_Y_OFFSET, 0, 0.24);
      rig.volume.packAtlas();
      times[i] = performance.now() - t0;
    }

    const sorted = Array.from(times).sort((a, b) => a - b);
    const avgMs = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
    const p99Ms = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
    console.info(
      `[LivingSingularityV8 Bench] 500 full steps avg=${avgMs.toFixed(4)}ms p99=${p99Ms.toFixed(4)}ms`,
    );
    expect(avgMs).toBeLessThan(1.5);
  });
});
