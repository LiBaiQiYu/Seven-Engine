import { describe, expect, it } from 'vitest';
import { Ray, Vector3 } from '@ure/math';
import {
  type PhysicsContactEvent,
  PhysicsWorld,
  SpatialHashBroadPhase,
  createBoxShape,
  createCapsuleShape,
  createHeightfieldShape,
  createPlaneShape,
  createSphereShape,
  sampleHeightfieldSurface,
} from '@ure/physics';

/** Build a smooth high-ground ramp: x <= -2 -> y = 3m (high ground); -2..+2 -> slope; x >= +2 -> y = 0m (low ground). */
function createHighGroundRampHeightfield() {
  const widthSamples = 17;
  const depthSamples = 17;
  const worldWidth = 16;
  const worldDepth = 16;
  const heights = new Float32Array(widthSamples * depthSamples);
  for (let gz = 0; gz < depthSamples; gz++) {
    for (let gx = 0; gx < widthSamples; gx++) {
      const wx = -worldWidth * 0.5 + (gx / (widthSamples - 1)) * worldWidth;
      let y = 0;
      if (wx <= -2) y = 3;
      else if (wx < 2) y = 3 * (1 - (wx + 2) / 4);
      heights[gz * widthSamples + gx] = y;
    }
  }
  return createHeightfieldShape({ widthSamples, depthSamples, worldWidth, worldDepth, heights });
}

describe('@ure/physics HeightfieldShape NarrowPhase & Raycast', () => {
  it('rolls spheres downhill on sloped heightfields and supports boxes & capsules on high ground', () => {
    const hf = createHighGroundRampHeightfield();
    const world = new PhysicsWorld();
    world.addBody({ id: 'terrain', shape: hf, material: { restitution: 0.1, friction: 0.25 } });

    // Sphere dropped onto the sloped ramp at x = 0 (surface height = 1.5m) -> should roll toward +X low ground
    const ball = world.addBody({
      id: 'ball',
      shape: createSphereShape(0.4),
      position: { x: 0, y: 2.3, z: 0 },
      mass: 1,
      material: { restitution: 0.1, friction: 0.15 },
    });

    // Box dropped on flat high ground (x = -5, y_surf = 3.0)
    const crate = world.addBody({
      id: 'crate',
      shape: createBoxShape(0.4, 0.4, 0.4),
      position: { x: -5, y: 4.0, z: 0 },
      mass: 1,
    });

    // Capsule dropped on flat high ground (x = -5, z = 3, y_surf = 3.0)
    const hero = world.addBody({
      id: 'hero',
      shape: createCapsuleShape(0.35, 0.5),
      position: { x: -5, y: 4.5, z: 3 },
      mass: 1,
      lockRotation: true,
    });

    for (let i = 0; i < 120; i++) world.step(1 / 60);

    // Ball rolled downhill into +X territory without falling through the terrain
    expect(ball.position.x).toBeGreaterThan(1.5);
    const ballGround = sampleHeightfieldSurface(
      hf,
      Vector3.ZERO,
      ball.position.x,
      ball.position.z,
      new Vector3(),
    );
    expect(ballGround).not.toBeNull();
    expect(ball.position.y).toBeGreaterThan((ballGround ?? 0) + 0.25);

    // Box and capsule rest cleanly on the 3.0m high-ground plateau
    expect(crate.position.y).toBeCloseTo(3.4, 1);
    expect(hero.position.y).toBeCloseTo(3.85, 1);
  });

  it('performs exact Heightfield raycasting for terrain picking and high-ground LOS occlusion', () => {
    const hf = createHighGroundRampHeightfield();
    const world = new PhysicsWorld({ broadPhase: new SpatialHashBroadPhase(4) });
    world.addBody({ id: 'terrain', shape: hf });

    // Vertical downward ray at x = 0 (midpoint of ramp, exact surface height = 1.5m)
    const downHit = world.raycast(new Ray(new Vector3(0, 10, 0), new Vector3(0, -1, 0)));
    expect(downHit).not.toBeNull();
    expect(downHit?.body.id).toBe('terrain');
    expect(downHit?.point.y).toBeCloseTo(1.5, 4);
    expect(downHit?.normal.x).toBeGreaterThan(0.4); // slope faces +X/+Y

    // Low-ground viewer (x=+4, eye y=1.2) looking horizontally toward high ground (x=-4, y=1.2) -> BLOCKED by ramp
    const lowLos = world.raycast(new Ray(new Vector3(4, 1.2, 0), new Vector3(-1, 0, 0)), {
      maxDistance: 8,
    });
    expect(lowLos).not.toBeNull();
    expect(lowLos?.body.id).toBe('terrain');

    // High-ground viewer (x=-4, eye y=4.2) looking toward low-ground target (x=+4, y=1.2) -> CLEAR line of sight
    const dirToLow = new Vector3(8, -3, 0).normalize();
    const highLos = world.raycast(new Ray(new Vector3(-4, 4.2, 0), dirToLow), {
      maxDistance: 8.5,
    });
    expect(highLos).toBeNull();
  });
});

