import { bench, describe } from 'vitest';
import { Vector3 } from '@ure/math';
import {
  PhysicsWorld,
  SpatialHashBroadPhase,
  SweepAndPruneBroadPhase,
  createBoxShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';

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
