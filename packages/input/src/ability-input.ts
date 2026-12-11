import type { Vec3Like } from '@ure/math';
import type { InputActionId, SemanticActionRouter } from './input-context';

/**
 * Variable-Slot Ability Input Controller supporting Normal Cast, Quick Cast, Quick Cast with
 * Indicator (preview on hold -> cast on release), Alt Self-Cast, Shift Queue, and Unit / Point /
 * No-Target casting without assuming a fixed number of hero abilities (ADR-0028).
 */

export type AbilityCastMode = 'normal-cast' | 'quick-cast' | 'quick-cast-indicator';
export type AbilityTargetType = 'no-target' | 'point-target' | 'unit-target' | 'self';

export interface AbilitySlotConfig {
  /** Logical slot identifier (e.g. `'slot1'`, `'q'`, `'summoner1'`). */
  readonly slotId: string;
  /** Semantic input action ID bound in `SemanticActionRouter` (e.g. `'ability.slot1'`). */
  readonly actionId: InputActionId;
  /** Game-defined ability identifier (e.g. `'arcane-bolt'`, `'flash'`). */
  readonly abilityId: string;
  readonly targetType: AbilityTargetType;
  readonly allowSelfCast?: boolean | undefined;
  readonly castModeOverride?: AbilityCastMode | undefined;
  readonly range?: number | undefined;
  readonly radius?: number | undefined;
}

export interface AbilityTargetingState {
  readonly active: boolean;
  readonly slotId: string;
  readonly actionId: InputActionId;
  readonly abilityId: string;
  readonly targetType: AbilityTargetType;
  readonly mode: 'normal-cast' | 'quick-cast-indicator';
  readonly range: number;
  readonly radius: number;
}

export interface AbilityCastRequest {
  readonly slotId: string;
  readonly abilityId: string;
  readonly castMode: AbilityCastMode | 'self-cast';
  readonly targetType: AbilityTargetType;
  readonly selfCast: boolean;
  readonly queued: boolean;
  readonly targetUnitId: string | null;
  readonly targetPosition: Vec3Like | null;
}

export interface AbilityCursorContext {
  readonly cursorWorld: Vec3Like | null;
  readonly hoveredUnitId: string | null;
  readonly controlledUnitId: string | null;
  readonly controlledUnitPos: Vec3Like | null;
  readonly confirmActionId?: InputActionId | undefined;
  readonly cancelActionId?: InputActionId | undefined;
  readonly selfCastModifier?: 'alt' | 'ctrl' | 'none' | undefined;
  readonly queueModifier?: 'shift' | 'none' | undefined;
}

export interface AbilityInputOptions {
  readonly defaultCastMode?: AbilityCastMode | undefined;
  readonly slots?: readonly AbilitySlotConfig[] | undefined;
}

export class AbilityInputController {
  private defaultCastMode: AbilityCastMode;
  private slots: AbilitySlotConfig[] = [];
  private readonly slotCastModes = new Map<string, AbilityCastMode>();
  private armed: AbilityTargetingState | null = null;
  private readonly suppressedReleaseActions = new Set<InputActionId>();

  public constructor(options: AbilityInputOptions = {}) {
    this.defaultCastMode = options.defaultCastMode ?? 'normal-cast';
    if (options.slots) {
      this.setSlots(options.slots);
    }
  }

  /** Replace hero ability slots dynamically (supports 1, 2, 4, 5, 6+ abilities cleanly). */
  public setSlots(slots: readonly AbilitySlotConfig[]): void {
    this.slots = [...slots];
    this.armed = null;
    this.suppressedReleaseActions.clear();
  }

  public getSlots(): readonly AbilitySlotConfig[] {
    return this.slots;
  }

  public setDefaultCastMode(mode: AbilityCastMode): void {
    this.defaultCastMode = mode;
    this.armed = null;
  }

  public getDefaultCastMode(): AbilityCastMode {
    return this.defaultCastMode;
  }

  public setSlotCastMode(slotId: string, mode: AbilityCastMode | null): void {
    if (mode === null) {
      this.slotCastModes.delete(slotId);
    } else {
      this.slotCastModes.set(slotId, mode);
    }
  }

  public getEffectiveCastMode(slot: AbilitySlotConfig): AbilityCastMode {
    return this.slotCastModes.get(slot.slotId) ?? slot.castModeOverride ?? this.defaultCastMode;
  }

  public getTargetingState(): AbilityTargetingState | null {
    return this.armed;
  }

  public isTargeting(): boolean {
    return this.armed !== null;
  }

  /** Programmatically arm a targeted ability slot (e.g. from HUD ability button click). */
  public armSlot(slotId: string): boolean {
    const slot = this.slots.find((s) => s.slotId === slotId);
    if (!slot || slot.targetType === 'no-target' || slot.targetType === 'self') return false;
    this.armed = this.makeTargetingState(slot, 'normal-cast');
    return true;
  }

  public cancelTargeting(): void {
    if (this.armed && this.armed.mode === 'quick-cast-indicator') {
      this.suppressedReleaseActions.add(this.armed.actionId);
    }
    this.armed = null;
  }

