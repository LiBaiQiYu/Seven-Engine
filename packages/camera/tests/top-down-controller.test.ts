import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';

describe('@ure/camera TopDownCameraController', () => {
  it('pans cleanly in XZ plane, respects world bounds, and adapts zoom & pitch', () => {
    const camera = new PerspectiveCamera();
    const ctrl = new TopDownCameraController({
      target: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0.95,
      distance: 14,
      minDistance: 6,
      maxDistance: 24,
      panSpeed: 10,
      bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 },
    });

    ctrl.update(camera, { moveX: 1, moveZ: 1 }, 0.5);
    expect(ctrl.target.x).toBeCloseTo(5, 4);
    expect(ctrl.target.z).toBeCloseTo(-5, 4);
    expect(camera.position.y).toBeGreaterThan(8);

    // Exceed bounds -> strictly clamped
    ctrl.update(camera, { moveX: 1, moveZ: -1 }, 5.0);
    expect(ctrl.target.x).toBe(12);
    expect(ctrl.target.z).toBe(12);

    // Zoom in and out clamped within [minDistance, maxDistance]
    const distBefore = ctrl.distance;
    ctrl.update(camera, { zoomDelta: 4 }, 0.016);
    expect(ctrl.distance).toBeLessThan(distBefore);
    expect(ctrl.distance).toBeGreaterThanOrEqual(6);

    ctrl.update(camera, { zoomDelta: -50 }, 0.016);
    expect(ctrl.distance).toBe(24);
  });

  it('smoothly tracks a moving target when lockFollow is enabled', () => {
    const camera = new PerspectiveCamera();
    const ctrl = new TopDownCameraController({
      target: { x: 0, y: 0, z: 0 },
      followDamping: 8,
    });

    const hero = { x: 10, y: 2.5, z: -8 };
    for (let i = 0; i < 60; i++) {
      ctrl.update(camera, {}, 1 / 60, hero, true);
    }

    expect(ctrl.target.x).toBeCloseTo(10, 2);
    expect(ctrl.target.y).toBeCloseTo(2.5, 2);
    expect(ctrl.target.z).toBeCloseTo(-8, 2);
  });
});
