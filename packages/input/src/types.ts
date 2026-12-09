/**
 * Platform-agnostic input state, mobile multi-touch pinch gesture, and immutable simulation snapshot
 * contracts (URE-TD-001 §17, §20.3).
 */

export type PointerKind = 'mouse' | 'touch' | 'pen';

export interface PointerState {
  readonly id: number;
  readonly kind: PointerKind;
  /** Logical X coordinate relative to viewport top-left. */
  readonly x: number;
  /** Logical Y coordinate relative to viewport top-left. */
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly pressed: boolean;
  /** Bitmask matching PointerEvents `buttons` (1 = primary, 2 = secondary, 4 = auxiliary). */
  readonly buttons: number;
  readonly justPressed: boolean;
  readonly justReleased: boolean;
}

export interface PinchGestureState {
  readonly active: boolean;
  readonly distance: number;
  readonly deltaDistance: number;
  /** Multiplicative zoom delta relative to previous frame (`> 0` spreading fingers, `< 0` pinching). */
  readonly scaleDelta: number;
  readonly centerX: number;
  readonly centerY: number;
}

export const INACTIVE_PINCH: Readonly<PinchGestureState> = Object.freeze({
  active: false,
  distance: 0,
  deltaDistance: 0,
  scaleDelta: 0,
  centerX: 0,
  centerY: 0,
});

/** Immutable per-tick input snapshot safe for fixed-timestep simulation and physics reads. */
export interface InputSnapshot {
  readonly pressedKeys: ReadonlySet<string>;
  readonly justPressedKeys: ReadonlySet<string>;
  readonly justReleasedKeys: ReadonlySet<string>;
  readonly pointers: readonly PointerState[];
  readonly wheelDeltaX: number;
  readonly wheelDeltaY: number;
  readonly pinch: PinchGestureState;
}

export interface InputStateReader {
  isKeyDown(code: string): boolean;
  wasKeyPressed(code: string): boolean;
  wasKeyReleased(code: string): boolean;
  getPrimaryPointer(): PointerState | undefined;
}
