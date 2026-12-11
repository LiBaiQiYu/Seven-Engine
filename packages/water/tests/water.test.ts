import { Vector3 } from '@ure/math';
import { describe, expect, it } from 'vitest';
import {
  WATER_WAVE_PRESETS,
  WaterRippleField,
  WaterSurface,
  createEmptyWaterSample,
  createWaterGridMesh,
  createWaterfallMesh,
  evaluateGerstnerSurface,
  packGerstnerUniforms,
  sampleGerstnerAtWorldXZ,
} from '../src/index';

describe('@ure/water — Gerstner Waves, Interactive Ripple Field & Buoyancy (ADR-0017)', () => {
  it('evaluates 4-wave Gerstner displacement, analytical Y-up normal, crest factor & inverse XZ height', () => {
    const waves = WATER_WAVE_PRESETS.coastal;
    const sample = createEmptyWaterSample();
    evaluateGerstnerSurface(2.5, -1.4, 1.8, 0.5, waves, sample);

    expect(Number.isFinite(sample.height)).toBe(true);
    expect(sample.normal.y).toBeGreaterThan(0.5);
    expect(sample.normal.length()).toBeCloseTo(1, 5);
    expect(sample.crest).toBeGreaterThanOrEqual(0);
    expect(sample.crest).toBeLessThanOrEqual(1);

    // Verify 2-iteration world XZ inverse accurately recovers displaced surface point
    const worldX = 2.5 + sample.displacementX;
    const worldZ = -1.4 + sample.displacementZ;
    const recovered = createEmptyWaterSample();
    sampleGerstnerAtWorldXZ(worldX, worldZ, 1.8, 0.5, waves, recovered);
    expect(recovered.height).toBeCloseTo(sample.height, 2);

    // Pack GPU uniforms cleanly into 16 floats each
    const outWaves = new Float32Array(16);
    const outParams = new Float32Array(16);
    packGerstnerUniforms(waves, outWaves, outParams, 1.25);
    expect(Math.hypot(outWaves[0] ?? 0, outWaves[1] ?? 0)).toBeCloseTo(1, 5);
    expect(outWaves[3]).toBeCloseTo(waves[0]?.wavelength ?? 0, 5);
    expect(outParams[0]).toBeCloseTo(1.25, 5);
  });

  it('propagates 2D ripples, enforces dry shoreline boundaries, and packs RGBA8 interaction textures', () => {
    const field = new WaterRippleField({
      resolution: 32,
      minX: -16,
      minZ: -16,
      sizeX: 32,
      sizeZ: 32,
    });
    // Left half (x < -4) is dry beach (+2m), right half slopes down into deep water (-4m)
    field.bakeShorelineFromHeightmap((wx) => (wx < -4 ? 2.0 : -(wx + 4) * 0.5), 0, 2.5);

    expect(field.sampleShoreDepthFactor(-10, 0)).toBe(0);
    expect(field.sampleShoreDepthFactor(6, 0)).toBeCloseTo(1, 3);

    // Inject splash in open water and step simulation
    field.addImpulse(4, 0, 2.5, 0.9, 1.0);
    const initialCenter = field.sampleRippleHeight(4, 0);
    expect(initialCenter).toBeGreaterThan(0.2);

    for (let i = 0; i < 12; i++) field.step(1 / 60);
    // Wave ring has propagated outward from center while dry beach stays 0
    expect(Math.abs(field.sampleRippleHeight(6.5, 0))).toBeGreaterThan(0.01);
    expect(field.sampleRippleHeight(-10, 0)).toBe(0);

    const rgba = new Uint8Array(32 * 32 * 4);
    field.packInteractionTexture(rgba);
    // Dry land pixel (gx=2, gz=16) has alpha = 0; open water pixel (gx=28, gz=16) has alpha = 255
    expect(rgba[(16 * 32 + 2) * 4 + 3]).toBe(0);
    expect(rgba[(16 * 32 + 28) * 4 + 3]).toBe(255);
  });

  it('scales disturbance tier, wave radius, amplitude & spray strictly by submerged volume and motion intensity', () => {
    const field = new WaterRippleField({
      resolution: 64,
      minX: -16,
      minZ: -16,
      sizeX: 32,
      sizeZ: 32,
    });

    const calm = field.applyBodyInteraction({
      x: 0,
      z: 0,
      radius: 0.4,
      submergedVolume: 0.2,
      vx: 0,
      vz: 0,
    });
    expect(calm.tier).toBe('calm');
    expect(calm.sprayParticles).toBe(0);

    const micro = field.applyBodyInteraction({
      x: 0,
      z: 0,
      radius: 0.25,
      submergedVolume: 0.04,
      vx: 1.4,
      vz: 0,
    });
    expect(micro.tier).toBe('micro-ripple');
    expect(micro.sprayParticles).toBe(0);

    const wake = field.applyBodyInteraction({
      x: 2,
      z: 0,
      radius: 0.55,
      submergedVolume: 0.28,
      vx: 3.8,
      vz: 0,
    });
    expect(wake.tier).toBe('wake');
    expect(wake.waveAmplitude).toBeGreaterThan(micro.waveAmplitude);

    const splash = field.applyBodyInteraction({
      x: -2,
      z: 2,
      radius: 0.8,
      submergedVolume: 0.75,
      vy: -2.4,
    });
    expect(splash.tier).toBe('splash');
    expect(splash.sprayParticles).toBeGreaterThan(wake.sprayParticles);

    const surge = field.applyBodyInteraction({
      x: 0,
      z: -3,
      radius: 1.6,
      submergedVolume: 5.5,
      vy: -3.5,
      energy: 2.5,
    });
    expect(surge.tier).toBe('surge');
    expect(surge.waveRadius).toBeGreaterThan(splash.waveRadius);
    expect(surge.sprayParticles).toBeGreaterThan(splash.sprayParticles);
  });

  it('detects underwater submersion, computes Archimedes buoyancy, and builds wave-padded grid meshes', () => {
    const water = new WaterSurface({ baseLevel: 1.0, preset: 'stormyOcean', chopScale: 1.1 });
    const surfaceY = water.sampleHeightAt(3, -2, 2.4);

    expect(water.isPointUnderwater(3, surfaceY - 0.5, -2, 2.4)).toBe(true);
    expect(water.getSubmersionDepth(3, surfaceY - 0.5, -2, 2.4)).toBeCloseTo(0.5, 4);
    expect(water.isPointUnderwater(3, surfaceY + 0.5, -2, 2.4)).toBe(false);

    const outAcc = new Vector3();
    const submerged = water.sampleBuoyancyAcceleration(
      { x: 3, y: surfaceY - 0.4, z: -2 },
      { x: 0, y: -1, z: 0 },
      0.5,
      2.4,
      outAcc,
    );
    expect(submerged).toBe(true);
    expect(outAcc.y).toBeGreaterThan(9.81); // Upward buoyant lift exceeds gravity when submerged

    const dry = water.sampleBuoyancyAcceleration(
      { x: 3, y: surfaceY + 5, z: -2 },
      { x: 0, y: 0, z: 0 },
      0.5,
      2.4,
      outAcc,
    );
    expect(dry).toBe(false);
    expect(outAcc.y).toBe(0);

    const grid = createWaterGridMesh({
      id: 'test-ocean',
      width: 40,
      depth: 40,
      segmentsX: 16,
      segmentsZ: 16,
      maxWaveHeightMargin: 3.5,
    });
    expect(grid.bounds.min.y).toBeLessThanOrEqual(-3.5);
    expect(grid.bounds.max.y).toBeGreaterThanOrEqual(3.5);
  });

  it('builds a parabolic 3D fluid waterfall cascade mesh with outward normals and valid bounds', () => {
    const wf = createWaterfallMesh({
      id: 'test-waterfall',
      width: 24,
      height: 7,
      throwDistance: 2.4,
      lipLead: 1.0,
      segmentsX: 12,
      segmentsY: 10,
    });
    expect(wf.primitives.length).toBe(1);
    expect(wf.bounds.min.x).toBeLessThanOrEqual(-12);
    expect(wf.bounds.max.x).toBeGreaterThanOrEqual(12);
    expect(wf.bounds.max.y).toBeGreaterThanOrEqual(0);
    expect(wf.bounds.min.y).toBeCloseTo(-7, 2);
    expect(wf.bounds.min.z).toBeLessThanOrEqual(-0.9);
    expect(wf.bounds.max.z).toBeGreaterThanOrEqual(2.3);
  });
});
