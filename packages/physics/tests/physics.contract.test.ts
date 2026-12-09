import { describe, expect, it } from 'vitest';
import {
  type IBroadPhase,
  PhysicsWorld,
  SpatialHashBroadPhase,
  SweepAndPruneBroadPhase,
  createBoxShape,
  createCapsuleShape,
  createPlaneShape,
  createSphereShape,
} from '@ure/physics';
import { Vector3 } from '@ure/math';

/**
 * Black-box pluggability contract tests (ADR-0003 & ADR-0005):
 * Prove that different `IBroadPhase` implementations (Sweep-and-Prune vs Spatial Hash)
 * produce consistent physical behavior and can be swapped freely without touching callers.
 */
describe('Contract: Pluggable IBroadPhase interchangeability', () => {
  const runScenario = (broadPhase: IBroadPhase) => {
    const world = new PhysicsWorld({ broadPhase, solverIterations: 8 });
    world.addBody({ id: 'floor', shape: createPlaneShape(Vector3.UP, 0) });

    const s1 = world.addBody({
      id: 's1',
      shape: createSphereShape(0.5),
      position: { x: -1.5, y: 1.5, z: 0 },
      linearVelocity: { x: 4, y: 0, z: 0 },
      mass: 1,
      material: { restitution: 0.6, friction: 0.3 },
    });
    const s2 = world.addBody({
      id: 's2',
      shape: createSphereShape(0.5),
      position: { x: 1.5, y: 1.5, z: 0 },
      linearVelocity: { x: -4, y: 0, z: 0 },
      mass: 1,
      material: { restitution: 0.6, friction: 0.3 },
    });
    const box = world.addBody({
      id: 'box',
      shape: createBoxShape(0.5, 0.5, 0.5),
      position: { x: 0, y: 3, z: 2 },
      mass: 1.5,
    });
    const cap = world.addBody({
      id: 'cap',
      shape: createCapsuleShape(0.35, 0.4),
      position: { x: 0, y: 2, z: -2 },
      mass: 1,
    });

    for (let i = 0; i < 90; i++) {
      world.step(1 / 60);
    }

    return {
      s1x: s1.position.x,
      s2x: s2.position.x,
      boxY: box.position.y,
      capY: cap.position.y,
      stats: world.getStats(),
      debugBodies: world.getDebugSnapshot().bodies.length,
    };
  };

  it('produces matching simulation results across SweepAndPruneBroadPhase and SpatialHashBroadPhase', () => {
    const sap = runScenario(new SweepAndPruneBroadPhase());
    const hash = runScenario(new SpatialHashBroadPhase(3));

    // Spheres collided head-on and rebounded apart symmetrically
    expect(sap.s1x).toBeLessThan(-0.5);
    expect(sap.s2x).toBeGreaterThan(0.5);

    expect(hash.s1x).toBeCloseTo(sap.s1x, 2);
    expect(hash.s2x).toBeCloseTo(sap.s2x, 2);
    expect(hash.boxY).toBeCloseTo(sap.boxY, 2);
    expect(hash.capY).toBeCloseTo(sap.capY, 2);
    expect(sap.debugBodies).toBe(5);
    expect(hash.debugBodies).toBe(5);
  });
});
