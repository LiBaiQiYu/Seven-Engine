import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { AABB, Frustum, HALF_PI, Matrix4, Quaternion, Vector3, degToRad } from '@ure/math';
import { SCENE_TOKEN, Scene, SceneModule, type VisibleRenderableItem } from '@ure/scene';

describe('@ure/scene hierarchy & culling', () => {
  it('propagates hierarchical transforms, catches direct Transform mutations, and prevents cycles', () => {
    const scene = new Scene('Test');
    const parent = scene.createNode({ id: 'parent' });
    const child = scene.createNode({ id: 'child' }, parent);

    parent.transform.setPosition(10, 0, 0);
    parent.transform.setRotation(new Quaternion().fromAxisAngle(Vector3.UP, HALF_PI));
    child.transform.setPosition(2, 0, 0);

    scene.updateWorldMatrices();
    const worldPos = child.getWorldPosition(new Vector3());
    // Local +2X rotated +90deg around Y becomes (0, 0, -2), shifted by (10, 0, 0)
    expect(worldPos.equals({ x: 10, y: 0, z: -2 }, 1e-4)).toBe(true);

    // Prevent self-parenting and ancestor cycles
    expect(() => parent.addChild(parent)).toThrow();
    expect(() => child.addChild(parent)).toThrow();
  });

  it('inherits active/visible state and filters renderables by frustum and layerMask', () => {
    const scene = new Scene();
    const unitBox = new AABB({ x: -0.5, y: -0.5, z: -0.5 }, { x: 0.5, y: 0.5, z: 0.5 });

    const group = scene.createNode({ id: 'group' });
    const visibleNode = scene.createNode(
      {
        id: 'vis',
        layerMask: 0b01,
        renderable: { meshId: 'box', materialId: 'mat', localBounds: unitBox },
      },
      group,
    );
    const farNode = scene.createNode(
      {
        id: 'far',
        layerMask: 0b01,
        renderable: { meshId: 'box', materialId: 'mat', localBounds: unitBox },
      },
      group,
    );
    farNode.transform.setPosition(500, 0, 0);

    const otherLayerNode = scene.createNode(
      {
        id: 'layer2',
        layerMask: 0b10,
        renderable: { meshId: 'box', materialId: 'mat', localBounds: unitBox },
      },
      group,
    );

    scene.updateWorldMatrices();

    const view = new Matrix4().lookAt({ x: 0, y: 0, z: 5 }, Vector3.ZERO, Vector3.UP);
    const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
    const frustum = new Frustum().setFromViewProjection(new Matrix4().multiplyMatrices(proj, view));

    const collected: VisibleRenderableItem[] = [];
    scene.collectVisibleRenderables(collected, frustum, 0b01);
    expect(collected.map((c) => c.node.id)).toEqual([visibleNode.id]);

    // Inherited visibility hides subtree
    group.setVisible(false);
    expect(visibleNode.visibleInHierarchy).toBe(false);
    scene.collectVisibleRenderables(collected, frustum, 0b11);
    expect(collected).toHaveLength(0);

    // Other layer visible when group restored
    group.setVisible(true);
    scene.collectVisibleRenderables(collected, frustum, 0b10);
    expect(collected.map((c) => c.node.id)).toEqual([otherLayerNode.id]);
  });

  it('serializes and deserializes scene hierarchy and integrates with Engine via SCENE_TOKEN', async () => {
    const scene = new Scene('Original');
    const a = scene.createNode({ id: 'a', name: 'Hero' });
    a.addTag('player');
    a.transform.setPosition(1, 2, 3);
    const b = scene.createNode(
      { id: 'b', name: 'Sword', renderable: { meshId: 'sword', materialId: 'steel' } },
      a,
    );
    b.transform.setPosition(0, 1, 0);

    const snap = scene.serialize();
    const restored = new Scene();
    restored.deserialize(snap);

    expect(restored.name).toBe('Original');
    const restoredSword = restored.findNodeByName('Sword');
    expect(restoredSword?.parent?.id).toBe('a');
    expect(restoredSword?.parent?.hasTag('player')).toBe(true);
    expect(restoredSword?.getWorldPosition(new Vector3()).equals({ x: 1, y: 3, z: 3 }, 1e-5)).toBe(
      true,
    );

    // Engine module integration
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new SceneModule('RuntimeScene'));
    await engine.initialize();
    engine.start();

    const engineScene = engine.resolve(SCENE_TOKEN);
    const n = engineScene.createNode({ id: 'box' });
    n.transform.setPosition(4, 5, 6);
    engine.tick(1 / 60);
    expect(n.getWorldPosition(new Vector3()).equals({ x: 4, y: 5, z: 6 }, 1e-5)).toBe(true);

    engine.dispose();
    expect(engineScene.nodeCount).toBe(1); // root only after dispose
  });
});
