import { describe, expect, it } from 'vitest';
import {
  FlyCameraController,
  FollowCameraController,
  OrbitCameraController,
  OrthographicCamera,
  OrthographicCameraController,
  PerspectiveCamera,
} from '@ure/camera';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Plane, Ray, Vector3, degToRad } from '@ure/math';

describe('@ure/camera projection, multi-device adaptation, and ray casting', () => {
  it('round-trips worldToScreen and screenToRay for Perspective and Orthographic cameras across clip depths', () => {
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 2 },
      QUALITY_PRESETS.balanced,
    );
    const groundPlane = new Plane().fromNormalAndCoplanarPoint(Vector3.UNIT_Z, Vector3.ZERO);
    const worldPoint = new Vector3(1.25, -0.75, 0);

    for (const clipDepth of ['minus-one-to-one', 'zero-to-one'] as const) {
      const persp = new PerspectiveCamera({
        position: { x: 0, y: 0, z: 5 },
        target: Vector3.ZERO,
        fovY: degToRad(60),
        clipDepth,
      }).applyViewport(viewport);

      const screenPos = persp.worldToScreen(worldPoint, viewport, new Vector3());
      const ray = persp.screenToRay(screenPos.x, screenPos.y, viewport, new Ray());
      const hit = new Vector3();
      expect(ray.intersectPlane(groundPlane, hit)).not.toBeNull();
      expect(hit.equals(worldPoint, 1e-4)).toBe(true);

      const ortho = new OrthographicCamera({
        position: { x: 0, y: 0, z: 5 },
        target: Vector3.ZERO,
        orthoSize: 4,
        clipDepth,
      }).applyViewport(viewport);

      const orthoScreen = ortho.worldToScreen(worldPoint, viewport, new Vector3());
      const orthoRay = ortho.screenToRay(orthoScreen.x, orthoScreen.y, viewport, new Ray());
      expect(orthoRay.intersectPlane(groundPlane, hit)).not.toBeNull();
      expect(hit.equals(worldPoint, 1e-4)).toBe(true);
    }
  });

  it('adapts Perspective FOV and Orthographic bounds cleanly on narrow portrait mobile screens', () => {
    const portraitPhone = computeViewportMetrics(
      { logicalWidth: 390, logicalHeight: 844, devicePixelRatio: 3 },
      QUALITY_PRESETS.balanced,
    );

    const persp = new PerspectiveCamera({
      fovY: degToRad(60),
      fovFitMode: 'horizontal-min',
      referenceAspect: 16 / 9,
    }).applyViewport(portraitPhone);
    expect(persp.effectiveFovY).toBeGreaterThan(degToRad(60));

    const orthoContain = new OrthographicCamera({ orthoSize: 5, fitMode: 'contain' }).applyViewport(
      portraitPhone,
    );
    const bounds = orthoContain.getBounds();
    expect(bounds.right - bounds.left).toBeCloseTo(10, 5);
    expect(bounds.top - bounds.bottom).toBeGreaterThan(20);
  });
});

describe('@ure/camera controllers', () => {
  it('updates camera via Orbit, Fly, Follow, and Orthographic controllers without DOM coupling', () => {
    const persp = new PerspectiveCamera();

    const orbit = new OrbitCameraController({ distance: 10, yaw: 0, pitch: 0 });
    orbit.update(persp, { lookDeltaX: 100, zoomDelta: 2 });
    expect(orbit.distance).toBeLessThan(10);
    expect(persp.position.distanceTo(orbit.target)).toBeCloseTo(orbit.distance, 4);

    const fly = new FlyCameraController({ moveSpeed: 10 });
    persp.setPosition(0, 0, 0);
    fly.update(persp, { moveZ: 1, moveY: 0.5 }, 0.5);
    expect(persp.position.z).toBeCloseTo(-5, 4);
    expect(persp.position.y).toBeCloseTo(2.5, 4);

    const follow = new FollowCameraController({ offset: { x: 0, y: 5, z: 5 }, damping: 10 });
    persp.setPosition(0, 0, 0);
    for (let i = 0; i < 60; i++) {
      follow.update(persp, { x: 10, y: 0, z: 0 }, 1 / 60);
    }
    expect(persp.position.equals({ x: 10, y: 5, z: 5 }, 0.05)).toBe(true);

    const ortho = new OrthographicCamera({ zoom: 1 });
    const orthoCtrl = new OrthographicCameraController({ panSpeed: 1, zoomSpeed: 0.5 });
    orthoCtrl.update(ortho, { zoomDelta: 1, panDeltaX: 2, panDeltaY: 1 });
    expect(ortho.zoom).toBeGreaterThan(1);
    expect(ortho.position.x).toBeLessThan(0);
    expect(ortho.position.y).toBeGreaterThan(0);
  });
});
