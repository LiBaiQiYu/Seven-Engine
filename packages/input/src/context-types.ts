import type { InputStateReader } from './types';

/**
 * Shared semantic input types, modifier state contracts, binding descriptors, and context
 * configuration schemas for `@ure/input` (ADR-0028).
 */

export type InputDeviceKind = 'keyboard' | 'mouse' | 'touch' | 'gamepad';
export type MouseButtonName = 'left' | 'right' | 'middle';
export type InputActionId = string;
export type InputContextId =
  | 'gameplay'
  | 'multi-select'
  | 'targeting'
  | 'ui'
  | 'chat'
  | 'shop'
  | 'menu'
  | 'spectator'
  | (string & {});

export type InputActionPhase = 'pressed' | 'held' | 'released';

export interface ModifierFlags {
  readonly ctrl?: boolean | undefined;
  readonly shift?: boolean | undefined;
  readonly alt?: boolean | undefined;
  readonly meta?: boolean | undefined;
}

export interface ModifierState {
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

export interface KeyInputBinding {
  readonly device: 'keyboard';
  /** Physical KeyboardEvent.code (e.g. `'KeyQ'`, `'Digit1'`, `'Space'`, `'F1'`, `'ArrowUp'`). */
  readonly code: string;
  readonly modifiers?: ModifierFlags | undefined;
  /**
   * When true, extra unrequired modifiers (such as Alt for self-cast or Shift for command queuing)
   * do not prevent this binding from matching if no more-specific modifier binding claimed the key.
   */
  readonly allowExtraModifiers?: boolean | undefined;
}

export interface MouseInputBinding {
  readonly device: 'mouse';
  readonly button: MouseButtonName;
  readonly modifiers?: ModifierFlags | undefined;
  readonly allowExtraModifiers?: boolean | undefined;
}

export type InputBinding = KeyInputBinding | MouseInputBinding;

export interface InputActionBindingEntry {
  readonly action: InputActionId;
  readonly bindings: readonly InputBinding[];
}

export interface InputContextConfig {
  readonly id: InputContextId;
  /** Higher priority contexts evaluate first. */
  readonly priority: number;
  /** When active, prevents lower-priority contexts from receiving any input (e.g. Chat / Shop / Menu). */
  readonly blocksLowerContexts?: boolean | undefined;
  readonly enabledByDefault?: boolean | undefined;
  readonly bindings: readonly InputActionBindingEntry[];
}

export interface InputPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly contexts: readonly InputContextConfig[];
}

export interface InputActionEvent {
  readonly action: InputActionId;
  readonly phase: InputActionPhase;
  readonly context: InputContextId;
  readonly binding: InputBinding;
  readonly modifiers: ModifierState;
}

export interface BindingConflict {
  readonly context: InputContextId;
  readonly signature: string;
  readonly actions: readonly InputActionId[];
}

export interface MouseButtonEdgeReader {
  isButtonDown(button: MouseButtonName): boolean;
  wasButtonPressed(button: MouseButtonName): boolean;
  wasButtonReleased(button: MouseButtonName): boolean;
  readonly isUiBlocked: boolean;
}

export function readModifierState(reader: InputStateReader): ModifierState {
  return {
    ctrl: reader.isKeyDown('ControlLeft') || reader.isKeyDown('ControlRight'),
    shift: reader.isKeyDown('ShiftLeft') || reader.isKeyDown('ShiftRight'),
    alt: reader.isKeyDown('AltLeft') || reader.isKeyDown('AltRight'),
    meta: reader.isKeyDown('MetaLeft') || reader.isKeyDown('MetaRight'),
  };
}
