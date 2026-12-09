import { describe, expect, it } from 'vitest';
import { OrbitCameraController, PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { INPUT_TOKEN, InputModule } from '@ure/input';
import { Ray, Vector3 } from '@ure/math';
import { SCENE_TOKEN, SceneModule, type VisibleRenderableItem } from '@ure/scene';

describe('Integration (M1.1): Engine + Scene + Geometry + Camera + Input', () => {
  it('orbits camera from touch/mouse input, culls scene nodes, and ray-picks transformed geometry', async () => {
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        initialViewport: { logicalWidth: 390, logicalHeight: 844, devicePixelRatio: 3 },
      },
      clock: new ManualClock(0),
    });

    engine.registerModule(new SceneModule('M1.1Scene')).registerModule(new InputModule());
    await engine.initialize();
    engine.start();

    const scene = engine.resolve(SCENE_TOKEN);
    const input = engine.resolve(INPUT_TOKEN);

    const boxMesh = createBoxGeometry({ width: 2, height: 2, depth: 2 });
    const sphereMesh = createSphereGeometry({ radius: 1 });

    const targetNode = scene.createNode({
      id: 'center-box',
      renderable: { meshId: boxMesh.id, materialId: 'default', localBounds: boxMesh.bounds },
    });
    const farNode = scene.createNode({
      id: 'far-sphere',
      renderable: { meshId: sphereMesh.id, materialId: 'default', localBounds: sphereMesh.bounds },
    });
    farNode.transform.setPosition(0, 0, -500);

    const camera = new PerspectiveCamera({
      near: 0.1,
      far: 100,
      fovFitMode: 'horizontal-min',
    }).applyViewport(engine.getViewport());
    const orbit = new OrbitCameraController({ distance: 8, yaw: 0, pitch: 0.2 });

    // Simulate mobile two-finger pinch zoom-in via InputManager -> OrbitCameraController
    input.feedPointerDown(1, 'touch', 150, 400, 1);
    input.feedPointerDown(2, 'touch', 240, 400, 1);
    input.feedPointerMove(2, 'touch', 285, 400, 1); // +50% pinch spread -> zoom in

    orbit.update(camera, { zoomDelta: input.pinch.scaleDelta * 4 });
    input.endFrame();

    expect(orbit.distance).toBeLessThan(8);

    // Advance engine frame so SceneModule updates world matrices & world AABBs
    engine.tick(1 / 60);

    const visible: VisibleRenderableItem[] = [];
    scene.collectVisibleRenderables(visible, camera.frustum);
    expect(visible.map((v) => v.node.id)).toEqual([targetNode.id]);

    // Screen center ray hits the center box's world AABB
    const vp = engine.getViewport();
    const centerScreen = camera.worldToScreen(Vector3.ZERO, vp, new Vector3());
    const pickRay = camera.screenToRay(centerScreen.x, centerScreen.y, vp, new Ray());
    const hitDist = pickRay.intersectAABB(targetNode.worldBounds);
    expect(hitDist).not.toBeNull();
    expect(hitDist ?? 0).toBeGreaterThan(0);

    engine.dispose();
  });
});
