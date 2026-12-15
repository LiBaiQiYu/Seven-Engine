import { expect, it } from 'vitest';
import { SeededRandom, Vector3 } from '@ure/math';
import {
  PhysicsWorld,
  RigidBody,
  SpatialHashBroadPhase,
  SweepAndPruneBroadPhase,
  createBoxShape,
  createSphereShape,
  createPlaneShape,
  createHeightfieldShape,
  type BroadPhasePair,
  type IBroadPhase,
} from '@ure/physics';

function pairs(phase: IBroadPhase, bodies: RigidBody[], out: BroadPhasePair[] = []) {
  const n = phase.computePairs(bodies, out);
  return out
    .slice(0, n)
    .map(({ bodyA, bodyB }) => [bodyA.id, bodyB.id].sort().join('/'))
    .sort();
}

it('matches SAP without duplicates across negative, dense, sparse and moving cells', () => {
  const rng = new SeededRandom(604);
  const hash = new SpatialHashBroadPhase(1);
  const sap = new SweepAndPruneBroadPhase();
  const out: BroadPhasePair[] = [];
  const bodies = [
    new RigidBody({ id: 'plane', shape: createPlaneShape(Vector3.UP, 0) }),
    new RigidBody({
      id: 'terrain',
      shape: createHeightfieldShape({
        widthSamples: 3,
        depthSamples: 3,
        worldWidth: 8,
        worldDepth: 8,
        heights: new Float32Array(9),
      }),
    }),
    ...Array.from({ length: 96 }, (_, i) => {
      const b = new RigidBody({
        id: String(i),
        shape: i % 2 ? createSphereShape(0.5) : createBoxShape(1.25, 0.5, 0.75),
        type: i % 7 === 0 ? 'static' : i % 5 === 0 ? 'kinematic' : 'dynamic',
        isTrigger: i % 11 === 0,
        collisionGroup: 1 << (i % 3),
        collisionMask: i % 4 === 0 ? 2 : 7,
      });
      b.sleeping = i % 13 === 0;
      return b;
    }),
  ];
  for (const size of [100, 1, 4, 2, 20, 1]) {
    for (const b of bodies.slice(2)) {
      b.position.set(
        rng.nextRange(-size, size),
        rng.nextRange(-size, size),
        rng.nextRange(-size, size),
      );
      b.updateDerivedState();
    }
    const actual = pairs(hash, bodies, out);
    expect(actual).toEqual(pairs(sap, bodies));
    expect(new Set(actual).size).toBe(actual.length);
    expect(hash.computePairs([], out)).toBe(0);
  }
});

it('preserves the order of first shared cell and insertion including exact boundaries', () => {
  const hash = new SpatialHashBroadPhase(1);
  const bodies = [1.5, -1.5, -1.5, 0].map(
    (x, i) =>
      new RigidBody({
        id: String(i),
        shape: createBoxShape(i === 3 ? 1 : 0.5, 1, 1),
        position: { x, y: 0, z: 0 },
      }),
  );
  const out: BroadPhasePair[] = [];
  for (let i = 0; i < 3; i++) {
    const count = hash.computePairs(bodies, out);
    expect(out.slice(0, count).map((p) => p.bodyA.id + p.bodyB.id)).toEqual([
      '21',
      '31',
      '32',
      '30',
    ]);
  }
});

it('distinguishes cells that differ by 2^32 and reuses caller-owned pair records', () => {
  const hash = new SpatialHashBroadPhase(1);
  const bodies = [0, 2 ** 32, 0, 2 ** 32].map(
    (x, i) =>
      new RigidBody({ id: String(i), shape: createSphereShape(0.1), position: { x, y: 0, z: 0 } }),
  );
  const out: BroadPhasePair[] = [];
  expect(pairs(hash, bodies, out)).toEqual(['0/2', '1/3']);
  const first = out[0];
  expect(hash.computePairs(bodies.slice(1), out)).toBe(1);
  expect(out[0]).toBe(first);
  expect(out[0]?.bodyA.id).toBe('3');
});

it('keeps a stable capacity while moving and explicitly drops storage on release', () => {
  const hash = new SpatialHashBroadPhase(1);
  const out: BroadPhasePair[] = [];
  const bodies = Array.from(
    { length: 80 },
    (_, i) => new RigidBody({ id: String(i), shape: createSphereShape(0.5) }),
  );
  expect(hash.capacityBytes).toBe(0);
  hash.computePairs(bodies.slice(0, 2), out);
  const small = hash.capacityBytes;
  const n = hash.computePairs(bodies, out);
  const peak = hash.capacityBytes;
  expect(peak).toBeGreaterThan(small);
  expect(peak).toBe(1024 * 40 + 128 * 4);
  for (let frame = 0; frame < 50; frame++) {
    for (const body of bodies) {
      body.position.x = frame * 10 - 200;
      body.updateDerivedState();
    }
    expect(hash.computePairs(bodies, out)).toBe(n);
    expect(hash.capacityBytes).toBe(peak);
  }
  expect(hash.computePairs([], out)).toBe(0);
  expect(hash.computePairs(bodies.slice(0, 2), out)).toBe(1);
  expect(hash.computePairs(bodies, out)).toBe(n);
  hash.release();
  hash.release();
  expect(hash.capacityBytes).toBe(0);
  expect(hash.computePairs(bodies, out)).toBe(n);
});

it('bounds oversized grid work and retains the first shared cell order', () => {
  const hash = new SpatialHashBroadPhase(1);
  const out: BroadPhasePair[] = [];
  const bodies = [4, -2, 2, 0].map(
    (x, i) =>
      new RigidBody({
        id: String(i),
        shape: i === 3 ? createBoxShape(1e6, 1, 1) : createSphereShape(0.5),
        position: { x, y: 0, z: 0 },
      }),
  );
  expect(hash.computePairs(bodies, out)).toBe(3);
  expect(out.map((p) => p.bodyB.id)).toEqual(['1', '2', '0']);
  expect(hash.capacityBytes).toBe(0);
});

it('dispatches one trigger per pair in first-shared-cell order across enter, stay and exit', () => {
  const world = new PhysicsWorld({ gravity: null, broadPhase: new SpatialHashBroadPhase(1) });
  for (const x of [1.4, -1.4]) {
    world.addBody({
      id: x > 0 ? 'right' : 'left',
      type: 'static',
      shape: createBoxShape(0.5, 1, 1),
      position: { x, y: 0, z: 0 },
    });
  }
  const sensor = world.addBody({
    id: 'sensor',
    type: 'dynamic',
    isTrigger: true,
    shape: createBoxShape(1, 1, 1),
  });
  const events: string[] = [];
  world.onTrigger((e) => events.push(e.phase + ' ' + e.bodyA.id));
  world.step(1 / 60);
  world.step(1 / 60);
  sensor.position.x = 10;
  world.step(1 / 60);
  expect(events).toEqual([
    'enter left',
    'enter right',
    'stay left',
    'stay right',
    'exit left',
    'exit right',
  ]);
});
