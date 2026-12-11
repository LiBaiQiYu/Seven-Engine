import {
  INACTIVE_PINCH,
  type InputSnapshot,
  type InputStateReader,
  type PinchGestureState,
  type PointerKind,
  type PointerState,
} from './types';

interface MutablePointer {
  id: number;
  kind: PointerKind;
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  pressed: boolean;
  buttons: number;
  justPressed: boolean;
  justReleased: boolean;
}

/**
 * Pure DOM-free input state manager unifying Keyboard, Mouse, Touch, Pointer, and 2-finger
 * mobile pinch gestures, with deterministic immutable snapshots for simulation ticks.
 */
export class InputManager implements InputStateReader {
  private readonly pressedKeys = new Set<string>();
  private readonly justPressedKeys = new Set<string>();
  private readonly justReleasedKeys = new Set<string>();
  private readonly pointers = new Map<number, MutablePointer>();

  private _wheelDeltaX = 0;
  private _wheelDeltaY = 0;
  private prevPinchDistance: number | null = null;
  private _pinch: PinchGestureState = INACTIVE_PINCH;

  public get wheelDeltaX(): number {
    return this._wheelDeltaX;
  }

  public get wheelDeltaY(): number {
    return this._wheelDeltaY;
  }

  public get pinch(): PinchGestureState {
    return this._pinch;
  }

  public feedKeyDown(code: string): void {
    if (!this.pressedKeys.has(code)) {
      this.pressedKeys.add(code);
      this.justPressedKeys.add(code);
    }
  }

  public feedKeyUp(code: string): void {
    if (this.pressedKeys.delete(code)) {
      this.justReleasedKeys.add(code);
    }
  }

  public feedPointerDown(
    id: number,
    kind: PointerKind,
    x: number,
    y: number,
    buttons: number = 1,
  ): void {
    const existing = this.pointers.get(id);
    if (existing) {
      existing.kind = kind;
      existing.deltaX += x - existing.x;
      existing.deltaY += y - existing.y;
      existing.x = x;
      existing.y = y;
      existing.pressed = true;
      existing.buttons = buttons;
      existing.justPressed = true;
      existing.justReleased = false;
    } else {
      this.pointers.set(id, {
        id,
        kind,
        x,
        y,
        deltaX: 0,
        deltaY: 0,
        pressed: true,
        buttons,
        justPressed: true,
        justReleased: false,
      });
    }
    this.updatePinchGesture();
  }

  public feedPointerMove(
    id: number,
    kind: PointerKind,
    x: number,
    y: number,
    buttons: number = 0,
  ): void {
    const existing = this.pointers.get(id);
    if (existing) {
      existing.kind = kind;
      existing.deltaX += x - existing.x;
      existing.deltaY += y - existing.y;
      existing.x = x;
      existing.y = y;
      existing.buttons = buttons;
    } else {
      this.pointers.set(id, {
        id,
        kind,
        x,
        y,
        deltaX: 0,
        deltaY: 0,
        pressed: buttons !== 0,
        buttons,
        justPressed: false,
        justReleased: false,
      });
    }
    this.updatePinchGesture();
  }

  public feedPointerUp(id: number, x: number, y: number, buttons: number = 0): void {
    const existing = this.pointers.get(id);
    if (existing) {
      existing.deltaX += x - existing.x;
      existing.deltaY += y - existing.y;
      existing.x = x;
      existing.y = y;
      existing.pressed = buttons !== 0;
      existing.buttons = buttons;
      existing.justReleased = true;
    }
    this.updatePinchGesture();
  }

  public feedPointerCancel(id: number): void {
    this.pointers.delete(id);
    this.updatePinchGesture();
  }

  public feedWheel(deltaX: number, deltaY: number): void {
    if (Number.isFinite(deltaX)) this._wheelDeltaX += deltaX;
    if (Number.isFinite(deltaY)) this._wheelDeltaY += deltaY;
  }

