import { describe, it, expect } from 'vitest';
import { ThinDisk } from '@ure/physics';
import { packDiskDensity, packKerrVolume } from '@ure/renderer-core/experimental';
import { OrbitGravity } from '../../apps/examples/pelican-ride/src/orbit-gravity';

describe('Orbit gravitational coupling', () => {
  it('keeps the hover controller bounded and reuses the same force field during a stop', () => {
    const g = new OrbitGravity();
    const free = new OrbitGravity();
    free.field.enabled = false;
    for (let i = 0; i <= 240; i++) {
      for (const sim of [free, g]) sim.sample(57 + i / 60, 60, -300, 100, 100);
      expect(Math.hypot(g.x, g.y)).toBeLessThan(45);
    }
    expect(free.x).toBe(0);
    expect(g.x).toBeGreaterThan(5);
    expect(g.y).toBeLessThan(0);
    const x = g.x,
      mass = g.disk.mass;
    g.sample(61, 60, -300, 100, 100);
    expect(g.x).toBe(x);
    expect(g.disk.mass).toBe(mass);
  }, 30000);
  it('agrees across tick batching, replay and renderer density encoding', () => {
    const a = new OrbitGravity(),
      b = new OrbitGravity();
    const out = new Float32Array(514);
    for (let i = 0; i <= 60; i++) a.sample(57 + i / 60, 57 + i / 60, -500, 130, 106);
    b.sample(58, 58, -500, 130, 106);
    expect(a.disk.volume).toEqual(b.disk.volume);
    const packed = new Float32Array(802);
    expect(packKerrVolume(packed, 1, a.disk.volume, a.disk.intensity)).toBe(true);
    expect(packed[801]).toBe(0);
    expect(packed[0]).toBe(0);
    expect(packed.every((x) => Number.isInteger(x) && x >= 0 && x < 16777216)).toBe(true);
    const sheet = new ThinDisk();
    expect(a.x).toBeCloseTo(b.x, 8);
    expect(packDiskDensity(out, 1, sheet.density)).toBe(true);
    expect(out[0]).toBe(0);
    expect(out[513]).toBe(0);
    expect(packDiskDensity(out, 0, new Float64Array(7))).toBe(false);
    for (let i = 0; i < sheet.density.length; i++) {
      const word = out[1 + Math.floor(i / 3)] ?? 0;
      const density = sheet.density[i] ?? 0;
      const expected = Math.round(255 * (1 - 1 / (1 + 1.8 * density)));
      if (((word >> ((i % 3) * 8)) & 255) !== expected) throw Error('bad density at ' + i);
    }
  });
});
