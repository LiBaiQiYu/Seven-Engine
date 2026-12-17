import { describe, expect, it } from 'vitest';
import {
  PARTICLE_INSTANCE_FLOATS,
  ParticleEmitter,
  createSunPresetJson,
  instantiateParticlePreset,
  parseParticlePresetJson,
  serializeEmitterConfig,
} from '../src/index';

describe('@ure/particles sphereShell, anisotropic quads, prewarm, and preset JSON', () => {
  it('emits particles uniformly on a sphereShell with outward radial velocity', () => {
    const emitter = new ParticleEmitter({
      id: 'shell-test',
      maxParticles: 128,
      shape: { kind: 'sphereShell', radius: 2.0, thickness: 0, radialVelocity: true },
      emissionRate: 0,
      minSpeed: 1.5,
      maxSpeed: 1.5,
      velocitySpread: 0,
      acceleration: { x: 0, y: 0, z: 0 },
      drag: 0,
      seed: 42,
    });

    emitter.burst(64);
    expect(emitter.activeCount).toBe(64);
    const inst = emitter.getActiveInstanceSlice();
    const vel = emitter.getActiveVelocitySlice();

    for (let i = 0; i < 64; i++) {
      const px = inst[i * PARTICLE_INSTANCE_FLOATS] ?? 0;
      const py = inst[i * PARTICLE_INSTANCE_FLOATS + 1] ?? 0;
      const pz = inst[i * PARTICLE_INSTANCE_FLOATS + 2] ?? 0;
      const r = Math.hypot(px, py, pz);
      expect(r).toBeCloseTo(2.0, 4);

      const vx = vel[i * 3] ?? 0;
      const vy = vel[i * 3 + 1] ?? 0;
      const vz = vel[i * 3 + 2] ?? 0;
      const spd = Math.hypot(vx, vy, vz);
      expect(spd).toBeCloseTo(1.5, 4);
      const cosAngle = (px * vx + py * vy + pz * vz) / (r * spd);
      expect(cosAngle).toBeGreaterThan(0.999);
    }

    const thick = new ParticleEmitter({
      id: 'thick-shell',
      maxParticles: 64,
      shape: { kind: 'sphereShell', radius: 2.0, thickness: 0.4 },
      emissionRate: 0,
      seed: 99,
    });
    thick.burst(64);
    const tInst = thick.getActiveInstanceSlice();
    for (let i = 0; i < 64; i++) {
      const r = Math.hypot(
        tInst[i * PARTICLE_INSTANCE_FLOATS] ?? 0,
        tInst[i * PARTICLE_INSTANCE_FLOATS + 1] ?? 0,
        tInst[i * PARTICLE_INSTANCE_FLOATS + 2] ?? 0,
      );
      expect(r).toBeGreaterThanOrEqual(1.6 - 1e-4);
      expect(r).toBeLessThanOrEqual(2.0 + 1e-4);
    }
  });

  it('packs per-particle anisotropic quad scales (scaleX, scaleY) and curves into GPU slots 10-11', () => {
    const emitter = new ParticleEmitter({
      id: 'aniso-quad',
      maxParticles: 64,
      shape: { kind: 'point' },
      emissionRate: 0,
      minLifetime: 1.0,
      maxLifetime: 1.0,
      minScaleX: 0.4,
      maxScaleX: 0.7,
      minScaleY: 1.5,
      maxScaleY: 2.5,
      scaleYOverLifetime: [
        { time: 0, value: 1.0 },
        { time: 0.5, value: 2.0 },
        { time: 1, value: 1.0 },
      ],
      billboardMode: 'camera',
      seed: 123,
    });

    emitter.burst(32);
    const atBirth = emitter.getActiveInstanceSlice();
    const seenX = new Set<number>();
    for (let i = 0; i < 32; i++) {
      const sx = atBirth[i * PARTICLE_INSTANCE_FLOATS + 10] ?? 0;
      const sy = atBirth[i * PARTICLE_INSTANCE_FLOATS + 11] ?? 0;
      expect(sx).toBeGreaterThanOrEqual(0.4 - 1e-5);
      expect(sx).toBeLessThanOrEqual(0.7 + 1e-5);
      expect(sy).toBeGreaterThanOrEqual(1.5 - 1e-5);
      expect(sy).toBeLessThanOrEqual(2.5 + 1e-5);
      seenX.add(Math.round(sx * 1000));
    }
    expect(seenX.size).toBeGreaterThan(5);

    // Advance to t = 0.5 where scaleYOverLifetime peaks at 2.0x -> sy in [3.0, 5.0]
    for (let s = 0; s < 5; s++) emitter.update(0.1);
    const atMid = emitter.getActiveInstanceSlice();
    for (let i = 0; i < emitter.activeCount; i++) {
      const sy = atMid[i * PARTICLE_INSTANCE_FLOATS + 11] ?? 0;
      expect(sy).toBeGreaterThanOrEqual(3.0 - 1e-3);
      expect(sy).toBeLessThanOrEqual(5.0 + 1e-3);
    }
  });

  it('prewarms deterministically to steady-state matching manual fixed-step updates', () => {
    const baseCfg = {
      id: 'prewarm-test',
      maxParticles: 256,
      shape: { kind: 'sphereShell' as const, radius: 1.0, thickness: 0.05 },
      emissionRate: 60,
      minLifetime: 1.0,
      maxLifetime: 1.5,
      seed: 777,
    };

    const autoPrewarmed = new ParticleEmitter({
      ...baseCfg,
      prewarmSeconds: 1.0,
      prewarmStep: 1 / 30,
    });
    expect(autoPrewarmed.activeCount).toBeGreaterThan(40);

    const manual = new ParticleEmitter(baseCfg);
    for (let i = 0; i < 30; i++) manual.update(1 / 30);

    expect(autoPrewarmed.activeCount).toBe(manual.activeCount);
    const a = autoPrewarmed.getActiveInstanceSlice();
    const b = manual.getActiveInstanceSlice();
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i]).toBeCloseTo(b[i] ?? 0, 5);
    }
  });

  it('serializes, parses, validates, and instantiates the 3-layer Particle Sun preset JSON', () => {
    const sunPreset = createSunPresetJson(1.2);
    const jsonText = JSON.stringify(sunPreset);
    const parsed = parseParticlePresetJson(jsonText);
    expect(parsed.name).toBe('sun');
    expect(parsed.emitters).toHaveLength(3);

    const inst = instantiateParticlePreset(jsonText, { position: { x: 2, y: 0, z: 0 } });
    expect(inst.emitters).toHaveLength(3);
    expect(inst.textureKeys).toEqual(['sun-surface', 'sun-flare', 'sun-corona']);
    // All 3 layers are prewarmed and active on frame 1
    for (const emitter of inst.emitters) {
      expect(emitter.activeCount).toBeGreaterThan(10);
      expect(emitter.position.x).toBeCloseTo(2, 5);
    }

    // Verify sun-flares layer packs anisotropic quads (scaleY > scaleX)
    const flares = inst.emitters[1];
    expect(flares).toBeDefined();
    if (flares) {
      const slice = flares.getActiveInstanceSlice();
      const sx = slice[10] ?? 0;
      const sy = slice[11] ?? 0;
      expect(sy).toBeGreaterThan(sx);
    }

    // Verify serializeEmitterConfig strips callbacks
    const serialized = serializeEmitterConfig(
      { id: 'ser-1', collisionFn: () => 0, externalForceFn: () => {}, emissionRate: 12 },
      'spark',
    );
    expect(serialized.textureKey).toBe('spark');
    expect('collisionFn' in serialized).toBe(false);

    // Verify surface-aligned mode packs unit outward normals even when speed === 0
    const aligned = new ParticleEmitter({
      id: 'aligned-shell',
      maxParticles: 32,
      shape: { kind: 'sphereShell', radius: 1.5, thickness: 0, radialVelocity: true },
      emissionRate: 0,
      minSpeed: 0,
      maxSpeed: 0,
      billboardMode: 'aligned',
      seed: 101,
    });
    aligned.burst(16);
    const aPos = aligned.getActiveInstanceSlice();
    const aNorm = aligned.getActiveVelocitySlice();
    for (let i = 0; i < 16; i++) {
      const px = aPos[i * PARTICLE_INSTANCE_FLOATS] ?? 0;
      const py = aPos[i * PARTICLE_INSTANCE_FLOATS + 1] ?? 0;
      const pz = aPos[i * PARTICLE_INSTANCE_FLOATS + 2] ?? 0;
      const nx = aNorm[i * 3] ?? 0;
      const ny = aNorm[i * 3 + 1] ?? 0;
      const nz = aNorm[i * 3 + 2] ?? 0;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1.0, 4);
      expect((px * nx + py * ny + pz * nz) / 1.5).toBeGreaterThan(0.999);
    }

    // Reject malformed preset JSON with clear TypeError
    expect(() => parseParticlePresetJson('{bad json')).toThrow(/Invalid particle preset JSON/);
    expect(() => parseParticlePresetJson({ version: 2, name: 'x', emitters: [] })).toThrow(
      /Unsupported particle preset version/,
    );
    expect(() =>
      parseParticlePresetJson({
        version: 1,
        name: 'bad-shape',
        emitters: [{ id: 'e1', shape: { kind: 'torus' } }],
      }),
    ).toThrow(/not supported/);
  });
});
