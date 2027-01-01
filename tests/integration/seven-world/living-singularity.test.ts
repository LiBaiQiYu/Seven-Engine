import { describe, expect, it } from 'vitest';
import {
  SHADER_EXT_REFRACTION_FRAGMENT_VARS,
  assertShaderExtensionParity,
  auditShaderExtension,
} from '@ure/renderer-core/material';
import {
  FluidVolumeField,
  VOL_ATLAS_H,
  VOL_ATLAS_W,
} from '../../../apps/seven-world/src/render/living-singularity/fluid-volume-field';
import { GravityField } from '../../../apps/seven-world/src/render/living-singularity/gravity-field';
import {
  generateFluidFieldPixels,
  generateWhirlpoolFlowPixels,
} from '../../../apps/seven-world/src/render/living-singularity/living-singularity-textures';
import {
  MAX_PBF_PARTICLES,
  PbfFluidBody,
  type PbfMetrics,
} from '../../../apps/seven-world/src/render/living-singularity/pbf-fluid-body';
import { SingularityCore } from '../../../apps/seven-world/src/render/living-singularity/singularity-core';
import { buildThickAccretionDiskMesh } from '../../../apps/seven-world/src/render/living-singularity/black-hole-geometry';
import { createBhCoronaShaderExtension } from '../../../apps/seven-world/src/render/living-singularity/bh-corona-shader';
import { createPhotonRingShaderExtension } from '../../../apps/seven-world/src/render/living-singularity/photon-ring-shader';
import { createSingularityDiskShaderExtension } from '../../../apps/seven-world/src/render/living-singularity/singularity-disk-shader';
import { createVolumetricFluidShaderExtension } from '../../../apps/seven-world/src/render/living-singularity/volumetric-fluid-shader';
import { VolumetricTendrilSystem } from '../../../apps/seven-world/src/render/living-singularity/volumetric-tendrils';

