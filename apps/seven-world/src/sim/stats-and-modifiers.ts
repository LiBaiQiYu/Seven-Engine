import type { ModifierDef, StatBlock, StatKey, StatusFlag } from '../data/combat-defs';

/** Stat pipeline, modifier container, shields, hard-CC cap/DR, and 2-tier dispel (Layer 2: headless). */

export const HARD_CC_CAP_SEC = 1.8;
export const DR_WINDOW_SEC = 10.0;
export const DR_MULTIPLIERS: readonly number[] = [1.0, 0.7, 0.4];

export interface ModifierInstance {
  readonly def: ModifierDef;
  readonly sourceUnitId: number;
  stacks: number;
  remainingSec: number;
  durationSec: number;
}

export interface ShieldInstance {
  readonly id: string;
  remaining: number;
  readonly maxAmount: number;
  remainingSec: number;
}

export interface ShieldAbsorbResult {
  readonly absorbed: number;
  readonly remainingDamage: number;
  readonly brokenIds: readonly string[];
}

export function computeMitigation(resist: number): number {
  if (resist >= 0) {
    return 100 / (100 + resist);
  }
  return 2 - 100 / (100 - resist);
}

export function computeCooldownScale(cooldownHaste: number): number {
  return 100 / (100 + Math.max(0, cooldownHaste));
}

function isHardCc(def: ModifierDef): boolean {
  if (!def.statusFlags) return false;
  for (let i = 0; i < def.statusFlags.length; i++) {
    const f = def.statusFlags[i];
    if (f === 'stun' || f === 'airborne') return true;
  }
  return false;
}

function clampStat(key: StatKey, value: number): number {
  switch (key) {
    case 'moveSpeed':
      return Math.max(2.0, Math.min(12.0, value));
    case 'attackSpeed':
      return Math.max(0.25, Math.min(3.5, value));
    case 'tenacity':
      return Math.max(0, Math.min(0.75, value));
    case 'maxHp':
      return Math.max(1, value);
    case 'attackDamage':
    case 'abilityPower':
    case 'attackRange':
    case 'cooldownHaste':
      return Math.max(0, value);
    case 'armor':
    case 'magicResist':
      return value;
  }
}

const STAT_KEYS: readonly StatKey[] = [
  'maxHp',
  'attackDamage',
  'abilityPower',
  'armor',
  'magicResist',
  'moveSpeed',
  'attackSpeed',
  'attackRange',
  'cooldownHaste',
  'tenacity',
];

/** Exact 4-stage pipeline: Base -> Additive -> Multiplicative -> Clamp. */
export function computeEffectiveStats(
  base: StatBlock,
  modifiers: readonly ModifierInstance[],
  riverFactor = 1.0,
): StatBlock {
  const add: Record<StatKey, number> = {
    maxHp: 0,
    attackDamage: 0,
    abilityPower: 0,
    armor: 0,
    magicResist: 0,
    moveSpeed: 0,
    attackSpeed: 0,
    attackRange: 0,
    cooldownHaste: 0,
    tenacity: 0,
  };
  const mul: Record<StatKey, number> = {
    maxHp: 0,
    attackDamage: 0,
    abilityPower: 0,
    armor: 0,
    magicResist: 0,
    moveSpeed: 0,
    attackSpeed: 0,
    attackRange: 0,
    cooldownHaste: 0,
    tenacity: 0,
  };

  const hasHaste = modifiers.some((m) => m.def.id === 'buff_rune_haste');
  for (let i = 0; i < modifiers.length; i++) {
    const mod = modifiers[i];
    if (!mod?.def.statMods) continue;
    const stacks = mod.stacks;
    for (let j = 0; j < mod.def.statMods.length; j++) {
      const entry = mod.def.statMods[j];
      if (!entry) continue;
      if (hasHaste && entry.stat === 'moveSpeed' && entry.value < 0) continue;
      if (entry.op === 'add') {
        add[entry.stat] += entry.value * stacks;
      } else {
        mul[entry.stat] += entry.value * stacks;
      }
    }
  }

  const out: StatBlock = {
    maxHp: base.maxHp,
    attackDamage: base.attackDamage,
    abilityPower: base.abilityPower,
    armor: base.armor,
    magicResist: base.magicResist,
    moveSpeed: base.moveSpeed,
    attackSpeed: base.attackSpeed,
    attackRange: base.attackRange,
    cooldownHaste: base.cooldownHaste,
    tenacity: base.tenacity,
  };

  for (let i = 0; i < STAT_KEYS.length; i++) {
    const key = STAT_KEYS[i];
    if (!key) continue;
    let val = (base[key] + add[key]) * Math.max(0.1, 1 + mul[key]);
    if (key === 'moveSpeed') {
      if (hasHaste) {
        val = 12.0; // Dota 2 Haste: max move speed & ignores river/slow penalties.
      } else {
        val *= riverFactor;
      }
    }
    out[key] = clampStat(key, val);
  }
  return out;
}

