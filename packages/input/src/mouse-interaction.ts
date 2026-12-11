import type { InputManager } from './input-manager';
import type { MouseButtonEdgeReader, MouseButtonName } from './input-context';

/**
 * Mouse Interaction Layer: independent Left / Right / Middle button press-release-click-drag
 * tracking, UI hit-blocking, Edge Scrolling, and Minimap LMB/RMB disambiguation (ADR-0028).
 */

export interface MouseButtonState {
  readonly down: boolean;
  readonly justPressed: boolean;
  readonly justReleased: boolean;
  /** True on the release frame if total pointer travel remained within `dragThresholdPx`. */
  readonly clicked: boolean;
  readonly dragging: boolean;
  readonly dragStartX: number;
  readonly dragStartY: number;
  readonly dragDeltaX: number;
  readonly dragDeltaY: number;
  readonly dragDistance: number;
}

export interface EdgeScrollResult {
  /** Normalized horizontal pan axis in `[-1, 1]` (`-1` left, `+1` right). */
  readonly x: number;
  /** Normalized vertical pan axis in `[-1, 1]` (`-1` down, `+1` up/forward). */
  readonly y: number;
  readonly active: boolean;
}

export interface MinimapRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface MinimapInteraction {
  /** Left click/drag on minimap navigates camera; Right click issues world command. */
  readonly kind: 'camera-nav' | 'world-command';
  /** Normalized horizontal coordinate `[0, 1]` within minimap rect. */
  readonly u: number;
  /** Normalized vertical coordinate `[0, 1]` within minimap rect. */
  readonly v: number;
  readonly dragging: boolean;
}

export interface MouseInteractionOptions {
  /** Maximum pointer travel in logical pixels to count as a click rather than a drag (default `6`). */
  readonly dragThresholdPx?: number | undefined;
}

interface MutableButtonState {
  down: boolean;
  justPressed: boolean;
  justReleased: boolean;
  clicked: boolean;
  dragging: boolean;
  dragStartX: number;
  dragStartY: number;
  dragDeltaX: number;
  dragDeltaY: number;
  dragDistance: number;
  startedBlockedByUi: boolean;
}

const BUTTON_MASKS: Readonly<Record<MouseButtonName, number>> = {
  left: 1,
  right: 2,
  middle: 4,
};

function createEmptyButtonState(): MutableButtonState {
  return {
    down: false,
    justPressed: false,
    justReleased: false,
    clicked: false,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragDeltaX: 0,
    dragDeltaY: 0,
    dragDistance: 0,
    startedBlockedByUi: false,
  };
}

export class MouseInteraction implements MouseButtonEdgeReader {
  private readonly dragThresholdPx: number;
  private readonly buttons: Record<MouseButtonName, MutableButtonState> = {
    left: createEmptyButtonState(),
    right: createEmptyButtonState(),
    middle: createEmptyButtonState(),
  };

  private _cursorX = 0;
  private _cursorY = 0;
  private _cursorInside = false;
  private _deltaX = 0;
  private _deltaY = 0;
  private _wheelDeltaY = 0;
  private _uiBlocked = false;

  public constructor(options: MouseInteractionOptions = {}) {
    this.dragThresholdPx = Math.max(1, options.dragThresholdPx ?? 6);
  }

  public get cursorX(): number {
    return this._cursorX;
  }

  public get cursorY(): number {
    return this._cursorY;
  }

  public get cursorInside(): boolean {
    return this._cursorInside;
  }

  public get deltaX(): number {
    return this._deltaX;
  }

  public get deltaY(): number {
    return this._deltaY;
  }

  public get wheelDeltaY(): number {
    return this._wheelDeltaY;
  }

  public get isUiBlocked(): boolean {
    return this._uiBlocked;
  }

  /** Mark whether the cursor currently hovers an interactive UI element (blocks world commands). */
  public setUiBlocked(blocked: boolean): void {
    this._uiBlocked = blocked;
  }

  public setCursorInside(inside: boolean): void {
    this._cursorInside = inside;
  }