  /** Clear all held keys and pointers (call on window blur / tab pause to avoid stuck inputs). */
  public resetAll(): void {
    this.pressedKeys.clear();
    this.justPressedKeys.clear();
    this.justReleasedKeys.clear();
    this.pointers.clear();
    this._wheelDeltaX = 0;
    this._wheelDeltaY = 0;
    this.prevPinchDistance = null;
    this._pinch = INACTIVE_PINCH;
  }

  public isKeyDown(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  public wasKeyPressed(code: string): boolean {
    return this.justPressedKeys.has(code);
  }

  public wasKeyReleased(code: string): boolean {
    return this.justReleasedKeys.has(code);
  }

  public getPointer(id: number): PointerState | undefined {
    const p = this.pointers.get(id);
    return p ? { ...p } : undefined;
  }

  public getActivePointers(): PointerState[] {
    const out: PointerState[] = [];
    for (const p of this.pointers.values()) {
      out.push({ ...p });
    }
    return out;
  }

  public getPrimaryPointer(): PointerState | undefined {
    for (const p of this.pointers.values()) {
      return { ...p };
    }
    return undefined;
  }

  /** Produce an immutable snapshot safe for fixed-timestep simulation / physics reads. */
  public captureSnapshot(): InputSnapshot {
    const pointers: PointerState[] = [];
    for (const p of this.pointers.values()) {
      pointers.push(Object.freeze({ ...p }));
    }
    return Object.freeze({
      pressedKeys: new Set(this.pressedKeys),
      justPressedKeys: new Set(this.justPressedKeys),
      justReleasedKeys: new Set(this.justReleasedKeys),
      pointers: Object.freeze(pointers),
      wheelDeltaX: this._wheelDeltaX,
      wheelDeltaY: this._wheelDeltaY,
      pinch: Object.freeze({ ...this._pinch }),
    });
  }

  /** Clear per-frame deltas and edge triggers after frame processing completes. */
  public endFrame(): void {
    this.justPressedKeys.clear();
    this.justReleasedKeys.clear();
    this._wheelDeltaX = 0;
    this._wheelDeltaY = 0;

    for (const [id, p] of this.pointers.entries()) {
      p.deltaX = 0;
      p.deltaY = 0;
      p.justPressed = false;
      if (p.justReleased) {
        p.justReleased = false;
        if (p.kind === 'touch') {
          this.pointers.delete(id);
        }
      }
    }

    if (this._pinch.active) {
      this._pinch = Object.freeze({
        ...this._pinch,
        deltaDistance: 0,
        scaleDelta: 0,
      });
    }
  }

  private updatePinchGesture(): void {
    const pressedTouches: MutablePointer[] = [];
    for (const p of this.pointers.values()) {
      if (p.kind === 'touch' && p.pressed) {
        pressedTouches.push(p);
        if (pressedTouches.length === 2) break;
      }
    }

    const a = pressedTouches[0];
    const b = pressedTouches[1];
    if (!a || !b) {
      this.prevPinchDistance = null;
      this._pinch = INACTIVE_PINCH;
      return;
    }

    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const centerX = (a.x + b.x) * 0.5;
    const centerY = (a.y + b.y) * 0.5;

    if (this.prevPinchDistance === null || this.prevPinchDistance <= 1e-3) {
      this.prevPinchDistance = distance;
      this._pinch = Object.freeze({
        active: true,
        distance,
        deltaDistance: 0,
        scaleDelta: 0,
        centerX,
        centerY,
      });
      return;
    }

    const deltaDistance = distance - this.prevPinchDistance;
    const scaleDelta = deltaDistance / this.prevPinchDistance;
    this.prevPinchDistance = distance;
    this._pinch = Object.freeze({
      active: true,
      distance,
      deltaDistance,
      scaleDelta,
      centerX,
      centerY,
    });
  }
}
