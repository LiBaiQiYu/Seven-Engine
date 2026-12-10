import { describe, expect, it } from 'vitest';
import { ParticleEmitter } from '@ure/particles';

describe('@ure/particles ParticleEmitter.externalForceFn', () => {
  it('applies decoupled external acceleration fields per particle without physics dependency', () => {
    let calls = 0;
    const emitter = new ParticleEmitter({
      id: 'accretion-test',
      maxParticles: 32,
      position: { x: 4, y: 1, z: 0 },
      emissionRate: 0,
      minSpeed: 0,
      maxSpeed: 0,
      acceleration: { x: 0, y: 0, z: 0 },
      drag: 0,
      shape: { kind: 'point' },
      externalForceFn: (px, _py, _pz, _vx, _vy, _vz, outAcc) => {
        calls++;
        // Pull strongly toward origin along -X
        outAcc.set(-px * 10, 0, 0);
      },
    });

    emitter.burst(8);
    expect(emitter.activeCount).toBe(8);

    for (let i = 0; i < 15; i++) {
      emitter.update(1 / 60);
    }

    expect(calls).toBeGreaterThanOrEqual(8 * 15);
    const slice = emitter.getActiveInstanceSlice();
    // First particle X moved significantly inward from x = 4 toward 0
    expect(slice[0]).toBeLessThan(3.4);
  });
});
