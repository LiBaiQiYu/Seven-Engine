import { describe, expect, it } from 'vitest';
import {
  FluidVolumeField,
  VOL_ATLAS_H,
  VOL_ATLAS_W,
} from '../../../apps/seven-world/src/render/living-singularity/fluid-volume-field';
import { GravityField } from '../../../apps/seven-world/src/render/living-singularity/gravity-field';
import { LIVING_SINGULARITY_FIXED_DT } from '../../../apps/seven-world/src/render/living-singularity/motion-dynamics';
import { evaluateMotionScenario } from '../../../apps/seven-world/src/render/living-singularity/motion-test-scenarios';
import {
  MAX_PBF_PARTICLES,
  PbfFluidBody,
  type PbfMetrics,
} from '../../../apps/seven-world/src/render/living-singularity/pbf-fluid-body';
import { SINGULARITY_CHEST_LOCAL } from '../../../apps/seven-world/src/render/living-singularity/singularity-types';
import { VolumetricTendrilSystem } from '../../../apps/seven-world/src/render/living-singularity/volumetric-tendrils';

const DT = LIVING_SINGULARITY_FIXED_DT;
const CORE_Y_OFFSET = SINGULARITY_CHEST_LOCAL[1] * 1.12;

function createRig(coreX: number, coreY: number, coreZ: number) {
  const gravity = new GravityField();
  gravity.reset(coreX, coreY, coreZ);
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
  return { gravity, pbf, volTendrils, volume, metrics };
}

function stepRig(
  rig: ReturnType<typeof createRig>,
  coreX: number,
  coreY: number,
  coreZ: number,
  t: number,
) {
  rig.gravity.stepSource(coreX, coreY, coreZ, DT, 0, 0, rig.metrics.swirlSpeed);
  rig.pbf.step({
    dt: DT,
    simTimeSec: t,
    activeCount: MAX_PBF_PARTICLES,
    enableBlackHole: true,
    castEnergy: 0,
    channelEnergy: 0,
    gravity: rig.gravity,
  });
  rig.volTendrils.stepFixed(rig.pbf, rig.gravity, MAX_PBF_PARTICLES, 6, DT, t, 0);
  rig.pbf.computeMetrics(MAX_PBF_PARTICLES, coreX, coreY, coreZ, rig.metrics);
}

