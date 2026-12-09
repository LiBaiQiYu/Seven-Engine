import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { PARTICLES_TOKEN, ParticleEmitter, ParticleModule } from '@ure/particles';

describe('Contract: @ure/particles ParticleModule quality budget & Engine lifecycle', () => {
  it('enforces mobile QualityProfile.maxParticles automatically across tier transitions', async () => {
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent, qualityTier: 'quality' },
      clock: new ManualClock(0),
    });
    engine.registerModule(new ParticleModule());
    await engine.initialize();
    engine.start();

    const particles = engine.resolve(PARTICLES_TOKEN);
    const emitter = new ParticleEmitter({
      id: 'heavy',
      maxParticles: 2000,
      emissionRate: 0,
      minLifetime: 5,
      maxLifetime: 5,
    });
    particles.addEmitter(emitter);
    emitter.burst(600);
    engine.tick(1 / 60);
    expect(particles.getStats().activeParticles).toBe(600);
    expect(particles.getStats().maxParticleBudget).toBe(4096);

    // Switch to mobile performance tier -> maxParticles drops to 256 and trims immediately
    engine.setQualityTier('performance');
    engine.tick(1 / 60);
    expect(particles.getStats().maxParticleBudget).toBe(256);
    expect(particles.getStats().activeParticles).toBe(256);

    engine.dispose();
    expect(particles.getStats().activeParticles).toBe(0);
  });
});
