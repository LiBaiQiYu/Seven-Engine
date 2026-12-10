import { describe, expect, it } from 'vitest';
import { Vector3 } from '@ure/math';
import { PhysicsWorld, RigidBody, SingularityField, createSphereShape } from '@ure/physics';

describe('@ure/physics SingularityField & ForceField.sampleAcceleration', () => {
  it('stays finite at r = 0, clamps peak acceleration, and returns false outside radius', () => {
    const field = new SingularityField({
      center: { x: 2, y: 1, z: -3 },
      radius: 8,
      coreRadius: 0.8,
      pullStrength: 50,
      swirlStrength: 25,
      maxAcceleration: 60,
    });
    const out = new Vector3();

    // Dead center r = 0 -> finite zero acceleration (zero 1/r^2 blowup!)
    expect(field.sampleAcceleration({ x: 2, y: 1, z: -3 }, Vector3.ZERO, out)).toBe(true);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.y)).toBe(true);
    expect(Number.isFinite(out.z)).toBe(true);
    expect(out.length()).toBeLessThan(1e-4);

    // Mid-radius -> inward pull (-X) + tangential swirl (-Z around +Y axis), capped <= maxAcceleration
    expect(field.sampleAcceleration({ x: 5, y: 1, z: -3 }, Vector3.ZERO, out)).toBe(true);
    expect(out.x).toBeLessThan(0);
    expect(Math.abs(out.z)).toBeGreaterThan(0);
    expect(out.length()).toBeLessThanOrEqual(60 + 1e-4);

    // Outside radius -> returns false
    expect(field.sampleAcceleration({ x: 20, y: 1, z: -3 }, Vector3.ZERO, out)).toBe(false);
  });

  it('captures dynamic rigid bodies into stable inward spiral orbits without divergence', () => {
    const world = new PhysicsWorld({ gravity: { x: 0, y: 0, z: 0 } });
    const field = new SingularityField({
      center: { x: 0, y: 2, z: 0 },
      radius: 12,
      coreRadius: 0.9,
      pullStrength: 42,
      swirlStrength: 22,
      damping: 2.2,
    });
    world.addForceField(field);

    const orb = new RigidBody({
      id: 'captured-orb',
      type: 'dynamic',
      mass: 1,
      position: new Vector3(5, 2, 0),
      shape: createSphereShape(0.3),
    });
    world.addBody(orb);

    const initialDist = orb.position.distanceTo(field.center);
    for (let i = 0; i < 120; i++) {
      world.step(1 / 60);
    }

    const finalDist = orb.position.distanceTo(field.center);
    expect(Number.isFinite(finalDist)).toBe(true);
    // Body pulled significantly closer to singularity and swung tangentially around Z
    expect(finalDist).toBeLessThan(initialDist * 0.65);
    expect(Math.abs(orb.position.z)).toBeGreaterThan(0.1);
  });
});