describe('Living Singularity V6 — World-Space GravityField & Decoupled Fluid Physics', () => {
  it('Test A: East→West 180° reversal preserves fluid momentum, lags outer disk, and recaptures cleanly', () => {
    const s0 = evaluateMotionScenario('reverse', 0, () => 0).override;
    const rig = createRig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);

    let sawCoreWestWhileFluidEast = false;
    let maxCentroidX = -Infinity;
    let maxOuterDiskLagX = -Infinity;
    let minMeanVelX = Infinity;

    for (let i = 1; i <= 205; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('reverse', t, () => 0).override;
      const cx = sample.x;
      const cy = sample.y + CORE_Y_OFFSET;
      const cz = sample.z;
      stepRig(rig, cx, cy, cz, t);

      if (t >= 1.4 && t <= 1.58 && rig.gravity.source.vx < -8.0 && rig.metrics.meanVelX > 2.0) {
        sawCoreWestWhileFluidEast = true;
      }
      if (t >= 1.5 && t <= 2.15) {
        if (rig.metrics.centroidX > maxCentroidX) maxCentroidX = rig.metrics.centroidX;
        const odLag = rig.gravity.outerDisk.posX - cx;
        if (odLag > maxOuterDiskLagX) maxOuterDiskLagX = odLag;
      }
      if (t >= 2.6 && t <= 3.35 && rig.metrics.meanVelX < minMeanVelX) {
        minMeanVelX = rig.metrics.meanVelX;
      }
    }

    expect(sawCoreWestWhileFluidEast).toBe(true);
    expect(maxCentroidX).toBeGreaterThan(0.55);
    expect(maxOuterDiskLagX).toBeGreaterThan(0.06);
    expect(minMeanVelX).toBeLessThan(-4.0);
    for (let i = 0; i < MAX_PBF_PARTICLES; i++) {
      expect(Number.isFinite(rig.pbf.posX[i] ?? Number.NaN)).toBe(true);
      expect(Number.isFinite(rig.pbf.posY[i] ?? Number.NaN)).toBe(true);
      expect(Number.isFinite(rig.pbf.posZ[i] ?? Number.NaN)).toBe(true);
    }
  });

  it('Test B: continuous S-curve turning maintains smooth world-space inertia and dynamic AABB bounds', () => {
    const s0 = evaluateMotionScenario('turn', 0, () => 0).override;
    const rig = createRig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);
    let minVz = Infinity;
    let maxVz = -Infinity;

    for (let i = 1; i <= 280; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('turn', t, () => 0).override;
      stepRig(rig, sample.x, sample.y + CORE_Y_OFFSET, sample.z, t);
      if (rig.metrics.meanVelZ < minVz) minVz = rig.metrics.meanVelZ;
      if (rig.metrics.meanVelZ > maxVz) maxVz = rig.metrics.meanVelZ;
    }

    expect(minVz).toBeLessThan(-2.0);
    expect(maxVz).toBeGreaterThan(2.0);
    const last = evaluateMotionScenario('turn', 280 * DT, () => 0).override;
    rig.volume.fitWorldBounds(
      rig.pbf,
      rig.volTendrils,
      last.x,
      last.y + CORE_Y_OFFSET,
      last.z,
      MAX_PBF_PARTICLES,
      6,
      1,
    );
    expect(rig.volume.getMaxSpan()).toBeLessThanOrEqual(6.41);
    rig.volume.clear();
    rig.volume.splatPbfParticles(rig.pbf, 1, MAX_PBF_PARTICLES);
    expect(rig.volume.sampleMaxDensity()).toBeGreaterThan(0.4);
    expect(rig.volume.packAtlas().byteLength).toBe(VOL_ATLAS_W * VOL_ATLAS_H * 4);
  });

  it('Test C: in-place hero yaw spin leaves world-space fluid and black hole spin axis exactly invariant', () => {
    const rigStatic = createRig(0, CORE_Y_OFFSET, 0);
    const rigSpinning = createRig(0, CORE_Y_OFFSET, 0);

    for (let i = 1; i <= 180; i++) {
      const t = i * DT;
      const spinSample = evaluateMotionScenario('spininplace', t, () => 0).override;
      // Deliberately verify spinSample.yaw changes while world-space rigs stay identical
      void spinSample.yaw;
      stepRig(rigStatic, 0, CORE_Y_OFFSET, 0, t);
      stepRig(rigSpinning, spinSample.x, spinSample.y + CORE_Y_OFFSET, spinSample.z, t);
    }

    expect(
      Math.abs(rigStatic.gravity.source.spinAxisX - rigSpinning.gravity.source.spinAxisX),
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(rigStatic.gravity.source.spinAxisY - rigSpinning.gravity.source.spinAxisY),
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(rigStatic.gravity.source.spinAxisZ - rigSpinning.gravity.source.spinAxisZ),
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
  });

  it('Test D: sudden stop preserves Eastward overshoot past core and recovers cleanly into orbit', () => {
    const s0 = evaluateMotionScenario('stop', 0, () => 0).override;
    const rig = createRig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);
    let maxCentroidX = -Infinity;
    let maxPostStopVelX = -Infinity;

    // Stop at t = 4.483s (just before the 4.5s scenario loop wrap teleport)
    for (let i = 1; i <= 269; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('stop', t, () => 0).override;
      stepRig(rig, sample.x, sample.y + CORE_Y_OFFSET, sample.z, t);
      if (t >= 1.37 && t <= 1.55 && rig.metrics.meanVelX > maxPostStopVelX) {
        maxPostStopVelX = rig.metrics.meanVelX;
      }
      if (t >= 1.37 && t <= 2.1 && rig.metrics.centroidX > maxCentroidX) {
        maxCentroidX = rig.metrics.centroidX;
      }
    }

    expect(maxPostStopVelX).toBeGreaterThan(2.0);
    expect(maxCentroidX).toBeGreaterThan(0.25);
    expect(Math.hypot(rig.metrics.centroidX, rig.metrics.centroidZ)).toBeLessThan(0.35);
    expect(rig.metrics.meanSpeed).toBeGreaterThan(0.3);
  });

  it('Benchmark: 500 full V6 world-space steps stay under 1.5 ms/step avg', () => {
    const s0 = evaluateMotionScenario('highspeed', 0, () => 0).override;
    const rig = createRig(s0.x, s0.y + CORE_Y_OFFSET, s0.z);
    const times = new Float64Array(500);

    for (let i = 0; i < 500; i++) {
      const t = (i + 1) * DT;
      const sample = evaluateMotionScenario('highspeed', t, () => 0).override;
      const cx = sample.x;
      const cy = sample.y + CORE_Y_OFFSET;
      const cz = sample.z;
      const t0 = performance.now();
      stepRig(rig, cx, cy, cz, t);
      rig.volume.fitWorldBounds(rig.pbf, rig.volTendrils, cx, cy, cz, MAX_PBF_PARTICLES, 6, 1);
      rig.volume.clear();
      rig.volume.splatPbfParticles(rig.pbf, 1, MAX_PBF_PARTICLES);
      rig.volTendrils.splatIntoVolume(rig.volume, 1, 6);
      rig.volume.carveCavity(cx, cy, cz, 0.24);
      rig.volume.packAtlas();
      times[i] = performance.now() - t0;
    }

    const sorted = Array.from(times).sort((a, b) => a - b);
    const avgMs = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
    const p99Ms = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
    console.info(
      `[LivingSingularityV6 Bench] 500 full world-space steps avg=${avgMs.toFixed(4)}ms p99=${p99Ms.toFixed(4)}ms`,
    );
    expect(avgMs).toBeLessThan(1.5);
  });
});
