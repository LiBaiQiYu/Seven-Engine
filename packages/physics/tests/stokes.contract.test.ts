import { describe, it, expect } from 'vitest';
import { KerrTorus, StokesRay } from '@ure/physics';

describe('polarized transfer, far side to observer', () => {
  it('reproduces vacuum, thermal equilibrium, redshift and a very thick slab', () => {
    const ray = new StokesRay();
    ray.stokes[0] = 1;
    ray.advance(20, 1);
    expect(ray.stokes[0]).toBe(1);
    ray.absorption[0] = 2;
    ray.emission[0] = 6;
    ray.advance(0.5, 0.5);
    expect(ray.stokes[0]).toBeCloseTo(Math.exp(-1) + (3 / 8) * (1 - Math.exp(-1)), 12);
    ray.advance(100, 1);
    expect(ray.stokes[0]).toBeCloseTo(3, 11);
  });
  it('rotates linear polarization and converts it to circular without changing intensity', () => {
    const ray = new StokesRay();
    ray.stokes.set([1, 1, 0, 0]);
    ray.faraday[2] = Math.PI / 2;
    ray.advance(1, 1);
    expect(ray.stokes[2]).toBeCloseTo(1, 12);
    ray.faraday.set([Math.PI / 2, 0, 0]);
    ray.advance(1, 1);
    expect(ray.stokes[3]).toBeCloseTo(1, 12);
    expect(ray.stokes[0]).toBeCloseTo(1, 12);
  });
  it('matches the two dichroic eigenmodes and samples a live torus', () => {
    const ray = new StokesRay(),
      torus = new KerrTorus();
    ray.stokes[0] = 1;
    ray.absorption.set([1, 0.25, 0, 0]);
    ray.advance(1, 1);
    expect((ray.stokes[0] ?? 0) + (ray.stokes[1] ?? 0)).toBeCloseTo(Math.exp(-1.25), 12);
    expect((ray.stokes[0] ?? 0) - (ray.stokes[1] ?? 0)).toBeCloseTo(Math.exp(-0.75), 12);
    ray.reset();
    torus.coefficients(ray, 20, 1.2);
    ray.advance(2, 1);
    const first = ray.stokes[0] ?? 0;
    expect(first).toBeGreaterThan(0);
    torus.step();
    ray.reset();
    torus.coefficients(ray, 20, 1.2);
    ray.advance(2, 1);
    expect(ray.stokes[0]).not.toBe(first);
    expect(() => torus.coefficients(ray, -1, 1)).toThrow(RangeError);
    expect(() => ray.advance(-1, 1)).toThrow(RangeError);
  });
});
