import type { InputManager } from './input-manager';
import type { PointerKind } from './types';

/**
 * Structural host event interfaces keeping `@ure/input` 100% decoupled from browser DOM lib types
 * while binding seamlessly to real Canvas/Window elements in browsers and mock targets in Node tests.
 */

export interface RectLike {
  readonly left: number;
  readonly top: number;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: (event: unknown) => void, options?: unknown): void;
  removeEventListener(type: string, listener: (event: unknown) => void, options?: unknown): void;
}

export interface SurfaceTargetLike extends EventTargetLike {
  getBoundingClientRect(): RectLike;
  setPointerCapture?(pointerId: number): void;
}

interface RawPointerEventLike {
  readonly pointerId?: number;
  readonly pointerType?: string;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly buttons?: number;
  preventDefault?(): void;
}

interface RawKeyboardEventTargetLike {
  readonly tagName?: string;
  readonly type?: string;
  readonly isContentEditable?: boolean;
}

interface RawKeyboardEventLike {
  readonly code?: string;
  readonly repeat?: boolean;
  readonly target?: RawKeyboardEventTargetLike | null;
  preventDefault?(): void;
}

interface RawWheelEventLike {
  readonly deltaX?: number;
  readonly deltaY?: number;
  preventDefault?(): void;
}

interface RawContextMenuEventLike {
  preventDefault?(): void;
}

export interface DomInputBindingOptions {
  /** Prevent browser page scroll/zoom gestures on canvas wheel/pointer events (default `true`). */
  readonly preventDefault?: boolean | undefined;
  /** Suppress browser right-click context menu on the game surface (default `false`). */
  readonly preventContextMenu?: boolean | undefined;
  /** Ignore keyboard events originating from editable inputs (`INPUT`/`TEXTAREA`/`SELECT`, default `false`). */
  readonly ignoreEditableTargets?: boolean | undefined;
  /** Prevent default browser behavior for specified key codes (e.g. `['Tab', 'Space', 'F1']`). */
  readonly preventDefaultKeys?: readonly string[] | undefined;
}

function normalizePointerKind(raw: string | undefined): PointerKind {
  if (raw === 'touch') return 'touch';
  if (raw === 'pen') return 'pen';
  return 'mouse';
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'color',
  'file',
]);

function isEditableTarget(target: RawKeyboardEventTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = target.type?.toLowerCase() ?? 'text';
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

/**
 * Bind structural DOM pointer/wheel/keyboard events into an `InputManager` and return an unbind callback.
 */
export function bindDomInput(
  surface: SurfaceTargetLike,
  globalTarget: EventTargetLike,
  input: InputManager,
  options: DomInputBindingOptions = {},
): () => void {
  const prevent = options.preventDefault ?? true;
  const preventContextMenu = options.preventContextMenu ?? false;
  const ignoreEditable = options.ignoreEditableTargets ?? false;
  const preventKeySet =
    options.preventDefaultKeys && options.preventDefaultKeys.length > 0
      ? new Set(options.preventDefaultKeys)
      : null;

  const toLocal = (ev: RawPointerEventLike): { x: number; y: number } => {
    const rect = surface.getBoundingClientRect();
    return {
      x: (ev.clientX ?? 0) - rect.left,
      y: (ev.clientY ?? 0) - rect.top,
    };
  };

  const onPointerDown = (raw: unknown): void => {
    const ev = raw as RawPointerEventLike;
    const { x, y } = toLocal(ev);
    const id = ev.pointerId ?? 0;
    const kind = normalizePointerKind(ev.pointerType);
    if (prevent && (kind === 'touch' || (ev.buttons ?? 0) === 4)) {
      ev.preventDefault?.();
    }
    surface.setPointerCapture?.(id);
    input.feedPointerDown(id, kind, x, y, ev.buttons ?? 1);
  };

  const onPointerMove = (raw: unknown): void => {
    const ev = raw as RawPointerEventLike;
    const { x, y } = toLocal(ev);
    const kind = normalizePointerKind(ev.pointerType);
    if (prevent && kind === 'touch') {
      ev.preventDefault?.();
    }
    input.feedPointerMove(ev.pointerId ?? 0, kind, x, y, ev.buttons ?? 0);
  };

  const onPointerUp = (raw: unknown): void => {
    const ev = raw as RawPointerEventLike;
    const { x, y } = toLocal(ev);
    input.feedPointerUp(ev.pointerId ?? 0, x, y, ev.buttons ?? 0);
  };

  const onPointerCancel = (raw: unknown): void => {
    const ev = raw as RawPointerEventLike;
    input.feedPointerCancel(ev.pointerId ?? 0);
  };

  const onWheel = (raw: unknown): void => {
    const ev = raw as RawWheelEventLike;
    if (prevent) {
      ev.preventDefault?.();
    }
    input.feedWheel(ev.deltaX ?? 0, ev.deltaY ?? 0);
  };

  const onContextMenu = (raw: unknown): void => {
    if (preventContextMenu) {
      (raw as RawContextMenuEventLike).preventDefault?.();
    }
  };

  const onKeyDown = (raw: unknown): void => {
    const ev = raw as RawKeyboardEventLike;
    if (!ev.code) return;
    if (ignoreEditable && isEditableTarget(ev.target)) return;
    if (preventKeySet?.has(ev.code)) {
      ev.preventDefault?.();
    }
    if (ev.repeat) return;
    input.feedKeyDown(ev.code);
  };

  const onKeyUp = (raw: unknown): void => {
    const ev = raw as RawKeyboardEventLike;
    if (!ev.code) return;
    if (ignoreEditable && isEditableTarget(ev.target)) return;
    input.feedKeyUp(ev.code);
  };

  const onBlur = (): void => {
    input.resetAll();
  };

  surface.addEventListener('pointerdown', onPointerDown);
  surface.addEventListener('pointermove', onPointerMove);
  surface.addEventListener('pointerup', onPointerUp);
  surface.addEventListener('pointercancel', onPointerCancel);
  surface.addEventListener('wheel', onWheel, { passive: !prevent });
  if (preventContextMenu) {
    surface.addEventListener('contextmenu', onContextMenu);
  }

  globalTarget.addEventListener('keydown', onKeyDown);
  globalTarget.addEventListener('keyup', onKeyUp);
  globalTarget.addEventListener('blur', onBlur);

  return () => {
    surface.removeEventListener('pointerdown', onPointerDown);
    surface.removeEventListener('pointermove', onPointerMove);
    surface.removeEventListener('pointerup', onPointerUp);
    surface.removeEventListener('pointercancel', onPointerCancel);
    surface.removeEventListener('wheel', onWheel);
    if (preventContextMenu) {
      surface.removeEventListener('contextmenu', onContextMenu);
    }
    globalTarget.removeEventListener('keydown', onKeyDown);
    globalTarget.removeEventListener('keyup', onKeyUp);
    globalTarget.removeEventListener('blur', onBlur);
    input.resetAll();
  };
}
