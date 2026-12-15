import { bench, describe } from 'vitest';
import { Vector3 } from '@ure/math';
import {
  type BroadPhasePair,
  PhysicsWorld,
  SpatialHashBroadPhase,
  SweepAndPruneBroadPhase,
  createBoxShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';
import {
  PHYSICS_120_DT,
  PHYSICS_120_SETTLE_STEPS,
  createPhysics120World,
} from './physics-120-workload';

function buildBenchmarkWorld(useSpatialHash: boolean): PhysicsWorld {
  const world = new PhysicsWorld({
    broadPhase: useSpatialHash ? new SpatialHashBroadPhase(2.5) : new SweepAndPruneBroadPhase(),
    solverIterations: 6,
  });
  world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });

  for (let i = 0; i < 80; i++) {
    const gx = (i % 8) * 1.15 - 4;
    const gz = Math.floor(i / 8) * 1.15 - 5;
    const gy = 0.8 + (i % 3) * 1.2;
    world.addBody({
      id: `body-${i}`,
      shape: i % 2 === 0 ? createSphereShape(0.45) : createBoxShape(0.45, 0.45, 0.45),
      position: { x: gx, y: gy, z: gz },
      mass: 1,
      allowSleep: false, // keep all 80 dynamic bodies active to stress full pipeline
    });
  }
  return world;
}

const sapWorld = buildBenchmarkWorld(false);
const hashWorld = buildBenchmarkWorld(true);

describe('@ure/physics 80-body active simulation benchmarks', () => {
  bench('PhysicsWorld.step(1/60) — 80 active bodies (SweepAndPrune)', () => {
    sapWorld.step(1 / 60);
  });

  bench('PhysicsWorld.step(1/60) — 80 active bodies (SpatialHash)', () => {
    hashWorld.step(1 / 60);
  });
});

function sweepCase(enabled: boolean, offset: number) {
  const world = new PhysicsWorld({ gravity: null, sphereBoxSweep: enabled });
  for (let i = 0; i < 32; i++) {
    world.addBody({
      id: 'box' + i,
      type: 'static',
      position: { x: i * 0.5, y: offset, z: offset },
      shape: createBoxShape(0.05, 1, 1),
    });
  }
  const ball = world.addBody({
    id: 'ball',
    shape: createSphereShape(0.1),
    linearDamping: 0,
    allowSleep: false,
  });
  return () => {
    ball.position.set(-1, 0, 0);
    ball.linearVelocity.set(1080, 0, 0);
    world.step(1 / 60);
  };
}
describe('Fast sphere vs 32 static boxes', () => {
  bench('Discrete pass', sweepCase(false, 0));
  bench('Sweep all candidates', sweepCase(true, 0));
  bench('Sweep corner misses', sweepCase(true, 1.08));
  bench('Sweep AABB rejects', sweepCase(true, 2));
});

describe('Spatial hash broad phase', () => {
  const grid = new SpatialHashBroadPhase(2.5);
  const inputs = buildBenchmarkWorld(true).getBodies();
  const pairs: BroadPhasePair[] = [];
  grid.computePairs(inputs, pairs);
  bench('SpatialHash.computePairs (80 active bodies + ground, warmed slots)', () => {
    grid.computePairs(inputs, pairs);
  });
});

function buildPrewarmed120World(allowSleep: boolean): PhysicsWorld {
  const world = createPhysics120World(allowSleep);
  for (let i = 0; i < PHYSICS_120_SETTLE_STEPS; i++) {
    world.step(PHYSICS_120_DT);
  }
  return world;
}

const active120World = buildPrewarmed120World(false);
const sleep120World = buildPrewarmed120World(true);

describe('@ure/physics 120-body active vs natural-sleep (seeded 1/60s)', () => {
  bench('Physics: 120 bodies active steady step (allowSleep=false, 1/60s)', () => {
    active120World.step(PHYSICS_120_DT);
  });

  bench('Physics: 120 bodies natural-sleep steady step (allowSleep=true, 1/60s)', () => {
    sleep120World.step(PHYSICS_120_DT);
  });
});
