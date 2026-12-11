export {
  INACTIVE_PINCH,
  type InputSnapshot,
  type InputStateReader,
  type PinchGestureState,
  type PointerKind,
  type PointerState,
} from './types';

export { type ActionBinding, ActionMap } from './action-map';
export { InputManager } from './input-manager';
export {
  type DomInputBindingOptions,
  type EventTargetLike,
  type RectLike,
  type SurfaceTargetLike,
  bindDomInput,
} from './dom-adapter';
export { INPUT_TOKEN, InputModule } from './input-module';

// MOBA / RTS / ARPG Semantic Input, Contexts, Mouse Interaction, Tactical Commands & Presets (ADR-0028)
export {
  type BindingConflict,
  type InputActionBindingEntry,
  type InputActionEvent,
  type InputActionId,
  type InputActionPhase,
  type InputBinding,
  type InputContextConfig,
  type InputContextId,
  type InputDeviceKind,
  type InputPreset,
  type KeyInputBinding,
  type ModifierFlags,
  type ModifierState,
  type MouseButtonEdgeReader,
  type MouseButtonName,
  type MouseInputBinding,
  SemanticActionRouter,
  readModifierState,
} from './input-context';

export {
  type EdgeScrollResult,
  type MinimapInteraction,
  type MinimapRect,
  type MouseButtonState,
  MouseInteraction,
  type MouseInteractionOptions,
} from './mouse-interaction';

export {
  type AttackMovePriority,
  type EntityTeamId,
  type RightClickResolution,
  type RightClickResolutionKind,
  TargetSelectionSystem,
  type TargetEntityKind,
  type TargetableEntity,
  acquireAttackMoveTarget,
  resolveRightClickContext,
} from './target-selection';

export {
  type DispatchedUnitCommand,
  type OrderEvaluationAction,
  type OrderEvaluationParams,
  type UnitCommand,
  UnitCommandDispatcher,
  type UnitOrderState,
  evaluateUnitOrder,
} from './unit-commands';

export {
  type AbilityCastMode,
  type AbilityCastRequest,
  type AbilityCursorContext,
  AbilityInputController,
  type AbilityInputOptions,
  type AbilitySlotConfig,
  type AbilityTargetType,
  type AbilityTargetingState,
} from './ability-input';

export {
  CameraInputController,
  type CameraInputControllerOptions,
  type CameraInputFrame,
} from './tactical-camera-input';

export {
  MOBA_ACTIONS,
  createDota2InputPreset,
  createLolInputPreset,
  formatInputBinding,
} from './moba-presets';
