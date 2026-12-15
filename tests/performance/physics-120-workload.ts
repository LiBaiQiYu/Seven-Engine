import { SeededRandom, Vector3 } from '@ure/math';
import {
  PhysicsWorld,
  type PhysicsStepStats,
  createBoxShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';

export const PHYSICS_120_SEED = 12042;
export const PHYSICS_120_DT = 1 / 60;
export const PHYSICS_120_BODY_COUNT = 120;
export const PHYSICS_120_SETTLE_STEPS = 300;
export const PHYSICS_120_CHECKPOINTS = [1, 30, 60, 120, 180, 240, 300, 360] as const;

export interface Physics120StepSample {
  readonly step: number;
  readonly activeBodyCount: number;
  readonly sleepingBodyCount: number;
  readonly contactCount: number;
  readonly broadPhasePairs: number;
}

/**
 * Builds a deterministic 120-dynamic-body rigid body world from a fixed seed.
 * Both active (`allowSleep: false`) and natural-sleep (`allowSleep: true`) workloads
 * share the exact same initial positions, velocities, shapes, and ground plane.
 */
export function createPhysics120World(
  allowSleep: boolean,
  seed: number = PHYSICS_120_SEED,
): PhysicsWorld {
  const rng = new SeededRandom(seed);
  const world = new PhysicsWorld();
  world.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });

  for (let i = 0; i < PHYSICS_120_BODY_COUNT; i++) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    const jitterX = rng.nextRange(-0.12, 0.12);
    const jitterY = rng.nextRange(0, 0.2);
    const jitterZ = rng.nextRange(-0.12, 0.12);
    const vx = rng.nextRange(-0.1, 0.1);
    const vz = rng.nextRange(-0.1, 0.1);

    world.addBody({
      id: `b-${i}`,
      shape: i % 2 === 0 ? createBoxShape(0.4, 0.4, 0.4) : createSphereShape(0.4),
      position: {
        x: (col - 4.5) * 1.15 + jitterX,
        y: 0.65 + (row % 4) * 0.85 + jitterY,
        z: (row - 5.5) * 1.15 + jitterZ,
      },
      linearVelocity: { x: vx, y: 0, z: vz },
      mass: 1,
      allowSleep,
    });
  }

  return world;
}

/**
 * Advances a seeded 120-body world for a fixed number of `1/60s` steps and records
 * per-step active/sleeping body counts, contact counts, and broad-phase pairs.
 */
export function recordPhysics120TimeSeries(
  allowSleep: boolean,
  steps: number = PHYSICS_120_SETTLE_STEPS,
  seed: number = PHYSICS_120_SEED,
): Physics120StepSample[] {
  const world = createPhysics120World(allowSleep, seed);
  const samples: Physics120StepSample[] = [];

  for (let step = 1; step <= steps; step++) {
    const stats: PhysicsStepStats = world.step(PHYSICS_120_DT);
    samples.push({
      step,
      activeBodyCount: stats.dynamicBodyCount - stats.sleepingBodyCount,
      sleepingBodyCount: stats.sleepingBodyCount,
      contactCount: stats.contactCount,
      broadPhasePairs: stats.broadPhasePairs,
    });
  }

  return samples;
}
