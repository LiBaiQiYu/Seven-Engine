import { bench, describe } from 'vitest';
import { ParticleEmitter, createEmberFountainConfig } from '@ure/particles';

const emitter1k = new ParticleEmitter({
  ...createEmberFountainConfig('bench-1k', { x: 0, y: 0.5, z: 0 }),
  maxParticles: 1000,
  emissionRate: 600,
  minLifetime: 2.0,
  maxLifetime: 3.0,
});
emitter1k.burst(1000);

const emitter4k = new ParticleEmitter({
  ...createEmberFountainConfig('bench-4k', { x: 0, y: 0.5, z: 0 }),
  maxParticles: 4000,
  emissionRate: 2000,
  minLifetime: 2.0,
  maxLifetime: 3.0,
});
emitter4k.burst(4000);

describe('@ure/particles hot-path benchmarks', () => {
  bench('ParticleEmitter.update (1,000 colliding particles + curves + GPU packing)', () => {
    emitter1k.update(1 / 60);
  });

  bench('ParticleEmitter.update (4,000 colliding particles + curves + GPU packing)', () => {
    emitter4k.update(1 / 60);
  });
});
