import {
  type BindingConflict,
  type InputActionEvent,
  type InputActionId,
  type InputBinding,
  type InputContextConfig,
  type InputContextId,
  type InputPreset,
  type ModifierState,
  type MouseButtonEdgeReader,
  readModifierState,
} from './context-types';
import type { InputStateReader } from './types';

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
  readModifierState,
} from './context-types';

interface MutableContext {
  readonly id: InputContextId;
  priority: number;
  blocksLowerContexts: boolean;
  active: boolean;
  readonly bindings: Map<InputActionId, InputBinding[]>;
}

function bindingSpecificity(binding: InputBinding): number {
  const m = binding.modifiers;
  if (!m) return 0;
  return (m.ctrl ? 1 : 0) + (m.shift ? 1 : 0) + (m.alt ? 1 : 0) + (m.meta ? 1 : 0);
}

function bindingPhysicalKey(binding: InputBinding): string {
  return binding.device === 'keyboard' ? `k:${binding.code}` : `m:${binding.button}`;
}

function bindingSignature(binding: InputBinding): string {
  const m = binding.modifiers;
  const mods = `${m?.ctrl ? 'C' : ''}${m?.shift ? 'S' : ''}${m?.alt ? 'A' : ''}${m?.meta ? 'M' : ''}`;
  return `${bindingPhysicalKey(binding)}|${mods}`;
}

function modifiersMatch(binding: InputBinding, state: ModifierState): boolean {
  const req = binding.modifiers;
  const reqCtrl = Boolean(req?.ctrl);
  const reqShift = Boolean(req?.shift);
  const reqAlt = Boolean(req?.alt);
  const reqMeta = Boolean(req?.meta);
  if (reqCtrl && !state.ctrl) return false;
  if (reqShift && !state.shift) return false;
  if (reqAlt && !state.alt) return false;
  if (reqMeta && !state.meta) return false;
  if (binding.allowExtraModifiers) return true;
  return (
    state.ctrl === reqCtrl &&
    state.shift === reqShift &&
    state.alt === reqAlt &&
    state.meta === reqMeta
  );
}

/**
 * Context-prioritized semantic input router with modifier specificity (`Ctrl+1` over `1`,
 * `Shift+Enter` over `Enter`), UI/Chat/Shop blocking, and runtime key rebinding (ADR-0028).
 */
export class SemanticActionRouter {
  private readonly contexts = new Map<InputContextId, MutableContext>();
  private readonly activeActions = new Set<InputActionId>();
  private readonly pressedActions = new Set<InputActionId>();
  private readonly releasedActions = new Set<InputActionId>();
  private readonly events: InputActionEvent[] = [];
  private readonly heldByAction = new Map<
    InputActionId,
    { readonly context: InputContextId; readonly binding: InputBinding }
  >();
  private activePresetId = 'custom';

  public get presetId(): string {
    return this.activePresetId;
  }

  public registerContext(config: InputContextConfig): this {
    const bindingMap = new Map<InputActionId, InputBinding[]>();
    for (const entry of config.bindings) {
      bindingMap.set(entry.action, [...entry.bindings]);
    }
    this.contexts.set(config.id, {
      id: config.id,
      priority: config.priority,
      blocksLowerContexts: config.blocksLowerContexts ?? false,
      active: config.enabledByDefault ?? false,
      bindings: bindingMap,
    });
    return this;
  }

  public applyPreset(preset: InputPreset): this {
    this.contexts.clear();
    this.activeActions.clear();
    this.pressedActions.clear();
    this.releasedActions.clear();
    this.heldByAction.clear();
    this.events.length = 0;
    this.activePresetId = preset.id;
    for (const ctx of preset.contexts) {
      this.registerContext(ctx);
    }
    return this;
  }

  public setContextActive(contextId: InputContextId, active: boolean): void {
    const ctx = this.contexts.get(contextId);
    if (ctx) ctx.active = active;
  }

  public isContextActive(contextId: InputContextId): boolean {
    return this.contexts.get(contextId)?.active ?? false;
  }

  public getActiveContexts(): InputContextId[] {
    return this.getSortedActiveContexts().map((c) => c.id);
  }

  /** Replace all bindings for an action within a specific context at runtime. */
  public rebindAction(
    contextId: InputContextId,
    action: InputActionId,
    bindings: readonly InputBinding[],
  ): boolean {
    const ctx = this.contexts.get(contextId);
    if (!ctx) return false;
    ctx.bindings.set(action, [...bindings]);
    return true;
  }

  public addBinding(
    contextId: InputContextId,
    action: InputActionId,
    binding: InputBinding,
  ): boolean {
    const ctx = this.contexts.get(contextId);
    if (!ctx) return false;
    const list = ctx.bindings.get(action) ?? [];
    list.push(binding);
    ctx.bindings.set(action, list);
    return true;
  }

  public removeActionBindings(contextId: InputContextId, action: InputActionId): void {
    this.contexts.get(contextId)?.bindings.delete(action);
  }

