import { describe, expect, it } from 'vitest';
import {
  PARTICLE_INSTANCE_FLOATS,
  ParticleEmitter,
  createEmberFountainConfig,
  createParticleSpriteAtlasBytes,
} from '@ure/particles';

describe('@ure/particles ParticleEmitter SoA simulation, curves, atlas & collision', () => {
  it('emits deterministically, evaluates color/size curves & sprite frames, and compacts dead particles', () => {
    const makeEmitter = () =>
      new ParticleEmitter({
        id: 'spark',
        maxParticles: 64,
        emissionRate: 0,
        minLifetime: 1,
        maxLifetime: 1,
        minSpeed: 2,
        maxSpeed: 2,
        velocityDirection: { x: 0, y: 1, z: 0 },
        velocitySpread: 0,
        acceleration: { x: 0, y: 0, z: 0 },
        drag: 0,
        minSize: 1,
        maxSize: 1,
        shape: { kind: 'point' },
        colorOverLifetime: [
          { time: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { time: 1, color: { r: 0, g: 0, b: 1, a: 0 } },
        ],
        sizeOverLifetime: [
          { time: 0, value: 0.5 },
          { time: 1, value: 1.5 },
        ],
        textureTilesX: 2,
        textureTilesY: 2,
        textureAnimCycles: 1,
        seed: 42,
      });

    const a = makeEmitter();
    const b = makeEmitter();
    expect(a.burst(10)).toBe(10);
    expect(b.burst(10)).toBe(10);

    // Step to t = 0.5s (halfway through lifetime)
    for (let i = 0; i < 5; i++) {
      a.update(0.1);
      b.update(0.1);
    }

    expect(a.activeCount).toBe(10);
    const sliceA = a.getActiveInstanceSlice();
    const sliceB = b.getActiveInstanceSlice();
    expect(sliceA.length).toBe(10 * PARTICLE_INSTANCE_FLOATS);
    expect(Array.from(sliceA)).toEqual(Array.from(sliceB));

    // At t = 0.5: posY = 1.0, size = 1.0, color = (0.5, 0, 0.5, 0.5), sprite frame = 2
    expect(sliceA[1]).toBeCloseTo(1.0, 4);
    expect(sliceA[3]).toBeCloseTo(1.0, 4);
    expect(sliceA[4]).toBeCloseTo(0.5, 4);
    expect(sliceA[6]).toBeCloseTo(0.5, 4);
    expect(sliceA[7]).toBeCloseTo(0.5, 4);
    expect(sliceA[9]).toBe(2);

    // Step past 1.0s lifetime -> all particles evicted via Swap-and-Pop
    for (let i = 0; i < 6; i++) a.update(0.1);
    expect(a.activeCount).toBe(0);
    expect(a.getActiveInstanceSlice().length).toBe(0);
  });

  it('bounces particles against plane and custom collisionFn and builds valid sprite atlas', () => {
    let customHits = 0;
    const emitter = new ParticleEmitter({
      id: 'bouncer',
      maxParticles: 16,
      position: { x: 0, y: 0.5, z: 0 },
      emissionRate: 0,
      minLifetime: 2,
      maxLifetime: 2,
      minSpeed: 0,
      maxSpeed: 0,
      velocitySpread: 0,
      acceleration: { x: 0, y: -10, z: 0 },
      drag: 0,
      shape: { kind: 'point' },
      collisionFn: () => {
        customHits++;
        return 0.2;
      },
      bounceRestitution: 0.6,
    });

    emitter.burst(4);
    for (let i = 0; i < 30; i++) emitter.update(0.05);

    expect(customHits).toBeGreaterThan(0);
    const slice = emitter.getActiveInstanceSlice();
    for (let i = 0; i < emitter.activeCount; i++) {
      expect(slice[i * PARTICLE_INSTANCE_FLOATS + 1]).toBeGreaterThanOrEqual(0.2 - 1e-4);
    }

    const atlas = createParticleSpriteAtlasBytes(16);
    expect(atlas.width).toBe(32);
    expect(atlas.height).toBe(32);
    expect(atlas.data.length).toBe(32 * 32 * 4);

    // Ember preset sanity
    const preset = new ParticleEmitter(createEmberFountainConfig('ember', { x: 0, y: 0, z: 0 }));
    preset.update(0.05);
    expect(preset.activeCount).toBeGreaterThan(0);
  });
});
