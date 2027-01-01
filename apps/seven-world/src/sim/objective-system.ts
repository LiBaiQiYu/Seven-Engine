import type { SeededRandom } from '@ure/math';
import type { TeamId } from '../data/game-mode';
import type { ObjectiveAnchorDef } from '../data/map-blueprint';
import {
  POWER_RUNE_KINDS,
  RUNE_DEFS,
  RUNE_FIRST_SPAWN_SEC,
  RUNE_OVERLOAD_RESPAWN_SEC,
  RUNE_PICKUP_RANGE,
  RUNE_RESPAWN_SEC,
  RUNE_TELEGRAPH_SEC,
  type PowerRuneKind,
  type RuneKind,
} from '../data/runes-defs';
import type { SimUnit } from './sim-types';

/**
 * Dota 2-inspired dual-river rune spawn & immediate right-click pickup system (Layer 2: headless).
 * - 0:00: dual Bounty runes spawn immediately in North & South river slots.
 * - 45s (telegraph at 35s): first Power Rune spawns via non-repeating shuffle bag.
 * - Every 60s (45s overload): next Power Rune spawns (side bias prevents >2 consecutive same-side spawns).
 * - Every 2nd power cycle: opposite slot also refreshes a Bounty rune.
 */

export {
  RUNE_FIRST_SPAWN_SEC,
  RUNE_OVERLOAD_RESPAWN_SEC,
  RUNE_PICKUP_RANGE,
  RUNE_RESPAWN_SEC,
  RUNE_TELEGRAPH_SEC,
};

export type RuneSlotStateKind = 'empty' | 'telegraph' | 'active';
export type TidalRuneStateKind = 'cooldown' | 'telegraph' | 'active';

export interface RuneSlotSnapshot {
  readonly anchorId: string;
  readonly anchorLabel: string;
  readonly x: number;
  readonly z: number;
  readonly state: RuneSlotStateKind;
  readonly runeKind: RuneKind | null;
  readonly runeLabel: string | null;
  readonly colorHex: number;
  readonly timerSec: number;
}

export interface TidalRuneSnapshot {
  readonly state: TidalRuneStateKind;
  readonly anchorId: string | null;
  readonly label: string | null;
  readonly runeKind: RuneKind | null;
  readonly colorHex: number;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly timerSec: number;
  readonly captureProgress: number;
  readonly capturingTeam: TeamId | null;
}

export interface RunePickupResult {
  readonly anchorId: string;
  readonly runeKind: RuneKind;
  readonly runeLabel: string;
  readonly colorHex: number;
  readonly team: TeamId;
  readonly unitId: number;
  readonly x: number;
  readonly z: number;
}

interface MutableRuneSlot {
  readonly anchor: ObjectiveAnchorDef;
  state: RuneSlotStateKind;
  runeKind: RuneKind | null;
  pendingTelegraphKind: RuneKind | null;
}

export class ObjectiveSystem {
  private readonly slots: MutableRuneSlot[];
  private powerBag: PowerRuneKind[] = [];
  private lastPowerKind: PowerRuneKind | null = null;
  private lastPowerSideIdx = -1;
  private sameSideStreak = 0;
  private powerCycleCount = 0;
  private powerCycleTimer = RUNE_FIRST_SPAWN_SEC;
  private plannedSideIdx = -1;
  private plannedPowerKind: PowerRuneKind | null = null;
  private telegraphedThisCycle = false;

  public constructor(anchors: readonly ObjectiveAnchorDef[]) {
    this.slots = anchors.map((anchor) => ({
      anchor,
      state: 'empty',
      runeKind: null,
      pendingTelegraphKind: null,
    }));
    this.reset();
  }

