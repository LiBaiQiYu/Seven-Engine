import type { Vec3Like } from '@ure/math';
import {
  type AttackMovePriority,
  type EntityTeamId,
  type TargetableEntity,
  acquireAttackMoveTarget,
} from './target-selection';

/**
 * Engine-independent Unit Command Dispatcher & MOBA Order State Evaluator covering Move, Attack,
 * Attack-Move (acquire -> engage -> resume), Stop, Hold Position, Follow, Interact, Ability Cast,
 * Item Use, Recall, Ping, and Shift-Command Queuing (ADR-0028).
 */

export type UnitCommand =
  | { readonly type: 'move'; readonly target: Vec3Like }
  | { readonly type: 'attack'; readonly targetId: string }
  | {
      readonly type: 'attack-move';
      readonly target: Vec3Like;
      readonly priority?: AttackMovePriority | undefined;
    }
  | { readonly type: 'stop' }
  | { readonly type: 'hold-position' }
  | { readonly type: 'follow'; readonly targetId: string }
  | { readonly type: 'interact'; readonly targetId: string }
  | {
      readonly type: 'cast-ability';
      readonly slotId: string;
      readonly abilityId: string;
      readonly selfCast: boolean;
      readonly targetId?: string | undefined;
      readonly targetPosition?: Vec3Like | undefined;
    }
  | {
      readonly type: 'use-item';
      readonly slotIndex: number;
      readonly targetId?: string | undefined;
      readonly targetPosition?: Vec3Like | undefined;
    }
  | { readonly type: 'recall' }
  | { readonly type: 'ping'; readonly kind: 'standard' | 'danger'; readonly target: Vec3Like };

export interface DispatchedUnitCommand {
  readonly unitId: string;
  readonly command: UnitCommand;
  readonly queued: boolean;
}

export interface UnitOrderState {
  active: UnitCommand | null;
  readonly queue: UnitCommand[];
  /** Currently acquired hostile target ID while executing an `attack-move` or `hold-position` order. */
  engagedTargetId: string | null;
}

export type OrderEvaluationAction =
  | { readonly kind: 'idle' }
  | { readonly kind: 'move-to'; readonly target: Vec3Like }
  | { readonly kind: 'chase-and-attack'; readonly targetId: string; readonly inRange: boolean }
  | { readonly kind: 'attack-in-place'; readonly targetId: string }
  | { readonly kind: 'follow'; readonly targetId: string }
  | { readonly kind: 'interact'; readonly targetId: string }
  | {
      readonly kind: 'cast-ability';
      readonly command: Extract<UnitCommand, { type: 'cast-ability' }>;
    }
  | { readonly kind: 'use-item'; readonly command: Extract<UnitCommand, { type: 'use-item' }> }
  | { readonly kind: 'recall' };

export interface OrderEvaluationParams {
  readonly unitPos: Vec3Like;
  readonly controlledTeam: EntityTeamId;
  readonly attackRange: number;
  readonly acquisitionRange: number;
  readonly candidates: readonly TargetableEntity[];
  readonly defaultPriority?: AttackMovePriority | undefined;
  readonly arrivalThreshold?: number | undefined;
}

function findAliveTarget(
  candidates: readonly TargetableEntity[],
  targetId: string | null,
): TargetableEntity | null {
  if (!targetId) return null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c && c.id === targetId && c.alive && c.targetable !== false) return c;
  }
  return null;
}

/**
 * Pure, deterministic MOBA order evaluator implementing:
 * - **Attack Move**: moves toward destination, detects hostiles within `acquisitionRange`, attacks
 *   when in range (or closes gap), and automatically resumes original destination once target dies.
 * - **Hold Position**: prevents all voluntary movement while attacking valid hostiles in `attackRange`.
 * - **Stop**: immediately cancels movement/attack and returns `idle`.
 */