  /** Sync per-button click/drag states from `InputManager`; call once per frame before `endFrame()`. */
  public update(input: InputManager): void {
    const pointer = input.getPrimaryPointer();
    this._wheelDeltaY = input.wheelDeltaY;

    if (pointer) {
      this._cursorX = pointer.x;
      this._cursorY = pointer.y;
      this._deltaX = pointer.deltaX;
      this._deltaY = pointer.deltaY;
      this._cursorInside = true;
    } else {
      this._deltaX = 0;
      this._deltaY = 0;
    }

    const mask = pointer ? pointer.buttons : 0;
    const names: readonly MouseButtonName[] = ['left', 'right', 'middle'];
    for (const name of names) {
      const state = this.buttons[name];
      const bit = BUTTON_MASKS[name];
      const nowDown = (mask & bit) !== 0;
      const prevDown = state.down;

      state.justPressed = nowDown && !prevDown;
      state.justReleased = !nowDown && prevDown;
      state.clicked = false;
      state.dragDeltaX = 0;
      state.dragDeltaY = 0;

      if (state.justPressed) {
        state.dragStartX = this._cursorX;
        state.dragStartY = this._cursorY;
        state.dragDistance = 0;
        state.dragging = false;
        state.startedBlockedByUi = this._uiBlocked;
      }

      if (nowDown) {
        state.dragDistance = Math.hypot(
          this._cursorX - state.dragStartX,
          this._cursorY - state.dragStartY,
        );
        if (!state.dragging && state.dragDistance >= this.dragThresholdPx) {
          state.dragging = true;
        }
        if (state.dragging) {
          state.dragDeltaX = this._deltaX;
          state.dragDeltaY = this._deltaY;
        }
      }

      if (state.justReleased) {
        const wasClick = !state.dragging && state.dragDistance < this.dragThresholdPx;
        state.clicked = wasClick && !this._uiBlocked && !state.startedBlockedByUi;
        state.dragging = false;
        state.startedBlockedByUi = false;
      }

      state.down = nowDown;
    }
  }

  public getButton(button: MouseButtonName): MouseButtonState {
    const b = this.buttons[button];
    return {
      down: b.down,
      justPressed: b.justPressed,
      justReleased: b.justReleased,
      clicked: b.clicked,
      dragging: b.dragging,
      dragStartX: b.dragStartX,
      dragStartY: b.dragStartY,
      dragDeltaX: b.dragDeltaX,
      dragDeltaY: b.dragDeltaY,
      dragDistance: b.dragDistance,
    };
  }

  public isButtonDown(button: MouseButtonName): boolean {
    return this.buttons[button].down;
  }

  public wasButtonPressed(button: MouseButtonName): boolean {
    return this.buttons[button].justPressed;
  }

  public wasButtonReleased(button: MouseButtonName): boolean {
    return this.buttons[button].justReleased;
  }

  public wasButtonClicked(button: MouseButtonName): boolean {
    return this.buttons[button].clicked;
  }

  public isWorldDragActive(button: MouseButtonName): boolean {
    const b = this.buttons[button];
    return b.down && !b.startedBlockedByUi && (b.dragging || b.dragDistance > 0);
  }

  /**
   * Compute edge scrolling axes when the cursor enters within `edgeMarginPx` of viewport edges.
   * Disabled automatically when pointer is outside viewport or blocked by UI.
   */
  public evaluateEdgeScroll(
    viewportWidth: number,
    viewportHeight: number,
    edgeMarginPx: number = 18,
  ): EdgeScrollResult {
    if (!this._cursorInside || this._uiBlocked || viewportWidth <= 0 || viewportHeight <= 0) {
      return { x: 0, y: 0, active: false };
    }
    const margin = Math.max(2, edgeMarginPx);
    let x = 0;
    let y = 0;
    if (this._cursorX >= 0 && this._cursorX <= margin) {
      x = -1;
    } else if (this._cursorX >= viewportWidth - margin && this._cursorX <= viewportWidth) {
      x = 1;
    }
    // Screen Y grows downward; top edge pans forward (+1), bottom edge pans backward (-1)
    if (this._cursorY >= 0 && this._cursorY <= margin) {
      y = 1;
    } else if (this._cursorY >= viewportHeight - margin && this._cursorY <= viewportHeight) {
      y = -1;
    }
    return { x, y, active: x !== 0 || y !== 0 };
  }

  /**
   * Resolve tactical minimap clicks/drags:
   * - Left Mouse Button press/drag -> camera navigation
   * - Right Mouse Button press -> world command (move / attack-move)
   */
  public resolveMinimapInteraction(rect: MinimapRect): MinimapInteraction | null {
    if (rect.width <= 0 || rect.height <= 0) return null;
    const inside =
      this._cursorX >= rect.left &&
      this._cursorX <= rect.left + rect.width &&
      this._cursorY >= rect.top &&
      this._cursorY <= rect.top + rect.height;
    if (!inside) return null;

    const u = Math.min(1, Math.max(0, (this._cursorX - rect.left) / rect.width));
    const v = Math.min(1, Math.max(0, (this._cursorY - rect.top) / rect.height));

    if (this.buttons.left.justPressed || this.buttons.left.down) {
      return { kind: 'camera-nav', u, v, dragging: this.buttons.left.dragging };
    }
    if (this.buttons.right.justPressed) {
      return { kind: 'world-command', u, v, dragging: false };
    }
    return null;
  }

  public reset(): void {
    this.buttons.left = createEmptyButtonState();
    this.buttons.right = createEmptyButtonState();
    this.buttons.middle = createEmptyButtonState();
    this._deltaX = 0;
    this._deltaY = 0;
    this._wheelDeltaY = 0;
    this._uiBlocked = false;
  }
}