describe('@ure/physics Collision & Trigger Lifecycle Events (enter / stay / exit)', () => {
  it('emits deduplicated collision enter/stay/exit and non-blocking kinematic/dynamic trigger events', () => {
    const world = new PhysicsWorld({ gravity: { x: 0, y: -9.81, z: 0 } });
    world.addBody({
      id: 'ground',
      shape: createPlaneShape(Vector3.UP, 0),
      material: { restitution: 0, friction: 0.6 },
    });

    // Static trigger sensor volume centered at (4, 1, 0), half-extents (1, 1, 1)
    world.addBody({
      id: 'sensor-zone',
      shape: createBoxShape(1, 1, 1),
      position: { x: 4, y: 1, z: 0 },
      isTrigger: true,
    });

    // Kinematic unit moving at +6 m/s through the sensor from x = 2 -> x = 6
    const runner = world.addBody({
      id: 'runner',
      type: 'kinematic',
      shape: createSphereShape(0.4),
      position: { x: 2.0, y: 1.0, z: 0 },
      linearVelocity: { x: 6, y: 0, z: 0 },
    });

    // Dynamic box dropping onto the ground plane (solid collision, zero bounce)
    const box = world.addBody({
      id: 'crate',
      shape: createBoxShape(0.5, 0.5, 0.5),
      position: { x: -3, y: 0.8, z: 0 },
      mass: 1,
      material: { restitution: 0, friction: 0.6 },
    });

    const triggerPhases: string[] = [];
    const collisionPhases: string[] = [];
    world.onTrigger((ev: PhysicsContactEvent) => {
      if (ev.bodyA.id === 'runner' || ev.bodyB.id === 'runner') {
        triggerPhases.push(ev.phase);
      }
    });
    world.onCollision((ev: PhysicsContactEvent) => {
      if (ev.bodyA.id === 'crate' || ev.bodyB.id === 'crate') {
        collisionPhases.push(ev.phase);
      }
    });

    // Simulate 1.0s: runner enters sensor, stays inside, exits without velocity alteration; crate lands on ground
    for (let i = 0; i < 60; i++) {
      world.step(1 / 60);
    }

    // Runner passed smoothly through trigger with zero blocking force
    expect(runner.position.x).toBeCloseTo(8.0, 2);
    expect(triggerPhases[0]).toBe('enter');
    expect(triggerPhases).toContain('stay');
    expect(triggerPhases.at(-1)).toBe('exit');
    expect(triggerPhases.filter((p) => p === 'enter')).toHaveLength(1);
    expect(triggerPhases.filter((p) => p === 'exit')).toHaveLength(1);

    // Box emitted exactly 1 enter followed by stays on ground plane (deduplicated across 4 box corners)
    expect(collisionPhases[0]).toBe('enter');
    expect(collisionPhases.filter((p) => p === 'enter')).toHaveLength(1);

    // Lift box off ground -> emits exactly 1 collision exit
    box.wakeUp();
    box.position.set(-3, 5, 0);
    box.updateDerivedState();
    world.step(1 / 60);
    expect(collisionPhases.at(-1)).toBe('exit');
  });

  it('keeps sleeping dynamic bodies in trigger stay state without spurious exit', () => {
    const world = new PhysicsWorld({ sleepTimeThreshold: 0.1 });
    world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });
    world.addBody({
      id: 'zone',
      shape: createBoxShape(2, 2, 2),
      position: { x: 0, y: 1, z: 0 },
      isTrigger: true,
    });
    const sleeper = world.addBody({
      id: 'sleeper',
      shape: createBoxShape(0.4, 0.4, 0.4),
      position: { x: 0, y: 0.41, z: 0 },
      mass: 1,
    });

    let exits = 0;
    world.onTrigger((ev) => {
      if (ev.phase === 'exit') exits++;
    });

    for (let i = 0; i < 45; i++) world.step(1 / 60);
    expect(sleeper.sleeping).toBe(true);
    expect(exits).toBe(0);
  });
});
