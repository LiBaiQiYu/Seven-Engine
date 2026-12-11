import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';
import {
  CameraInputController,
  InputManager,
  MouseInteraction,
  SemanticActionRouter,
  UnitCommandDispatcher,
  createDota2InputPreset,
} from '@ure/input';
import { DEG_TO_RAD, Vector3 } from '@ure/math';

describe('Integration: @ure/input MOBA controls driving @ure/camera & unit dispatch', () => {
  it('handles MMB drag, edge scrolling, wheel zoom, Space focus, Y lock, and minimap LMB/RMB end-to-end', () => {
    const input = new InputManager();
    const mouse = new MouseInteraction({ dragThresholdPx: 6 });
    const router = new SemanticActionRouter().applyPreset(createDota2InputPreset());
    const camInput = new CameraInputController({
      edgeScrollEnabled: true,
      edgeMarginPx: 18,
      wheelZoomScale: 0.05,
    });
    const commands = new UnitCommandDispatcher();

    const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.4, far: 300 });
    const camCtrl = new TopDownCameraController({
      target: new Vector3(0, 0, 0),
      yaw: 0,
      pitch: 0.96,
      distance: 36,
      minDistance: 16,
      maxDistance: 72,
      panSpeed: 40,
      dragPanSpeed: 0.004,
      zoomSpeed: 0.1,
      followDamping: 0,
    });

    const heroPos = new Vector3(-28, 0, 12);
    const minimapRect = { left: 1080, top: 520, width: 180, height: 180 };

    // 1. Middle-mouse hold & drag pans the TopDownCameraController target
    input.feedPointerDown(1, 'mouse', 600, 360, 4);
    mouse.update(input);
    router.update(input, mouse);
    camInput.update(router, mouse, 1280, 720, minimapRect);
    input.endFrame();

    input.feedPointerMove(1, 'mouse', 520, 310, 4);
    mouse.update(input);
    router.update(input, mouse);
    const dragFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    camCtrl.update(camera, dragFrame, 0.016, heroPos, dragFrame.shouldFollowHero);
    // Grab-dragging cursor left (-dx) and up (-dy) pans camera right (+X) and down (+Z) so world tracks cursor
    expect(camCtrl.target.x).toBeGreaterThan(5);
    expect(camCtrl.target.z).toBeGreaterThan(2);
    input.endFrame();

    input.feedPointerUp(1, 520, 310, 0);
    mouse.update(input);
    router.update(input, mouse);
    input.endFrame();

    // 2. Mouse wheel up zooms camera closer
    const distBefore = camCtrl.distance;
    input.feedWheel(0, -120);
    mouse.update(input);
    router.update(input, mouse);
    const zoomFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    camCtrl.update(camera, zoomFrame, 0.016, heroPos, zoomFrame.shouldFollowHero);
    expect(camCtrl.distance).toBeLessThan(distBefore);
    input.endFrame();

    // 3. Space temporarily focuses hero; Y toggles persistent lock
    input.feedKeyDown('Space');
    mouse.update(input);
    router.update(input, mouse);
    const focusFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    expect(focusFrame.shouldFollowHero).toBe(true);
    camCtrl.update(camera, focusFrame, 0.016, heroPos, focusFrame.shouldFollowHero);
    expect(camCtrl.target.x).toBeCloseTo(heroPos.x, 4);
    expect(camCtrl.target.z).toBeCloseTo(heroPos.z, 4);
    input.endFrame();

    input.feedKeyUp('Space');
    input.feedKeyDown('KeyY');
    mouse.update(input);
    router.update(input, mouse);
    const lockFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    expect(lockFrame.cameraLocked).toBe(true);
    expect(lockFrame.shouldFollowHero).toBe(true);
    input.endFrame();

    // Toggle lock off before testing edge scroll & minimap
    input.feedKeyUp('KeyY');
    router.update(input, mouse);
    input.endFrame();
    input.feedKeyDown('KeyY');
    mouse.update(input);
    router.update(input, mouse);
    expect(camInput.update(router, mouse, 1280, 720, minimapRect).cameraLocked).toBe(false);
    input.endFrame();
    input.feedKeyUp('KeyY');
    router.update(input, mouse);
    input.endFrame();

    // 4. Cursor at right screen edge triggers Edge Scrolling pan
    const xBeforeEdge = camCtrl.target.x;
    input.feedPointerMove(1, 'mouse', 1276, 360, 0);
    mouse.update(input);
    router.update(input, mouse);
    const edgeFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    expect(edgeFrame.moveX).toBe(1);
    camCtrl.update(camera, edgeFrame, 0.1, heroPos, edgeFrame.shouldFollowHero);
    expect(camCtrl.target.x).toBeGreaterThan(xBeforeEdge + 3);
    input.endFrame();

    // 5. Left-click on Minimap navigates camera; Right-click on Minimap issues world move command
    input.feedPointerDown(1, 'mouse', 1170, 610, 1);
    mouse.update(input);
    router.update(input, mouse);
    const mmCamFrame = camInput.update(router, mouse, 1280, 720, minimapRect);
    expect(mmCamFrame.minimapNavigateUv).toEqual({ u: 0.5, v: 0.5 });
    input.endFrame();
    input.feedPointerUp(1, 1170, 610, 0);
    mouse.update(input);
    router.update(input, mouse);
    input.endFrame();

    input.feedPointerDown(1, 'mouse', 1215, 565, 2);
    mouse.update(input);
    router.update(input, mouse);
    const mmCmd = mouse.resolveMinimapInteraction(minimapRect);
    expect(mmCmd?.kind).toBe('world-command');
    if (mmCmd?.kind === 'world-command') {
      commands.dispatch(['hero'], {
        type: 'move',
        target: { x: (mmCmd.u - 0.5) * 220, y: 0, z: (mmCmd.v - 0.5) * 220 },
      });
    }
    expect(commands.getActiveCommand('hero')?.type).toBe('move');
  });
});