  /**
   * Evaluate ability key presses, hold-indicator releases, LMB confirmations, and RMB/Esc cancels.
   * Returns any cast requests triggered on this frame.
   */
  public update(
    router: SemanticActionRouter,
    ctx: AbilityCursorContext,
  ): readonly AbilityCastRequest[] {
    const requests: AbilityCastRequest[] = [];
    const confirmAction = ctx.confirmActionId ?? 'targeting.confirm';
    const cancelAction = ctx.cancelActionId ?? 'targeting.cancel';
    const selfMod = ctx.selfCastModifier ?? 'alt';
    const queueMod = ctx.queueModifier ?? 'shift';

    // 1. Check cancellation while targeting (Right-Click or Escape)
    if (this.armed && router.wasActionPressed(cancelAction)) {
      this.cancelTargeting();
      return requests;
    }

    // 2. Check confirmation for Normal Cast (Left-Click)
    if (this.armed && this.armed.mode === 'normal-cast' && router.wasActionPressed(confirmAction)) {
      const armed = this.armed;
      const cast = this.tryBuildTargetedRequest(armed, 'normal-cast', ctx, false);
      if (cast) {
        requests.push(cast);
        this.armed = null;
      }
      return requests;
    }

    // 3. Process ability slot press/release events from router
    for (const ev of router.getFrameEvents()) {
      const slot = this.findSlotByAction(ev.action);
      if (!slot) continue;

      const isSelfModDown =
        (selfMod === 'alt' && ev.modifiers.alt) || (selfMod === 'ctrl' && ev.modifiers.ctrl);
      const isQueued = queueMod === 'shift' && ev.modifiers.shift;
      const mode = this.getEffectiveCastMode(slot);

      if (ev.phase === 'pressed') {
        this.suppressedReleaseActions.delete(slot.actionId);

        // Self-cast (explicit 'self' ability or Alt+key on self-castable ability)
        if (slot.targetType === 'self' || (isSelfModDown && slot.allowSelfCast !== false)) {
          this.armed = null;
          requests.push({
            slotId: slot.slotId,
            abilityId: slot.abilityId,
            castMode: 'self-cast',
            targetType: slot.targetType,
            selfCast: true,
            queued: isQueued,
            targetUnitId: ctx.controlledUnitId,
            targetPosition: ctx.controlledUnitPos ? { ...ctx.controlledUnitPos } : null,
          });
          continue;
        }

        // No-target abilities always fire immediately
        if (slot.targetType === 'no-target') {
          this.armed = null;
          requests.push({
            slotId: slot.slotId,
            abilityId: slot.abilityId,
            castMode: mode,
            targetType: 'no-target',
            selfCast: false,
            queued: isQueued,
            targetUnitId: null,
            targetPosition: ctx.controlledUnitPos ? { ...ctx.controlledUnitPos } : null,
          });
          continue;
        }

        if (mode === 'quick-cast') {
          const quick = this.tryBuildTargetedRequest(
            this.makeTargetingState(slot, 'normal-cast'),
            'quick-cast',
            ctx,
            isQueued,
          );
          if (quick) {
            this.armed = null;
            requests.push(quick);
          }
        } else if (mode === 'quick-cast-indicator') {
          this.armed = this.makeTargetingState(slot, 'quick-cast-indicator');
        } else {
          // Normal cast: pressing same ability again cancels; otherwise arms new slot
          if (
            this.armed &&
            this.armed.slotId === slot.slotId &&
            this.armed.mode === 'normal-cast'
          ) {
            this.armed = null;
          } else {
            this.armed = this.makeTargetingState(slot, 'normal-cast');
          }
        }
      } else if (ev.phase === 'released') {
        if (this.suppressedReleaseActions.delete(slot.actionId)) {
          continue;
        }
        if (
          this.armed &&
          this.armed.mode === 'quick-cast-indicator' &&
          this.armed.slotId === slot.slotId
        ) {
          const cast = this.tryBuildTargetedRequest(
            this.armed,
            'quick-cast-indicator',
            ctx,
            isQueued,
          );
          this.armed = null;
          if (cast) requests.push(cast);
        }
      }
    }

    return requests;
  }

  private findSlotByAction(actionId: InputActionId): AbilitySlotConfig | undefined {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && s.actionId === actionId) return s;
    }
    return undefined;
  }

  private makeTargetingState(
    slot: AbilitySlotConfig,
    mode: 'normal-cast' | 'quick-cast-indicator',
  ): AbilityTargetingState {
    return {
      active: true,
      slotId: slot.slotId,
      actionId: slot.actionId,
      abilityId: slot.abilityId,
      targetType: slot.targetType,
      mode,
      range: slot.range ?? 10,
      radius: slot.radius ?? 1.5,
    };
  }

  private tryBuildTargetedRequest(
    state: AbilityTargetingState,
    castMode: AbilityCastMode,
    ctx: AbilityCursorContext,
    queued: boolean,
  ): AbilityCastRequest | null {
    if (state.targetType === 'unit-target') {
      if (!ctx.hoveredUnitId) return null;
      return {
        slotId: state.slotId,
        abilityId: state.abilityId,
        castMode,
        targetType: 'unit-target',
        selfCast: false,
        queued,
        targetUnitId: ctx.hoveredUnitId,
        targetPosition: ctx.cursorWorld ? { ...ctx.cursorWorld } : null,
      };
    }
    if (!ctx.cursorWorld) return null;
    return {
      slotId: state.slotId,
      abilityId: state.abilityId,
      castMode,
      targetType: 'point-target',
      selfCast: false,
      queued,
      targetUnitId: ctx.hoveredUnitId,
      targetPosition: { ...ctx.cursorWorld },
    };
  }
}
