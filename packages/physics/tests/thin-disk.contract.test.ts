import { describe, it, expect } from 'vitest';
import { ThinDisk } from '@ure/physics';

describe('ThinDisk', () => {
  it('balances all boundary fluxes over a full chapter and retains positive densities', () => {
    const disk = new ThinDisk();
    const initial = disk.mass;
    for (let i = 0; i < 1200; i++) {
      disk.step();
      if (i % 60 === 0)
        expect(disk.density.every((value) => Number.isFinite(value) && value > 0)).toBe(true);
    }
    expect(disk.accreted).toBeGreaterThan(0);
    expect(disk.supplied).toBeGreaterThan(0);
    expect(disk.mass + disk.accreted - disk.supplied).toBeCloseTo(initial, 9);
  });
  it('transports an interior perturbation to neighbors and resets in-place', () => {
    const a = new ThinDisk(),
      b = new ThinDisk();
    const state = a.density;
    const k = 10 * a.sectors;
    state[k] = (state[k] ?? 0) * 1.1;
    a.step();
    b.step();
    for (const n of [-a.sectors, a.sectors, 1, a.sectors - 1])
      expect(state[k + n]).not.toBe(b.density[k + n]);
    a.reset();
    a.step();
    expect(a.density).toBe(state);
    expect(a.density).toEqual(b.density);
  });
});