  public getBindings(contextId: InputContextId, action: InputActionId): readonly InputBinding[] {
    return this.contexts.get(contextId)?.bindings.get(action) ?? [];
  }

  public getPrimaryBinding(action: InputActionId): InputBinding | undefined {
    const ordered = [...this.contexts.values()].sort((a, b) => b.priority - a.priority);
    for (const ctx of ordered) {
      const list = ctx.bindings.get(action);
      if (list && list.length > 0) return list[0];
    }
    return undefined;
  }

  /** Detect duplicate exact (device + code/button + modifiers) bindings within any single context. */
  public findConflicts(): BindingConflict[] {
    const conflicts: BindingConflict[] = [];
    for (const ctx of this.contexts.values()) {
      const seen = new Map<string, InputActionId[]>();
      for (const [action, list] of ctx.bindings.entries()) {
        for (const b of list) {
          const sig = bindingSignature(b);
          const owners = seen.get(sig) ?? [];
          if (!owners.includes(action)) owners.push(action);
          seen.set(sig, owners);
        }
      }
      for (const [signature, actions] of seen.entries()) {
        if (actions.length > 1) {
          conflicts.push({ context: ctx.id, signature, actions });
        }
      }
    }
    return conflicts;
  }

  /** Evaluate all active contexts for the current frame; call once per frame before `input.endFrame()`. */
  public update(
    input: InputStateReader,
    mouse?: MouseButtonEdgeReader,
  ): readonly InputActionEvent[] {
    this.pressedActions.clear();
    this.releasedActions.clear();
    this.events.length = 0;

    const mods = readModifierState(input);
    const activeCtxs = this.getSortedActiveContexts();
    const claimedPress = new Set<string>();
    const claimedHold = new Set<string>();
    const nextActive = new Set<InputActionId>();

    for (const [action, held] of [...this.heldByAction.entries()]) {
      const released =
        held.binding.device === 'keyboard'
          ? input.wasKeyReleased(held.binding.code) || !input.isKeyDown(held.binding.code)
          : mouse
            ? mouse.wasButtonReleased(held.binding.button) ||
              !mouse.isButtonDown(held.binding.button)
            : true;
      if (released) {
        this.heldByAction.delete(action);
        this.releasedActions.add(action);
        this.events.push({
          action,
          phase: 'released',
          context: held.context,
          binding: held.binding,
          modifiers: mods,
        });
      }
    }

    for (const ctx of activeCtxs) {
      const candidates: Array<{
        readonly action: InputActionId;
        readonly binding: InputBinding;
        readonly spec: number;
      }> = [];
      for (const [action, list] of ctx.bindings.entries()) {
        for (const binding of list) {
          candidates.push({ action, binding, spec: bindingSpecificity(binding) });
        }
      }
      candidates.sort((a, b) => b.spec - a.spec);

      for (const { action, binding } of candidates) {
        if (binding.device === 'mouse' && mouse?.isUiBlocked && ctx.id === 'gameplay') {
          continue;
        }
        const physKey = bindingPhysicalKey(binding);
        const isPressedEdge =
          binding.device === 'keyboard'
            ? input.wasKeyPressed(binding.code)
            : Boolean(mouse?.wasButtonPressed(binding.button));
        const isHeld =
          binding.device === 'keyboard'
            ? input.isKeyDown(binding.code)
            : Boolean(mouse?.isButtonDown(binding.button));

        if (isPressedEdge && !claimedPress.has(physKey) && modifiersMatch(binding, mods)) {
          claimedPress.add(physKey);
          claimedHold.add(physKey);
          this.pressedActions.add(action);
          nextActive.add(action);
          this.heldByAction.set(action, { context: ctx.id, binding });
          this.events.push({ action, phase: 'pressed', context: ctx.id, binding, modifiers: mods });
        } else if (isHeld && !claimedHold.has(physKey) && modifiersMatch(binding, mods)) {
          claimedHold.add(physKey);
          nextActive.add(action);
          if (!this.heldByAction.has(action)) {
            this.heldByAction.set(action, { context: ctx.id, binding });
          }
          this.events.push({ action, phase: 'held', context: ctx.id, binding, modifiers: mods });
        }
      }

      if (ctx.blocksLowerContexts) break;
    }

    this.activeActions.clear();
    for (const a of nextActive) this.activeActions.add(a);
    return this.events;
  }

  public isActionDown(action: InputActionId): boolean {
    return this.activeActions.has(action);
  }

  public wasActionPressed(action: InputActionId): boolean {
    return this.pressedActions.has(action);
  }

  public wasActionReleased(action: InputActionId): boolean {
    return this.releasedActions.has(action);
  }

  public getFrameEvents(): readonly InputActionEvent[] {
    return this.events;
  }

  private getSortedActiveContexts(): MutableContext[] {
    const out: MutableContext[] = [];
    for (const ctx of this.contexts.values()) {
      if (ctx.active) out.push(ctx);
    }
    out.sort((a, b) => b.priority - a.priority);
    return out;
  }
}