export function evaluateUnitOrder(
  state: UnitOrderState,
  params: OrderEvaluationParams,
): OrderEvaluationAction {
  const cmd = state.active;
  if (!cmd) return { kind: 'idle' };

  const arrivalEps = params.arrivalThreshold ?? 0.4;

  switch (cmd.type) {
    case 'stop':
      state.active = null;
      state.engagedTargetId = null;
      return { kind: 'idle' };

    case 'hold-position': {
      let target = findAliveTarget(params.candidates, state.engagedTargetId);
      if (target) {
        const dist =
          Math.hypot(target.x - params.unitPos.x, target.z - params.unitPos.z) - target.radius;
        if (dist > params.attackRange) target = null;
      }
      if (!target) {
        target = acquireAttackMoveTarget(
          params.unitPos,
          null,
          params.attackRange,
          params.candidates,
          params.controlledTeam,
          params.defaultPriority ?? 'closest-to-unit',
        );
      }
      state.engagedTargetId = target ? target.id : null;
      return target ? { kind: 'attack-in-place', targetId: target.id } : { kind: 'idle' };
    }

    case 'move': {
      const dist = Math.hypot(cmd.target.x - params.unitPos.x, cmd.target.z - params.unitPos.z);
      if (dist <= arrivalEps) {
        state.active = state.queue.shift() ?? null;
        state.engagedTargetId = null;
        return state.active ? evaluateUnitOrder(state, params) : { kind: 'idle' };
      }
      return { kind: 'move-to', target: cmd.target };
    }

    case 'attack': {
      const target = findAliveTarget(params.candidates, cmd.targetId);
      if (!target) {
        state.active = state.queue.shift() ?? null;
        state.engagedTargetId = null;
        return state.active ? evaluateUnitOrder(state, params) : { kind: 'idle' };
      }
      const dist =
        Math.hypot(target.x - params.unitPos.x, target.z - params.unitPos.z) - target.radius;
      state.engagedTargetId = target.id;
      return { kind: 'chase-and-attack', targetId: target.id, inRange: dist <= params.attackRange };
    }

    case 'attack-move': {
      let target = findAliveTarget(params.candidates, state.engagedTargetId);
      if (target) {
        const dist =
          Math.hypot(target.x - params.unitPos.x, target.z - params.unitPos.z) - target.radius;
        if (dist > params.acquisitionRange * 1.25) {
          target = null;
        }
      }
      if (!target) {
        target = acquireAttackMoveTarget(
          params.unitPos,
          cmd.target,
          params.acquisitionRange,
          params.candidates,
          params.controlledTeam,
          cmd.priority ?? params.defaultPriority ?? 'closest-to-unit',
        );
      }
      if (target) {
        state.engagedTargetId = target.id;
        const dist =
          Math.hypot(target.x - params.unitPos.x, target.z - params.unitPos.z) - target.radius;
        return {
          kind: 'chase-and-attack',
          targetId: target.id,
          inRange: dist <= params.attackRange,
        };
      }

      // No valid hostile in range -> resume movement toward original attack-move destination
      state.engagedTargetId = null;
      const destDist = Math.hypot(cmd.target.x - params.unitPos.x, cmd.target.z - params.unitPos.z);
      if (destDist <= arrivalEps) {
        state.active = state.queue.shift() ?? null;
        return state.active ? evaluateUnitOrder(state, params) : { kind: 'idle' };
      }
      return { kind: 'move-to', target: cmd.target };
    }

    case 'follow':
      return { kind: 'follow', targetId: cmd.targetId };
    case 'interact':
      return { kind: 'interact', targetId: cmd.targetId };
    case 'cast-ability':
      return { kind: 'cast-ability', command: cmd };
    case 'use-item':
      return { kind: 'use-item', command: cmd };
    case 'recall':
      return { kind: 'recall' };
    case 'ping':
      state.active = state.queue.shift() ?? null;
      return state.active ? evaluateUnitOrder(state, params) : { kind: 'idle' };
  }
}

export class UnitCommandDispatcher {
  private readonly orders = new Map<string, UnitOrderState>();
  private readonly dispatched: DispatchedUnitCommand[] = [];
  private readonly listeners = new Set<(event: DispatchedUnitCommand) => void>();

  public subscribe(listener: (event: DispatchedUnitCommand) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getOrCreateState(unitId: string): UnitOrderState {
    let st = this.orders.get(unitId);
    if (!st) {
      st = { active: null, queue: [], engagedTargetId: null };
      this.orders.set(unitId, st);
    }
    return st;
  }

  /** Issue a command to one or more units. When `queue` (`Shift`) is true, appends to active order queue. */
  public dispatch(unitIds: readonly string[], command: UnitCommand, queue: boolean = false): void {
    for (const unitId of unitIds) {
      const state = this.getOrCreateState(unitId);
      const shouldQueue =
        queue && state.active !== null && command.type !== 'stop' && command.type !== 'ping';

      if (command.type === 'stop') {
        state.active = null;
        state.queue.length = 0;
        state.engagedTargetId = null;
      } else if (command.type === 'ping') {
        // Pings are tactical notifications and never interrupt the unit's current order
      } else if (shouldQueue) {
        state.queue.push(command);
      } else {
        state.active = command;
        state.queue.length = 0;
        state.engagedTargetId = null;
      }

      const ev: DispatchedUnitCommand = { unitId, command, queued: shouldQueue };
      this.dispatched.push(ev);
      for (const listener of this.listeners) {
        listener(ev);
      }
    }
  }

  public getActiveCommand(unitId: string): UnitCommand | null {
    return this.orders.get(unitId)?.active ?? null;
  }

  public getQueuedCommands(unitId: string): readonly UnitCommand[] {
    return this.orders.get(unitId)?.queue ?? [];
  }

  public completeActiveCommand(unitId: string): UnitCommand | null {
    const state = this.orders.get(unitId);
    if (!state) return null;
    state.active = state.queue.shift() ?? null;
    state.engagedTargetId = null;
    return state.active;
  }

  public drainDispatched(): DispatchedUnitCommand[] {
    if (this.dispatched.length === 0) return [];
    const copy = this.dispatched.slice();
    this.dispatched.length = 0;
    return copy;
  }
}
