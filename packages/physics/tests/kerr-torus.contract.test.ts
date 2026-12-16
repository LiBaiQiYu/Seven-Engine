import { describe, expect, it } from 'vitest';
import { KerrTorus } from '@ure/physics';

describe('fixed Kerr torus', () => {
  it('balances mass and Killing energy and keeps the discrete field solenoidal', () => {
    const torus = new KerrTorus();
    const mass = torus.mass,
      energy = torus.energy;
    const initial = torus.volume.slice();
    for (let n = 0; n < 1200; n++) {
      torus.step();
      if (n % 60 === 0) expect(torus.magneticDivergence).toBeLessThan(1e-13);
    }
    expect(torus.recoveryFailures).toBe(0);
    expect(torus.time).toBe(30);
    expect(Math.abs(torus.mass - mass - torus.boundaryMass) / mass).toBeLessThan(1e-10);
    expect(Math.abs(torus.energy - energy - torus.boundaryEnergy) / energy).toBeLessThan(1e-9);
    expect(torus.volume[2]).not.toEqual(initial[2]);
    expect(torus.volume.every((x, i) => Number.isFinite(x) && (i % 6 > 1 || x > 0))).toBe(true);
    for (let i = 3; i < torus.volume.length; i += 6)
      expect(
        Math.hypot(torus.volume[i] ?? 0, torus.volume[i + 1] ?? 0, torus.volume[i + 2] ?? 0),
      ).toBeLessThan(1);
  }, 30000);
  it('replays gas and multiple scattering in place for opposite and vanishing spin', () => {
    for (const spin of [-0.998, 0, 0.998]) {
      const torus = new KerrTorus(spin);
      const view = torus.volume,
        light = torus.intensity;
      for (let i = 0; i < 12; i++) torus.step();
      const state = view.slice(),
        j = torus.intensity.slice();
      expect(torus.radiationResidual).toBeLessThan(1e-6);
      expect(j.every((x) => x > 0 && Number.isFinite(x))).toBe(true);
      torus.reset();
      for (let i = 0; i < 12; i++) torus.step();
      expect(torus.volume).toBe(view);
      expect(torus.intensity).toBe(light);
      expect(view).toEqual(state);
      expect(light).toEqual(j);
    }
    expect(() => new KerrTorus(1)).toThrow(RangeError);
    expect(() => new KerrTorus(NaN)).toThrow(RangeError);
  });
});