  public reset(): void {
    this.powerBag = [];
    this.lastPowerKind = null;
    this.lastPowerSideIdx = -1;
    this.sameSideStreak = 0;
    this.powerCycleCount = 0;
    this.powerCycleTimer = RUNE_FIRST_SPAWN_SEC;
    this.plannedSideIdx = -1;
    this.plannedPowerKind = null;
    this.telegraphedThisCycle = false;
    // Authentic Dota 2 0:00 dual Bounty runes in both river slots!
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot) continue;
      slot.state = 'active';
      slot.runeKind = 'bounty';
      slot.pendingTelegraphKind = null;
    }
  }

  private drawNextPowerKind(rng: SeededRandom): PowerRuneKind {
    if (this.powerBag.length === 0) {
      const fresh: PowerRuneKind[] = [...POWER_RUNE_KINDS];
      for (let i = fresh.length - 1; i > 0; i--) {
        const j = rng.nextInt(0, i);
        const a = fresh[i];
        const b = fresh[j];
        if (a && b) {
          fresh[i] = b;
          fresh[j] = a;
        }
      }
      // Guarantee new bag never starts with the same kind that just spawned last cycle.
      if (
        this.lastPowerKind !== null &&
        fresh[fresh.length - 1] === this.lastPowerKind &&
        fresh.length > 1
      ) {
        const last = fresh[fresh.length - 1] as PowerRuneKind;
        const first = fresh[0] as PowerRuneKind;
        fresh[fresh.length - 1] = first;
        fresh[0] = last;
      }
      this.powerBag = fresh;
    }
    const next = this.powerBag.pop() ?? 'double_damage';
    this.lastPowerKind = next;
    return next;
  }

  private pickNextSideIdx(rng: SeededRandom): number {
    if (this.slots.length <= 1) return 0;
    if (this.sameSideStreak >= 2 && this.lastPowerSideIdx >= 0) {
      return (this.lastPowerSideIdx + 1) % this.slots.length;
    }
    return rng.nextInt(0, this.slots.length - 1);
  }

  public tick(dt: number, rng: SeededRandom, overloadActive = false): void {
    if (this.slots.length === 0) return;

    this.powerCycleTimer -= dt;

    if (!this.telegraphedThisCycle && this.powerCycleTimer <= RUNE_TELEGRAPH_SEC) {
      this.telegraphedThisCycle = true;
      this.plannedSideIdx = this.pickNextSideIdx(rng);
      this.plannedPowerKind = this.drawNextPowerKind(rng);
      const slot = this.slots[this.plannedSideIdx];
      if (slot && slot.state === 'empty') {
        slot.state = 'telegraph';
        slot.pendingTelegraphKind = this.plannedPowerKind;
      }
    }

    if (this.powerCycleTimer <= 0) {
      const sideIdx = this.plannedSideIdx >= 0 ? this.plannedSideIdx : this.pickNextSideIdx(rng);
      const kind = this.plannedPowerKind ?? this.drawNextPowerKind(rng);
      const slot = this.slots[sideIdx];
      if (slot) {
        slot.state = 'active';
        slot.runeKind = kind;
        slot.pendingTelegraphKind = null;
      }

      if (sideIdx === this.lastPowerSideIdx) {
        this.sameSideStreak++;
      } else {
        this.lastPowerSideIdx = sideIdx;
        this.sameSideStreak = 1;
      }

      this.powerCycleCount++;
      // Every 2nd power rune cycle, refresh a Bounty rune on the opposite river side.
      if (this.powerCycleCount % 2 === 0 && this.slots.length > 1) {
        const oppIdx = (sideIdx + 1) % this.slots.length;
        const oppSlot = this.slots[oppIdx];
        if (oppSlot) {
          oppSlot.state = 'active';
          oppSlot.runeKind = 'bounty';
          oppSlot.pendingTelegraphKind = null;
        }
      }

      this.plannedSideIdx = -1;
      this.plannedPowerKind = null;
      this.telegraphedThisCycle = false;
      this.powerCycleTimer = overloadActive ? RUNE_OVERLOAD_RESPAWN_SEC : RUNE_RESPAWN_SEC;
    }
  }

  public getActiveSlot(anchorId: string): RuneSlotSnapshot | null {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && s.anchor.id === anchorId && s.state === 'active' && s.runeKind !== null) {
        return this.toSlotSnapshot(s, i);
      }
    }
    return null;
  }

  /** Immediate Dota 2-style pickup: succeeds in 0 ticks when an alive hero is within pickup range. */
  public tryPickup(anchorId: string, picker: SimUnit): RunePickupResult | null {
    if (!picker.alive || !picker.isHero) return null;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot || slot.anchor.id !== anchorId) continue;
      if (slot.state !== 'active' || slot.runeKind === null) return null;
      const dist = Math.hypot(picker.x - slot.anchor.x, picker.z - slot.anchor.z);
      if (dist > RUNE_PICKUP_RANGE) return null;
      const kind = slot.runeKind;
      const def = RUNE_DEFS[kind];
      slot.state = 'empty';
      slot.runeKind = null;
      slot.pendingTelegraphKind = null;
      return {
        anchorId: slot.anchor.id,
        runeKind: kind,
        runeLabel: def.label,
        colorHex: def.colorHex,
        team: picker.team,
        unitId: picker.id,
        x: slot.anchor.x,
        z: slot.anchor.z,
      };
    }
    return null;
  }

  private toSlotSnapshot(slot: MutableRuneSlot, idx: number): RuneSlotSnapshot {
    const shownKind =
      slot.state === 'active'
        ? slot.runeKind
        : slot.state === 'telegraph'
          ? slot.pendingTelegraphKind
          : null;
    const def = shownKind ? RUNE_DEFS[shownKind] : null;
    const isNextTarget = idx === this.plannedSideIdx;
    return {
      anchorId: slot.anchor.id,
      anchorLabel: slot.anchor.label,
      x: slot.anchor.x,
      z: slot.anchor.z,
      state: slot.state,
      runeKind: shownKind,
      runeLabel: def?.label ?? null,
      colorHex: def?.colorHex ?? 0x94a3b8,
      timerSec: slot.state === 'telegraph' || isNextTarget ? Math.max(0, this.powerCycleTimer) : 0,
    };
  }

  public getSlotsSnapshot(): readonly RuneSlotSnapshot[] {
    return this.slots.map((s, i) => this.toSlotSnapshot(s, i));
  }

  /** Backward-compatible summary pointing at the highest-priority active or telegraphing slot. */
  public getSnapshot(): TidalRuneSnapshot {
    let bestActive: MutableRuneSlot | null = null;
    let bestTelegraph: MutableRuneSlot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s) continue;
      if (s.state === 'active') {
        if (!bestActive || (bestActive.runeKind === 'bounty' && s.runeKind !== 'bounty')) {
          bestActive = s;
        }
      } else if (s.state === 'telegraph' && !bestTelegraph) {
        bestTelegraph = s;
      }
    }
    const chosen = bestActive ?? bestTelegraph;
    if (!chosen) {
      return {
        state: 'cooldown',
        anchorId: null,
        label: null,
        runeKind: null,
        colorHex: 0x94a3b8,
        x: 0,
        z: 0,
        radius: RUNE_PICKUP_RANGE,
        timerSec: Math.max(0, this.powerCycleTimer),
        captureProgress: 0,
        capturingTeam: null,
      };
    }
    const shownKind = chosen.state === 'active' ? chosen.runeKind : chosen.pendingTelegraphKind;
    const def = shownKind ? RUNE_DEFS[shownKind] : null;
    return {
      state: chosen.state === 'active' ? 'active' : 'telegraph',
      anchorId: chosen.anchor.id,
      label: def ? `${chosen.anchor.label}·${def.shortLabel}` : chosen.anchor.label,
      runeKind: shownKind,
      colorHex: def?.colorHex ?? 0xfbbf24,
      x: chosen.anchor.x,
      z: chosen.anchor.z,
      radius: RUNE_PICKUP_RANGE,
      timerSec: Math.max(0, this.powerCycleTimer),
      captureProgress: 0,
      capturingTeam: null,
    };
  }
}
