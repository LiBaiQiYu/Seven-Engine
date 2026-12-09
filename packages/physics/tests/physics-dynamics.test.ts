import { describe, expect, it } from 'vitest';
import { Quaternion, Ray, Vector3, degToRad } from '@ure/math';
import {
  DistanceConstraint,
  PhysicsWorld,
  RadialField,
  VortexField,
  WindField,
  createBoxShape,
  createCapsuleShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';

describe('@ure/physics rigid body dynamics & collisions', () => {
  it('integrates free fall accurately and bounces an elastic sphere off a static plane', () => {
    const world = new PhysicsWorld({ gravity: { x: 0, y: -10, z: 0 } });
    world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });

    const ball = world.addBody({
      id: 'ball',
      shape: createSphereShape(0.5),
      position: { x: 0, y: 5, z: 0 },
      mass: 1,
      linearDamping: 0,
      material: { restitution: 0.8, friction: 0.2 },
    });

    // After 0.5s free fall from y=5 under g=-10: y ~ 5 - 0.5*10*0.25 = 3.75
    for (let i = 0; i < 30; i++) {
      world.step(1 / 60);
    }
    expect(ball.position.y).toBeGreaterThan(3.4);
    expect(ball.position.y).toBeLessThan(3.95);
    expect(ball.linearVelocity.y).toBeLessThan(-4.5);

    // Continue until impact & rebound
    let bouncedUp = false;
    for (let i = 0; i < 90; i++) {
      world.step(1 / 60);
      if (ball.linearVelocity.y > 1.0) {
        bouncedUp = true;
        break;
      }
    }
    expect(bouncedUp).toBe(true);
    expect(ball.position.y).toBeGreaterThanOrEqual(0.45);
  });

  it('stabilizes stacked oriented boxes, capsules, and sphere-box collisions until sleep', () => {
    const world = new PhysicsWorld({ solverIterations: 10 });
    world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });

    const boxBottom = world.addBody({
      id: 'box-bottom',
      shape: createBoxShape(0.5, 0.5, 0.5),
      position: { x: 0, y: 0.55, z: 0 },
      mass: 2,
      material: { restitution: 0.05, friction: 0.7 },
    });
    const boxTop = world.addBody({
      id: 'box-top',
      shape: createBoxShape(0.5, 0.5, 0.5),
      position: { x: 0, y: 1.65, z: 0 },
      mass: 1,
      material: { restitution: 0.05, friction: 0.7 },
    });
    const capsule = world.addBody({
      id: 'capsule',
      shape: createCapsuleShape(0.4, 0.5),
      position: { x: 3, y: 1.2, z: 0 },
      mass: 1.5,
      material: { restitution: 0.1, friction: 0.6 },
    });
    const sphere = world.addBody({
      id: 'sphere-hit',
      shape: createSphereShape(0.4),
      position: { x: -3, y: 0.5, z: 0 },
      linearVelocity: { x: 6, y: 0, z: 0 },
      mass: 1,
    });
    const wallBox = world.addBody({
      id: 'wall',
      type: 'static',
      shape: createBoxShape(0.5, 1.5, 1.5),
      position: { x: -1.5, y: 1.5, z: 0 },
      material: { restitution: 0.7, friction: 0.2 },
    });
    expect(wallBox.isStatic).toBe(true);

    for (let i = 0; i < 240; i++) {
      world.step(1 / 60);
    }

    // Bottom box sits near y=0.5, top box sits near y=1.5 without sinking
    expect(boxBottom.position.y).toBeCloseTo(0.5, 1);
    expect(boxTop.position.y).toBeCloseTo(1.5, 1);
    expect(boxBottom.sleeping).toBe(true);
    expect(boxTop.sleeping).toBe(true);

    // Capsule rests safely above ground (y >= radius)
    expect(capsule.position.y).toBeGreaterThanOrEqual(0.35);

    // Sphere bounced back to negative X after hitting the static wall box
    expect(sphere.position.x).toBeLessThan(-1.5);
  });

  it('applies ForceFields (Radial, Vortex, Wind) and DistanceConstraint accurately', () => {
    const world = new PhysicsWorld({ gravity: null });

    const a = world.addBody({
      id: 'a',
      shape: createSphereShape(0.5),
      position: { x: 3, y: 0, z: 0 },
      mass: 1,
      linearDamping: 0,
    });
    const repulsor = new RadialField({ x: 0, y: 0, z: 0 }, -20, 10);
    world.addForceField(repulsor);
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    expect(a.position.x).toBeGreaterThan(3.3);

    world.removeForceField(repulsor);
    const vortex = new VortexField({
      center: Vector3.ZERO,
      swirlStrength: 20,
      pullStrength: 0,
      liftStrength: 0,
    });
    world.addForceField(vortex);
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    expect(Math.abs(a.linearVelocity.z)).toBeGreaterThan(0.5);

    world.removeForceField(vortex);
    const wind = new WindField({ x: 0, y: 10, z: 0 }, 2);
    world.addForceField(wind);
    for (let i = 0; i < 30; i++) world.step(1 / 60);
    expect(a.linearVelocity.y).toBeGreaterThan(1);

    // DistanceConstraint keeps tethered body at fixed distance from static anchor
    const anchor = world.addBody({
      id: 'anchor',
      type: 'static',
      shape: createSphereShape(0.2),
      position: { x: 0, y: 10, z: 0 },
    });
    const bob = world.addBody({
      id: 'bob',
      shape: createSphereShape(0.2),
      position: { x: 4, y: 10, z: 0 },
      mass: 1,
    });
    world.addConstraint(new DistanceConstraint('rope', anchor, bob, 2.0, 0.9));
    for (let i = 0; i < 40; i++) world.step(1 / 60);
    expect(bob.position.distanceTo(anchor.position)).toBeCloseTo(2.0, 1);
  });

  it('performs accurate analytic raycasts across Plane, Sphere, rotated Box, and Capsule', () => {
    const world = new PhysicsWorld({ gravity: null });
    world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });
    world.addBody({ id: 'sphere', shape: createSphereShape(1), position: { x: 0, y: 2, z: 0 } });
    world.addBody({
      id: 'rot-box',
      shape: createBoxShape(1, 1, 1),
      position: { x: 0, y: 2, z: -5 },
      rotation: new Quaternion().fromAxisAngle(Vector3.UP, degToRad(45)),
    });
    world.addBody({
      id: 'cap',
      shape: createCapsuleShape(0.5, 1),
      position: { x: 0, y: 2, z: -10 },
    });

    const ray = new Ray({ x: 0, y: 2, z: 5 }, Vector3.FORWARD);
    const first = world.raycast(ray);
    expect(first?.body.id).toBe('sphere');
    expect(first?.distance).toBeCloseTo(4, 4);
    expect(first?.normal.equals({ x: 0, y: 0, z: 1 }, 1e-4)).toBe(true);

    const all = world.raycastAll(ray);
    expect(all.map((h) => h.body.id)).toEqual(['sphere', 'rot-box', 'cap']);
    // Rotated unit box corner extends sqrt(2) toward +Z from z=-5 -> hit at z = -5 + sqrt(2), dist = 10 - sqrt(2)
    expect(all[1]?.distance).toBeCloseTo(10 - Math.SQRT2, 3);
    expect(all[2]?.distance).toBeCloseTo(14.5, 3);

    // Downward ray hits ground plane
    const downHit = world.raycast(new Ray({ x: 5, y: 4, z: 5 }, { x: 0, y: -1, z: 0 }));
    expect(downHit?.body.id).toBe('ground');
    expect(downHit?.distance).toBeCloseTo(4, 4);
  });
});
