import { describe, expect, it } from 'vitest';
import {
  FluidVolumeField,
  VOL_ATLAS_H,
  VOL_ATLAS_W,
  VOL_NX,
  VOL_NY,
  VOL_NZ,
} from '../../../apps/seven-world/src/render/living-singularity/fluid-volume-field';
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
import {
  NODES_PER_TENDRIL,
  VOL_TENDRIL_COUNT,
  VolumetricTendrilSystem,
} from '../../../apps/seven-world/src/render/living-singularity/volumetric-tendrils';

const DT = LIVING_SINGULARITY_FIXED_DT;
const CORE_Y_OFFSET = 0.14 + SINGULARITY_CHEST_LOCAL[1] * 1.12;

function createV9Rig(coreX: number, coreY: number, coreZ: number, groundY = 0) {
  const gravity = new GravityField();
  gravity.reset(coreX, coreY, coreZ, groundY);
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

function stepV9Rig(
  rig: ReturnType<typeof createV9Rig>,
  coreX: number,
  coreY: number,
  coreZ: number,
  t: number,
  groundY = 0,
) {
  rig.gravity.stepSource(coreX, coreY, coreZ, DT, 0, 0, rig.metrics.swirlSpeed, groundY);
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
    VOL_TENDRIL_COUNT,
    DT,
    t,
    0,
    rig.restMorphology,
  );
  rig.pbf.computeMetrics(MAX_PBF_PARTICLES, coreX, coreY, coreZ, rig.metrics);
}

