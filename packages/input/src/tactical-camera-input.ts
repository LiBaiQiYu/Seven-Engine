import { clamp } from '@ure/math';
import type { SemanticActionRouter } from './input-context';
import type { MinimapRect, MouseInteraction } from './mouse-interaction';
import { MOBA_ACTIONS } from './moba-presets';

/**
 * Camera-backend-agnostic MOBA Camera Input Controller translating semantic actions, Middle-Mouse
 * drag, Arrow keys, Mouse Wheel zoom, Edge Scrolling, Camera Lock (`Y`), Temporary Focus (`Space`),
 * and Minimap Left-Click into clean camera movement deltas (ADR-0028).
 */

export interface CameraInputControllerOptions {
  readonly edgeScrollEnabled?: boolean | undefined;
  readonly edgeMarginPx?: number | undefined;
  readonly edgeScrollScale?: number | undefined;
  readonly wheelZoomScale?: number | undefined;
  readonly defaultLocked?: boolean | undefined;
}

export interface CameraInputFrame {
  /** Normalized horizontal pan axis (`-1..+1`) combining Arrow keys and Edge Scrolling. */
  readonly moveX: number;
  /** Normalized vertical pan axis (`-1..+1`, `+1` up/forward) combining Arrow keys and Edge Scrolling. */
  readonly moveZ: number;
  /** Middle-mouse drag delta in logical pixels (horizontal). */
  readonly panDeltaX: number;
  /** Middle-mouse drag delta in logical pixels (vertical). */
  readonly panDeltaY: number;
  /** Wheel zoom delta (`> 0` zoom in, `< 0` zoom out). */
  readonly zoomDelta: number;
  /** Persistent camera-lock toggle (`Y`). */
  readonly cameraLocked: boolean;
  /** True while temporarily focusing on hero (`Space`) OR permanently locked (`Y`). */
  readonly shouldFollowHero: boolean;
  /** True on the frame `Space` was pressed (snap/focus hero immediately). */
  readonly focusHeroJustPressed: boolean;
  /** Normalized `[0, 1]` minimap UV when LMB clicks/drags inside minimap rect. */
  readonly minimapNavigateUv: { readonly u: number; readonly v: number } | null;
}

export class CameraInputController {
  public edgeScrollEnabled: boolean;
  public edgeMarginPx: number;
  public edgeScrollScale: number;
  public wheelZoomScale: number;
  private _cameraLocked: boolean;

  public constructor(options: CameraInputControllerOptions = {}) {
    this.edgeScrollEnabled = options.edgeScrollEnabled ?? true;
    this.edgeMarginPx = Math.max(2, options.edgeMarginPx ?? 18);
    this.edgeScrollScale = options.edgeScrollScale ?? 1.0;
    this.wheelZoomScale = options.wheelZoomScale ?? 0.03;
    this._cameraLocked = options.defaultLocked ?? false;
  }

  public get cameraLocked(): boolean {
    return this._cameraLocked;
  }

  public setCameraLocked(locked: boolean): void {
    this._cameraLocked = locked;
  }

  public toggleCameraLock(): boolean {
    this._cameraLocked = !this._cameraLocked;
    return this._cameraLocked;
  }

  public update(
    router: SemanticActionRouter,
    mouse: MouseInteraction,
    viewportWidth: number,
    viewportHeight: number,
    minimapRect?: MinimapRect | null,
  ): CameraInputFrame {
    if (router.wasActionPressed(MOBA_ACTIONS.cameraToggleLock)) {
      this._cameraLocked = !this._cameraLocked;
    }

    const focusDown = router.isActionDown(MOBA_ACTIONS.cameraFocusHero);
    const focusJustPressed = router.wasActionPressed(MOBA_ACTIONS.cameraFocusHero);

    // Minimap Left-Click / Drag navigation
    let minimapNavigateUv: { readonly u: number; readonly v: number } | null = null;
    if (minimapRect) {
      const mm = mouse.resolveMinimapInteraction(minimapRect);
      if (mm && mm.kind === 'camera-nav') {
        minimapNavigateUv = { u: mm.u, v: mm.v };
      }
    }

    // Keyboard directional camera pan
    const keyX =
      (router.isActionDown(MOBA_ACTIONS.cameraPanRight) ? 1 : 0) -
      (router.isActionDown(MOBA_ACTIONS.cameraPanLeft) ? 1 : 0);
    const keyZ =
      (router.isActionDown(MOBA_ACTIONS.cameraPanUp) ? 1 : 0) -
      (router.isActionDown(MOBA_ACTIONS.cameraPanDown) ? 1 : 0);

    // Mouse edge scrolling
    let edgeX = 0;
    let edgeZ = 0;
    if (this.edgeScrollEnabled && !minimapNavigateUv && !mouse.isButtonDown('middle')) {
      const edge = mouse.evaluateEdgeScroll(viewportWidth, viewportHeight, this.edgeMarginPx);
      edgeX = edge.x * this.edgeScrollScale;
      edgeZ = edge.y * this.edgeScrollScale;
    }

    // Middle mouse button hold drag
    let panDeltaX = 0;
    let panDeltaY = 0;
    if (mouse.isButtonDown('middle') && !mouse.isUiBlocked) {
      panDeltaX = mouse.deltaX;
      panDeltaY = -mouse.deltaY;
    }

    // Mouse wheel zoom (wheel up -> negative deltaY -> positive zoomDelta = zoom in)
    const zoomDelta = mouse.isUiBlocked ? 0 : -mouse.wheelDeltaY * this.wheelZoomScale;

    return {
      moveX: clamp(keyX + edgeX, -1, 1),
      moveZ: clamp(keyZ + edgeZ, -1, 1),
      panDeltaX,
      panDeltaY,
      zoomDelta,
      cameraLocked: this._cameraLocked,
      shouldFollowHero: (this._cameraLocked || focusDown) && !minimapNavigateUv,
      focusHeroJustPressed: focusJustPressed,
      minimapNavigateUv,
    };
  }
}
