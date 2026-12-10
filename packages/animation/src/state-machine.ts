import { EngineError } from '@ure/core';
import type { AnimationPlayer, AnimationWrapMode } from './player';

export interface AnimationStateMachineParams {
  getFloat(name: string): number;
  getBool(name: string): boolean;
  hasTrigger(name: string): boolean;
}

export interface AnimationStateDefinition {
  readonly name: string;
  readonly clipId: string;
  readonly speed?: number | undefined;
  readonly wrapMode?: AnimationWrapMode | undefined;
  readonly layer?: number | undefined;
  readonly onEnter?: ((previousState: string | null) => void) | undefined;
  readonly onExit?: ((nextState: string) => void) | undefined;
}

export interface AnimationTransitionDefinition {
  /** Source state name, or `'*'` to match transitions from any state. */
  readonly from: string;
  readonly to: string;
  /** CrossFade duration in seconds (default `0.18`). */
  readonly duration?: number | undefined;
  /** Optional trigger parameter name that fires and is auto-consumed on transition. */
  readonly trigger?: string | undefined;
  /** Optional custom predicate evaluated against current parameters. */
  readonly condition?: ((params: AnimationStateMachineParams) => boolean) | undefined;
  /** When `true`, waits until the active state reaches `exitTime` (normalized `[0, 1]`) or finishes. */
  readonly hasExitTime?: boolean | undefined;
  /** Normalized state progress `[0, 1]` required when `hasExitTime` is `true` (default `0.95`). */
  readonly exitTime?: number | undefined;
  /** Higher priority transitions are evaluated first (default `0`). */
  readonly priority?: number | undefined;
  /** Whether a `'*'` transition can re-enter the current state (default `false`). */
  readonly allowSelfTransition?: boolean | undefined;
}

interface NormalizedState {
  readonly name: string;
  readonly clipId: string;
  readonly speed: number;
  readonly wrapMode: AnimationWrapMode;
  readonly layer: number;
  readonly onEnter?: ((previousState: string | null) => void) | undefined;
  readonly onExit?: ((nextState: string) => void) | undefined;
}

interface NormalizedTransition {
  readonly from: string;
  readonly to: string;
  readonly duration: number;
  readonly trigger: string | null;
  readonly condition: ((params: AnimationStateMachineParams) => boolean) | null;
  readonly hasExitTime: boolean;
  readonly exitTime: number;
  readonly priority: number;
  readonly allowSelfTransition: boolean;
}

/**
 * Declarative, zero-allocation skeletal `AnimationStateMachine` driving an `AnimationPlayer`
 * via typed `float`, `bool`, and one-shot `trigger` parameters (URE-TD-001 §13.3, ADR-0013).
 */
export class AnimationStateMachine {
  public readonly player: AnimationPlayer;

  private readonly states = new Map<string, NormalizedState>();
  private readonly transitionsByFrom = new Map<string, NormalizedTransition[]>();
  private readonly anyTransitions: NormalizedTransition[] = [];

  private readonly floats = new Map<string, number>();
  private readonly bools = new Map<string, boolean>();
  private readonly triggers = new Set<string>();

  private _currentState: string | null = null;
  private _stateTime = 0;

  private readonly paramView: AnimationStateMachineParams;

  public constructor(player: AnimationPlayer) {
    this.player = player;
    this.paramView = {
      getFloat: (name: string) => this.floats.get(name) ?? 0,
      getBool: (name: string) => this.bools.get(name) ?? false,
      hasTrigger: (name: string) => this.triggers.has(name),
    };
  }

  public get currentState(): string | null {
    return this._currentState;
  }

  public get stateTime(): number {
    return this._stateTime;
  }

  public addState(def: AnimationStateDefinition): this {
    this.states.set(def.name, {
      name: def.name,
      clipId: def.clipId,
      speed: def.speed ?? 1,
      wrapMode: def.wrapMode ?? 'loop',
      layer: def.layer ?? 0,
      onEnter: def.onEnter,
      onExit: def.onExit,
    });
    return this;
  }