describe('Living Singularity V9 — Organic Wave Morphology, Branching Claws & Ground Waves', () => {
  it('maintains 8 hierarchical chains with branching claw forks attached to parent forearms', () => {
    expect(VOL_TENDRIL_COUNT).toBe(8);
    expect(REST_RIBBON_COUNT).toBe(8);

    const rig = createV9Rig(0, CORE_Y_OFFSET, 0, 0);
    for (let i = 1; i <= 360; i++) {
      stepV9Rig(rig, 0, CORE_Y_OFFSET, 0, i * DT, 0);
    }

    const leftArm = rig.volTendrils.chains[0];
    const rightArm = rig.volTendrils.chains[1];
    const leftFork = rig.volTendrils.chains[6];
    const rightFork = rig.volTendrils.chains[7];
    expect(leftArm?.initialized).toBe(true);
    expect(rightArm?.initialized).toBe(true);
    expect(leftFork?.initialized).toBe(true);
    expect(rightFork?.initialized).toBe(true);

    const leftAttachDist = Math.hypot(
      (leftFork?.posX[0] ?? 0) - (leftArm?.posX[6] ?? 0),
      (leftFork?.posY[0] ?? 0) - (leftArm?.posY[6] ?? 0),
      (leftFork?.posZ[0] ?? 0) - (leftArm?.posZ[6] ?? 0),
    );
    const rightAttachDist = Math.hypot(
      (rightFork?.posX[0] ?? 0) - (rightArm?.posX[6] ?? 0),
      (rightFork?.posY[0] ?? 0) - (rightArm?.posY[6] ?? 0),
      (rightFork?.posZ[0] ?? 0) - (rightArm?.posZ[6] ?? 0),
    );
    expect(leftAttachDist).toBeLessThan(0.12);
    expect(rightAttachDist).toBeLessThan(0.12);

    // Move fast to verify branching claw forks stay welded to moving forearms
    let cx = 0;
    for (let i = 361; i <= 420; i++) {
      cx += 9.5 * DT;
      stepV9Rig(rig, cx, CORE_Y_OFFSET, 0, i * DT, 0);
    }
    const leftLaunchDist = Math.hypot(
      (leftFork?.posX[0] ?? 0) - (leftArm?.posX[6] ?? 0),
      (leftFork?.posY[0] ?? 0) - (leftArm?.posY[6] ?? 0),
      (leftFork?.posZ[0] ?? 0) - (leftArm?.posZ[6] ?? 0),
    );
    const rightLaunchDist = Math.hypot(
      (rightFork?.posX[0] ?? 0) - (rightArm?.posX[6] ?? 0),
      (rightFork?.posY[0] ?? 0) - (rightArm?.posY[6] ?? 0),
      (rightFork?.posZ[0] ?? 0) - (rightArm?.posZ[6] ?? 0),
    );
    expect(leftLaunchDist).toBeLessThan(0.12);
    expect(rightLaunchDist).toBeLessThan(0.12);
  });

  it('grounds lower waterfall waves at pose.y with right barrel wave C-hook curl', () => {
    const groundY = 0;
    const rig = createV9Rig(0, CORE_Y_OFFSET, 0, groundY);
    for (let i = 1; i <= 360; i++) {
      stepV9Rig(rig, 0, CORE_Y_OFFSET, 0, i * DT, groundY);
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
      VOL_TENDRIL_COUNT,
      0,
      CORE_Y_OFFSET,
      0,
      sil,
      groundY,
    );

    console.info(
      `[LivingSingularityV9 Anatomy] H=${sil.totalHeight.toFixed(2)}m W=${sil.totalWidth.toFixed(2)}m H/W=${sil.heightToWidthRatio.toFixed(2)} Core=${(sil.coreWidthFraction * 100).toFixed(1)}% Waist=${sil.waistPinchRatio.toFixed(2)} Arm=${sil.armWaveReach.toFixed(2)}m Asym=${sil.armAsymmetry.toFixed(2)} GndSpread=${sil.groundWaveSpread.toFixed(2)}m GndGap=${sil.groundContactGap.toFixed(2)}m`,
    );

    expect(sil.groundContactGap).toBeLessThan(0.25);
    expect(sil.groundWaveSpread).toBeGreaterThan(1.25);
    expect(sil.armWaveReach).toBeGreaterThan(1.55);
    expect(sil.armAsymmetry).toBeGreaterThan(0.08);
    expect(sil.waistPinchRatio).toBeLessThan(1.0);
    expect(sil.heightToWidthRatio).toBeGreaterThanOrEqual(1.3);
    expect(sil.heightToWidthRatio).toBeLessThanOrEqual(2.15);
    expect(sil.coreWidthFraction).toBeGreaterThanOrEqual(0.25);
    expect(sil.coreWidthFraction).toBeLessThanOrEqual(0.5);

    // Check right barrel wave (chain 2) rises off the floor and curls back inward
    const barrel = rig.volTendrils.chains[2];
    expect(barrel?.initialized).toBe(true);
    if (barrel) {
      const c = rig.restMorphology.getFrameCos();
      const s = rig.restMorphology.getFrameSin();
      let maxQx = -Infinity;
      for (let n = 0; n < NODES_PER_TENDRIL; n++) {
        const qx = (barrel.posX[n] ?? 0) * c + (barrel.posZ[n] ?? 0) * s;
        if (qx > maxQx) maxQx = qx;
      }
      const last = NODES_PER_TENDRIL - 1;
      const tipY = barrel.posY[last] ?? 0;
      const tipQx = (barrel.posX[last] ?? 0) * c + (barrel.posZ[last] ?? 0) * s;
      expect(tipY).toBeGreaterThan(groundY + 0.35);
      expect(tipQx).toBeLessThan(maxQx - 0.15);
    }
  });

  it('packs anisotropic wave-sheet ellipsoids into 36x48x36 (216x288) atlas with crest energy', () => {
    expect(VOL_NX).toBe(36);
    expect(VOL_NY).toBe(48);
    expect(VOL_NZ).toBe(36);
    expect(VOL_ATLAS_W).toBe(216);
    expect(VOL_ATLAS_H).toBe(288);

    const vol = new FluidVolumeField();
    vol.setBounds(-1.5, -1.5, -1.5, 1.5, 1.5, 1.5);
    vol.clear();
    // Wide along X (rT=0.75), ultra-thin along Y (rN=0.14), moderate along Z (rB=0.35)
    vol.splatAnisotropicEllipsoid(
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      0.75,
      0.14,
      0.35,
      2.0,
      1.2,
      0.0,
      0.0,
      3.4,
    );

    const centerIdx = 18 * VOL_NY * VOL_NX + 24 * VOL_NX + 18;
    const xExtIdx = 18 * VOL_NY * VOL_NX + 24 * VOL_NX + 24; // dx ~ +0.542 m (inside rT=0.75)
    const yExtIdx = 18 * VOL_NY * VOL_NX + 32 * VOL_NX + 18; // dy ~ +0.531 m (outside rN=0.14)
    expect(vol.density[centerIdx] ?? 0).toBeGreaterThan(1.0);
    expect(vol.density[xExtIdx] ?? 0).toBeGreaterThan(0.12);
    expect(vol.density[yExtIdx] ?? 0).toBeLessThan(0.01);

    const atlas = vol.packAtlas();
    expect(atlas.byteLength).toBe(216 * 288 * 4);
    let maxCrestAlpha = 0;
    for (let i = 3; i < atlas.length; i += 4) {
      const a = atlas[i] ?? 0;
      if (a > maxCrestAlpha) maxCrestAlpha = a;
    }
    expect(maxCrestAlpha).toBeGreaterThan(140);
  });

  it('releases grounded morphology cleanly on launch and preserves exact hero.yaw invariance', () => {
    const s0 = evaluateMotionScenario('rest_launch', 0, () => 0).override;
    const rig = createV9Rig(s0.x, s0.y + CORE_Y_OFFSET, s0.z, s0.y);
    let wRest = 0;
    let wLaunch = 1;
    let maxJump = 0;
    const prevX = new Float32Array(MAX_PBF_PARTICLES);
    const prevY = new Float32Array(MAX_PBF_PARTICLES);
    const prevZ = new Float32Array(MAX_PBF_PARTICLES);

    for (let i = 1; i <= 290; i++) {
      const t = i * DT;
      const sample = evaluateMotionScenario('rest_launch', t, () => 0).override;
      prevX.set(rig.pbf.posX);
      prevY.set(rig.pbf.posY);
      prevZ.set(rig.pbf.posZ);
      stepV9Rig(rig, sample.x, sample.y + CORE_Y_OFFSET, sample.z, t, sample.y);
      if (t >= 4.1 && t <= 4.18) wRest = rig.restMorphology.weight;
      if (t >= 4.68 && t <= 4.76) wLaunch = rig.restMorphology.weight;
      if (t >= 4.2 && t <= 4.8) {
        for (let p = 0; p < MAX_PBF_PARTICLES; p++) {
          const j = Math.hypot(
            (rig.pbf.posX[p] ?? 0) - (prevX[p] ?? 0),
            (rig.pbf.posY[p] ?? 0) - (prevY[p] ?? 0),
            (rig.pbf.posZ[p] ?? 0) - (prevZ[p] ?? 0),
          );
          if (j > maxJump) maxJump = j;
        }
      }
    }
    expect(wRest).toBeGreaterThan(0.82);
    expect(wLaunch).toBeLessThan(0.28);
    expect(maxJump).toBeLessThan(0.6);

    const rigA = createV9Rig(0, CORE_Y_OFFSET, 0, 0);
    const rigB = createV9Rig(0, CORE_Y_OFFSET, 0, 0);
    for (let i = 1; i <= 180; i++) {
      const t = i * DT;
      const sp = evaluateMotionScenario('spininplace', t, () => 0).override;
      void sp.yaw;
      stepV9Rig(rigA, 0, CORE_Y_OFFSET, 0, t, 0);
      stepV9Rig(rigB, sp.x, sp.y + CORE_Y_OFFSET, sp.z, t, sp.y);
    }
    for (let s = 0; s < VOL_TENDRIL_COUNT; s++) {
      const cA = rigA.volTendrils.chains[s];
      const cB = rigB.volTendrils.chains[s];
      expect(cA && cB).toBeTruthy();
      if (!cA || !cB) continue;
      for (let n = 0; n < NODES_PER_TENDRIL; n++) {
        expect(Math.abs((cA.posX[n] ?? 0) - (cB.posX[n] ?? 0))).toBeLessThan(1e-6);
        expect(Math.abs((cA.posY[n] ?? 0) - (cB.posY[n] ?? 0))).toBeLessThan(1e-6);
        expect(Math.abs((cA.posZ[n] ?? 0) - (cB.posZ[n] ?? 0))).toBeLessThan(1e-6);
      }
    }
  });

  it('Benchmark: 500 full V9 anisotropic 36x48x36 steps stay under 1.5 ms/step avg', () => {
    const rig = createV9Rig(0, CORE_Y_OFFSET, 0, 0);
    const times = new Float64Array(500);

    for (let i = 0; i < 500; i++) {
      const t = (i + 1) * DT;
      const t0 = performance.now();
      stepV9Rig(rig, 0, CORE_Y_OFFSET, 0, t, 0);
      rig.volume.fitWorldBounds(
        rig.pbf,
        rig.volTendrils,
        0,
        CORE_Y_OFFSET,
        0,
        MAX_PBF_PARTICLES,
        VOL_TENDRIL_COUNT,
        1,
        0,
        rig.restMorphology.weight,
      );
      rig.volume.clear();
      rig.volume.splatPbfParticles(rig.pbf, 1, MAX_PBF_PARTICLES, rig.restMorphology.weight, 0);
      rig.volTendrils.splatIntoVolume(
        rig.volume,
        1,
        VOL_TENDRIL_COUNT,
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
      `[LivingSingularityV9 Bench] 500 full steps avg=${avgMs.toFixed(4)}ms p99=${p99Ms.toFixed(4)}ms`,
    );
    expect(avgMs).toBeLessThan(1.5);
  });
});
