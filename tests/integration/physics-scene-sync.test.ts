import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { Quaternion, Vector3 } from '@ure/math';
import {
  PHYSICS_TOKEN,
  PhysicsModule,
  type RigidBody,
  createBoxShape,
  createPlaneShape,
} from '@ure/physics';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';

/**
 * Integration test verifying Physics <-> Scene strict decoupling via an external Sync Adapter
 * and smooth fixed-timestep interpolation (`alpha`).
 */
describe('Integration: Decoupled PhysicsModule <-> SceneModule synchronization', () => {
  it('steps physics in fixedUpdate and interpolates SceneNode transforms cleanly in render(alpha)', async () => {
    const links: Array<{ body: RigidBody; node: SceneNode }> = [];
    const scratchPos = new Vector3();
    const scratchRot = new Quaternion();

    const engine = new Engine({
      config: { logLevel: LogLevel.Silent, fixedDeltaTime: 1 / 60 },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new PhysicsModule())
      .registerModule(new SceneModule('PhysicsDemo'))
      .registerModule({
        name: 'physics-scene-sync-adapter',
        requires: [PHYSICS_TOKEN, SCENE_TOKEN],
        initialize: (ctx) => {
          const physics = ctx.resolve(PHYSICS_TOKEN);
          const scene = ctx.resolve(SCENE_TOKEN);

          physics.addBody({ id: 'ground', shape: createPlaneShape(Vector3.UP, 0) });
          const body = physics.addBody({
            id: 'crate',
            shape: createBoxShape(0.5, 0.5, 0.5),
            position: { x: 0, y: 4, z: 0 },
            mass: 1,
          });
          const node = scene.createNode({ id: 'crate-visual' });
          links.push({ body, node });
        },
        render: (alpha) => {
          const scene = engine.resolve(SCENE_TOKEN);
          for (const { body, node } of links) {
            body.getInterpolatedTransform(alpha, scratchPos, scratchRot);
            node.transform.setPosition(scratchPos.x, scratchPos.y, scratchPos.z);
            node.transform.setRotation(scratchRot);
          }
          scene.updateWorldMatrices();
        },
        dispose: () => {
          links.length = 0;
        },
      });

    await engine.initialize();
    engine.start();

    // Advance 90 frames (1.5s) -> crate falls and settles on ground plane at y ~ 0.5
    for (let i = 0; i < 90; i++) {
      engine.tick(1 / 60);
    }

    const crateNode = engine.resolve(SCENE_TOKEN).getNodeById('crate-visual');
    const cratePos = crateNode?.getWorldPosition(new Vector3());
    expect(cratePos?.y).toBeCloseTo(0.5, 1);

    // Partial frame (half fixed step) yields alpha = 0.5 interpolation without error
    const stepRes = engine.tick(1 / 120);
    expect(stepRes.alpha).toBeCloseTo(0.5, 2);

    engine.dispose();
  });
});