export class ModifierContainer {
  public readonly modifiers: ModifierInstance[] = [];
  public readonly shields: ShieldInstance[] = [];
  private readonly hardCcHistory: number[] = [];

  public applyModifier(
    def: ModifierDef,
    sourceUnitId: number,
    tenacity: number,
    nowSec: number,
  ): { applied: boolean; durationSec: number; drMultiplier: number } {
    let duration = Math.max(0, def.durationSec);
    let drMultiplier = 1.0;

    if (isHardCc(def)) {
      if (this.hasFlag('unstoppable') || this.hasFlag('stasis')) {
        return { applied: false, durationSec: 0, drMultiplier: 0 };
      }
      if (!def.isChannelAura) {
        this.pruneHardCcHistory(nowSec);
        const count = this.hardCcHistory.length;
        const idx = Math.min(count, DR_MULTIPLIERS.length - 1);
        drMultiplier = DR_MULTIPLIERS[idx] ?? 0.4;
        const clampedTenacity = Math.max(0, Math.min(0.75, tenacity));
        duration = Math.min(HARD_CC_CAP_SEC, duration * (1 - clampedTenacity) * drMultiplier);
        this.hardCcHistory.push(nowSec);
      }
    }

    if (duration <= 0) {
      return { applied: false, durationSec: 0, drMultiplier };
    }

    if (def.stackRule === 'stack-independent') {
      const existingCount = this.modifiers.filter((m) => m.def.id === def.id).length;
      if (existingCount >= def.maxStacks) {
        let oldestIdx = -1;
        let oldestRem = Infinity;
        for (let i = 0; i < this.modifiers.length; i++) {
          const m = this.modifiers[i];
          if (m && m.def.id === def.id && m.remainingSec < oldestRem) {
            oldestRem = m.remainingSec;
            oldestIdx = i;
          }
        }
        const oldest = oldestIdx >= 0 ? this.modifiers[oldestIdx] : undefined;
        if (oldest) {
          oldest.remainingSec = duration;
          oldest.durationSec = duration;
          return { applied: true, durationSec: duration, drMultiplier };
        }
      }
      this.modifiers.push({
        def,
        sourceUnitId,
        stacks: 1,
        remainingSec: duration,
        durationSec: duration,
      });
      return { applied: true, durationSec: duration, drMultiplier };
    }

    const existing = this.modifiers.find((m) => m.def.id === def.id);
    if (existing) {
      if (def.stackRule === 'highest-only') {
        if (duration > existing.remainingSec) {
          existing.remainingSec = duration;
          existing.durationSec = Math.max(existing.durationSec, duration);
        }
      } else {
        existing.stacks = Math.min(def.maxStacks, existing.stacks + 1);
        existing.remainingSec = Math.max(existing.remainingSec, duration);
        existing.durationSec = Math.max(existing.durationSec, duration);
      }
      return { applied: true, durationSec: existing.remainingSec, drMultiplier };
    }

    this.modifiers.push({
      def,
      sourceUnitId,
      stacks: 1,
      remainingSec: duration,
      durationSec: duration,
    });
    return { applied: true, durationSec: duration, drMultiplier };
  }

  public applyShield(id: string, amount: number, durationSec: number): void {
    const existing = this.shields.find((s) => s.id === id);
    if (existing) {
      existing.remaining = Math.max(existing.remaining, amount);
      existing.remainingSec = Math.max(existing.remainingSec, durationSec);
      return;
    }
    this.shields.push({
      id,
      remaining: Math.max(0, amount),
      maxAmount: Math.max(0, amount),
      remainingSec: Math.max(0, durationSec),
    });
  }