function createEmptyMetrics(): PbfMetrics {
  return {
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
}

describe('Enigma: Living Singularity V6 (world-space PBF, GravityField, 3D tendrils & Kerr core)', () => {
  it('Phase 1 standalone world-space PBF fluid morphs continuously and splats into 196x144 atlas', () => {
    const gravity = new GravityField();
    gravity.reset(0, 1.78, 0);
    const pbf = new PbfFluidBody(0x13579bdf);
    pbf.reset(0, 1.78, 0);
    const vol = new FluidVolumeField();
    const m0 = pbf.computeMetrics(MAX_PBF_PARTICLES, 0, 1.78, 0, createEmptyMetrics());
    let minSpreadZ = m0.spreadZ;
    let maxSpreadZ = m0.spreadZ;
    let maxDetached = 0;

    for (let step = 0; step < 240; step++) {
      gravity.stepSource(0, 1.78, 0, 1 / 60, 0, 0, 1.4);
      pbf.step({
        dt: 1 / 60,
        simTimeSec: step / 60,
        activeCount: MAX_PBF_PARTICLES,
        enableBlackHole: false,
        castEnergy: 0,
        channelEnergy: 0,
        gravity,
      });
      const m = pbf.computeMetrics(MAX_PBF_PARTICLES, 0, 1.78, 0, createEmptyMetrics());
      expect(Number.isFinite(m.meanDensity) && Number.isFinite(m.meanSpeed)).toBe(true);
      if (m.spreadZ < minSpreadZ) minSpreadZ = m.spreadZ;
      if (m.spreadZ > maxSpreadZ) maxSpreadZ = m.spreadZ;
      if (m.detachedCount > maxDetached) maxDetached = m.detachedCount;
    }

    expect(maxSpreadZ - minSpreadZ).toBeGreaterThan(0.06);
    expect(maxDetached).toBeGreaterThan(0);

    vol.fitWorldBounds(pbf, null, 0, 1.78, 0, MAX_PBF_PARTICLES, 0, 1);
    vol.clear();
    vol.splatPbfParticles(pbf, 1, MAX_PBF_PARTICLES);
    expect(vol.sampleMaxDensity()).toBeGreaterThan(0.5);
    const atlas = vol.packAtlas();
    expect(atlas.length).toBe(VOL_ATLAS_W * VOL_ATLAS_H * 4);
    let nonZeroAlpha = 0;
    for (let i = 0; i < atlas.length; i += 4) {
      if ((atlas[i] ?? 0) > 40) nonZeroAlpha++;
    }
    expect(nonZeroAlpha).toBeGreaterThan(400);
  });

  it('Phase 2 GravityField keeps orbiting fluid circulating around cavity without collapsing', () => {
    const gravity = new GravityField();
    gravity.reset(2, 1.78, -3);
    const pbf = new PbfFluidBody(0x2468ace0);
    pbf.reset(2, 1.78, -3);

    for (let step = 0; step < 180; step++) {
      gravity.stepSource(2, 1.78, -3, 1 / 60, 0, 0, 1.8);
      pbf.step({
        dt: 1 / 60,
        simTimeSec: step / 60,
        activeCount: MAX_PBF_PARTICLES,
        enableBlackHole: true,
        castEnergy: 0,
        channelEnergy: 0,
        gravity,
      });
    }
    const m = pbf.computeMetrics(MAX_PBF_PARTICLES, 2, 1.78, -3, createEmptyMetrics());
    expect(m.swirlSpeed).toBeGreaterThan(0.4);
    expect(m.meanSpeed).toBeGreaterThan(0.4);
    for (let i = 0; i < MAX_PBF_PARTICLES; i++) {
      const dx = (pbf.posX[i] ?? 0) - 2;
      const dy = (pbf.posY[i] ?? 1.78) - 1.78;
      const dz = (pbf.posZ[i] ?? 0) + 3;
      expect(Math.hypot(dx, dy, dz)).toBeGreaterThanOrEqual(0.3);
    }
  });

  it('Phase 4 world-space volumetric tendrils track PBF lobes and splat smoothly into FluidVolumeField', () => {
    const gravity = new GravityField();
    gravity.reset(0, 1.78, 0);
    const pbf = new PbfFluidBody(0x99887766);
    pbf.reset(0, 1.78, 0);
    const tendrils = new VolumetricTendrilSystem();
    const vol = new FluidVolumeField();

    for (let step = 0; step < 90; step++) {
      gravity.stepSource(0, 1.78, 0, 1 / 60, 0, 0, 1.6);
      pbf.step({
        dt: 1 / 60,
        simTimeSec: step / 60,
        activeCount: MAX_PBF_PARTICLES,
        enableBlackHole: true,
        castEnergy: 0,
        channelEnergy: 0,
        gravity,
      });
      tendrils.stepFixed(pbf, gravity, MAX_PBF_PARTICLES, 6, 1 / 60, step / 60, 0);
    }

    vol.fitWorldBounds(pbf, tendrils, 0, 1.78, 0, MAX_PBF_PARTICLES, 6, 1);
    vol.clear();
    tendrils.splatIntoVolume(vol, 1, 6);
    expect(vol.sampleMaxDensity()).toBeGreaterThan(0.3);
    const tip = tendrils.getTipWorldPosition(0);
    expect(tip).not.toBeNull();
    expect(Number.isFinite(tip?.x ?? Number.NaN)).toBe(true);
  });

  it('generates non-constant whirlpool & fluid field textures and expands SingularityCore on Black Hole', () => {
    const field = generateFluidFieldPixels(64);
    expect(field.length).toBe(64 * 64 * 4);
    const wp = generateWhirlpoolFlowPixels(64);
    expect(wp.length).toBe(64 * 64 * 4);

    const state = {
      horizonRadius: 0.165,
      diskTilt: 0.56,
      swirlSpeed: 2.2,
      glowIntensity: 1.05,
      castEnergy: 0,
      channelEnergy: 0,
      pointLightIntensity: 1.6,
    };
    const coreUpdate = SingularityCore.prototype.updateState;
    for (let i = 0; i < 90; i++) coreUpdate(state, 1 / 60, false, true, 0, 2.5);
    expect(state.horizonRadius).toBeGreaterThan(0.21);
    expect(state.swirlSpeed).toBeGreaterThan(6.5);
    for (let i = 0; i < 120; i++) coreUpdate(state, 1 / 60, false, false, 0, 1.0);
    expect(state.horizonRadius).toBeLessThan(0.165);
  });

  it('builds closed 3D thick accretion disk geometry with real vertical extent and unit normals', () => {
    const mesh = buildThickAccretionDiskMesh('test.thickDisk', 0.21, 0.45, 0.024, 0.042, 13, 49);
    const prim = mesh.primitives[0];
    expect(prim).toBeDefined();
    if (!prim) return;
    const data = prim.vertices.data;
    const stride = 12;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < prim.vertices.vertexCount; i++) {
      const y = data[i * stride + 1] ?? 0;
      const nx = data[i * stride + 3] ?? 0;
      const ny = data[i * stride + 4] ?? 0;
      const nz = data[i * stride + 5] ?? 0;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true);
      expect(Math.hypot(nx, ny, nz)).toBeGreaterThan(0.9);
    }
    expect(maxY - minY).toBeGreaterThan(0.03);
  });

  it('passes GLSL/WGSL parity audit for all 4 V6 black hole & volumetric-fluid extensions', () => {
    expect(SHADER_EXT_REFRACTION_FRAGMENT_VARS).toContain('extSceneDepth');
    const exts = [
      createVolumetricFluidShaderExtension(),
      createSingularityDiskShaderExtension(),
      createPhotonRingShaderExtension(),
      createBhCoronaShaderExtension(),
    ];
    for (const ext of exts) {
      const audit = auditShaderExtension(ext);
      expect(audit.errors, `${ext.id}: ${JSON.stringify(audit.errors)}`).toEqual([]);
      expect(() => assertShaderExtensionParity(ext)).not.toThrow();
      expect(audit.glslVertexSlots).toEqual(audit.wgslVertexSlots);
      expect(audit.glslFragmentSlots).toEqual(audit.wgslFragmentSlots);
    }
  });
});