  public addTransition(def: AnimationTransitionDefinition): this {
    const normalized: NormalizedTransition = {
      from: def.from,
      to: def.to,
      duration: Math.max(0, def.duration ?? 0.18),
      trigger: def.trigger ?? null,
      condition: def.condition ?? null,
      hasExitTime: def.hasExitTime ?? false,
      exitTime: Math.max(0, Math.min(1, def.exitTime ?? 0.95)),
      priority: def.priority ?? 0,
      allowSelfTransition: def.allowSelfTransition ?? false,
    };

    if (normalized.from === '*') {
      this.anyTransitions.push(normalized);
      this.anyTransitions.sort((a, b) => b.priority - a.priority);
    } else {
      let list = this.transitionsByFrom.get(normalized.from);
      if (!list) {
        list = [];
        this.transitionsByFrom.set(normalized.from, list);
      }
      list.push(normalized);
      list.sort((a, b) => b.priority - a.priority);
    }
    return this;
  }

  public setFloat(name: string, value: number): this {
    this.floats.set(name, value);
    return this;
  }

  public getFloat(name: string): number {
    return this.floats.get(name) ?? 0;
  }

  public setBool(name: string, value: boolean): this {
    this.bools.set(name, value);
    return this;
  }

  public getBool(name: string): boolean {
    return this.bools.get(name) ?? false;
  }

  public setTrigger(name: string): this {
    this.triggers.add(name);
    return this;
  }

  public resetTrigger(name: string): this {
    this.triggers.delete(name);
    return this;
  }

  public hasTrigger(name: string): boolean {
    return this.triggers.has(name);
  }

  public start(initialState: string, fadeDuration: number = 0): this {
    return this.enterState(initialState, fadeDuration);
  }

  public forceState(targetState: string, fadeDuration: number = 0.15): this {
    return this.enterState(targetState, fadeDuration);
  }

  /**
   * Advance state elapsed time and evaluate outgoing transitions.
   * Call once per simulation/render tick before or after `AnimationSystem.update(dt)`.
   */
  public update(deltaTime: number): string | null {
    if (this._currentState === null) return null;
    this._stateTime += Math.max(0, deltaTime);

    const currentDef = this.states.get(this._currentState);
    if (!currentDef) return this._currentState;

    const activeClip = this.player.getActiveState(currentDef.clipId);
    const clipDuration =
      activeClip?.clip.duration ?? this.player.getClip(currentDef.clipId)?.duration ?? 0;
    const normalizedProgress =
      clipDuration > 1e-6
        ? Math.min(1, (this._stateTime * Math.abs(currentDef.speed)) / clipDuration)
        : 1;
    const isFinished = Boolean(activeClip?.finished);

    // 1. Evaluate wildcard '*' transitions first (respecting priority)
    const anyMatch = this.findMatchingTransition(
      this.anyTransitions,
      this._currentState,
      normalizedProgress,
      isFinished,
    );
    if (anyMatch) {
      if (anyMatch.trigger !== null) this.triggers.delete(anyMatch.trigger);
      this.enterState(anyMatch.to, anyMatch.duration);
      return this._currentState;
    }

    // 2. Evaluate state-specific transitions
    const outgoing = this.transitionsByFrom.get(this._currentState);
    if (outgoing) {
      const match = this.findMatchingTransition(
        outgoing,
        this._currentState,
        normalizedProgress,
        isFinished,
      );
      if (match) {
        if (match.trigger !== null) this.triggers.delete(match.trigger);
        this.enterState(match.to, match.duration);
      }
    }

    return this._currentState;
  }

  private findMatchingTransition(
    list: readonly NormalizedTransition[],
    currentState: string,
    normalizedProgress: number,
    isFinished: boolean,
  ): NormalizedTransition | null {
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      if (!tr) continue;
      if (!tr.allowSelfTransition && tr.to === currentState) continue;
      if (tr.hasExitTime && !isFinished && normalizedProgress < tr.exitTime) continue;
      if (tr.trigger !== null && !this.triggers.has(tr.trigger)) continue;
      if (tr.condition !== null && !tr.condition(this.paramView)) continue;
      if (tr.trigger === null && tr.condition === null && !tr.hasExitTime) continue;
      return tr;
    }
    return null;
  }

  private enterState(stateName: string, fadeDuration: number): this {
    const next = this.states.get(stateName);
    if (!next) {
      throw new EngineError(`AnimationStateMachine state "${stateName}" is not registered.`, {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'animation',
      });
    }

    const prevName = this._currentState;
    if (prevName !== null) {
      this.states.get(prevName)?.onExit?.(stateName);
    }

    this._currentState = stateName;
    this._stateTime = 0;

    this.player.crossFadeTo(next.clipId, fadeDuration, {
      layer: next.layer,
      speed: next.speed,
      wrapMode: next.wrapMode,
      startTime: 0,
    });

    next.onEnter?.(prevName);
    return this;
  }
}