  public absorbShieldDamage(incoming: number, bonusVsShieldMultiplier = 1.0): ShieldAbsorbResult {
    if (incoming <= 0 || this.shields.length === 0) {
      return { absorbed: 0, remainingDamage: Math.max(0, incoming), brokenIds: [] };
    }
    const mult = Math.max(1.0, bonusVsShieldMultiplier);
    let remainingBase = incoming;
    let absorbed = 0;
    const brokenIds: string[] = [];

    // Soonest-expiring shields absorb damage first.
    this.shields.sort((a, b) => a.remainingSec - b.remainingSec);

    let i = 0;
    while (i < this.shields.length && remainingBase > 0) {
      const sh = this.shields[i];
      if (!sh) break;
      const effNeed = remainingBase * mult;
      if (sh.remaining > effNeed) {
        sh.remaining -= effNeed;
        absorbed += remainingBase;
        remainingBase = 0;
        i++;
      } else {
        const coveredBase = sh.remaining / mult;
        absorbed += coveredBase;
        remainingBase -= coveredBase;
        brokenIds.push(sh.id);
        this.shields.splice(i, 1);
      }
    }

    return { absorbed, remainingDamage: Math.max(0, remainingBase), brokenIds };
  }

  public dispel(tier: 'basic' | 'strong'): string[] {
    const removed: string[] = [];
    for (let i = this.modifiers.length - 1; i >= 0; i--) {
      const m = this.modifiers[i];
      if (!m || m.def.polarity !== 'debuff') continue;
      if (m.def.dispelTier === 'undispellable') continue;
      if (tier === 'basic' && m.def.dispelTier === 'basic') {
        removed.push(m.def.id);
        this.modifiers.splice(i, 1);
      } else if (
        tier === 'strong' &&
        (m.def.dispelTier === 'basic' || m.def.dispelTier === 'strong')
      ) {
        removed.push(m.def.id);
        this.modifiers.splice(i, 1);
      }
    }
    return removed;
  }

  public tick(dt: number, nowSec: number): void {
    for (let i = this.modifiers.length - 1; i >= 0; i--) {
      const m = this.modifiers[i];
      if (!m) continue;
      m.remainingSec -= dt;
      if (m.remainingSec <= 0) {
        this.modifiers.splice(i, 1);
      }
    }
    for (let i = this.shields.length - 1; i >= 0; i--) {
      const s = this.shields[i];
      if (!s) continue;
      s.remainingSec -= dt;
      if (s.remainingSec <= 0 || s.remaining <= 0) {
        this.shields.splice(i, 1);
      }
    }
    this.pruneHardCcHistory(nowSec);
  }

  public hasModifier(id: string): boolean {
    for (let i = 0; i < this.modifiers.length; i++) {
      if (this.modifiers[i]?.def.id === id) return true;
    }
    return false;
  }

  public removeModifier(id: string): boolean {
    let removed = false;
    for (let i = this.modifiers.length - 1; i >= 0; i--) {
      if (this.modifiers[i]?.def.id === id) {
        this.modifiers.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  }

  public hasFlag(flag: StatusFlag): boolean {
    for (let i = 0; i < this.modifiers.length; i++) {
      const flags = this.modifiers[i]?.def.statusFlags;
      if (!flags) continue;
      for (let j = 0; j < flags.length; j++) {
        if (flags[j] === flag) return true;
      }
    }
    return false;
  }

  public getShieldTotal(): number {
    let total = 0;
    for (let i = 0; i < this.shields.length; i++) {
      total += this.shields[i]?.remaining ?? 0;
    }
    return total;
  }

  public getActiveDebuffFlags(): StatusFlag[] {
    const out: StatusFlag[] = [];
    for (let i = 0; i < this.modifiers.length; i++) {
      const m = this.modifiers[i];
      if (!m || m.def.polarity !== 'debuff' || !m.def.statusFlags) continue;
      for (let j = 0; j < m.def.statusFlags.length; j++) {
        const f = m.def.statusFlags[j];
        if (f && !out.includes(f)) out.push(f);
      }
    }
    return out;
  }

  public getHardCcHistoryCount(nowSec: number): number {
    this.pruneHardCcHistory(nowSec);
    return this.hardCcHistory.length;
  }

  public clearAll(): void {
    this.modifiers.length = 0;
    this.shields.length = 0;
    this.hardCcHistory.length = 0;
  }

  private pruneHardCcHistory(nowSec: number): void {
    while (this.hardCcHistory.length > 0) {
      const first = this.hardCcHistory[0];
      if (first === undefined || nowSec - first <= DR_WINDOW_SEC) break;
      this.hardCcHistory.shift();
    }
  }
}
