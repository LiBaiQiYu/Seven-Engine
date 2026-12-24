import type { SeededRandom } from '@ure/math';
import {
  AUGMENTS_BY_ID,
  AUGMENTS_CATALOG,
  type AugmentDef,
  type AugmentHookDef,
  type AugmentHookTrigger,
  type AugmentTier,
} from '../data/augments-defs';
import type { DamageType, MechanicTag, StatModifierEntry } from '../data/combat-defs';

/** Tag-driven Augment Draft-3 system with ICD & anti-recursion guards (Layer 2: headless). */

export interface AugmentOffer {
  readonly tier: AugmentTier;
  readonly options: readonly AugmentDef[];
  readonly matchedIds: readonly string[];
  readonly rerollsRemaining: number;
}

export interface HeroAugmentState {
  readonly selectedIds: string[];
  pendingOffer: AugmentOffer | null;
  rerollsRemaining: number;
  readonly triggeredMilestones: Set<number>;
  readonly icdReadyAt: Map<string, number>;
}

export interface AugmentHookCallbacks {
  readonly onDerivedDamage: (amount: number, damageType: DamageType, augmentId: string) => void;
  readonly onSelfShield: (id: string, amount: number, durationSec: number) => void;
  readonly onSelfHeal: (amount: number) => void;
  readonly onCooldownRefund: (refundSec: number) => void;
}

const MILESTONE_TIERS: readonly { level: number; tier: AugmentTier }[] = [
  { level: 3, tier: 1 },
  { level: 5, tier: 2 },
  { level: 10, tier: 3 },
  { level: 14, tier: 3 },
];

function scoreTagMatch(aug: AugmentDef, heroTagSet: ReadonlySet<MechanicTag>): number {
  let score = 0;
  for (let i = 0; i < aug.matchTags.length; i++) {
    const t = aug.matchTags[i];
    if (t && heroTagSet.has(t)) score++;
  }
  return score;
}

function shuffleInPlace<T>(arr: T[], rng: SeededRandom): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    const tmp = arr[i];
    const swap = arr[j];
    if (tmp !== undefined && swap !== undefined) {
      arr[i] = swap;
      arr[j] = tmp;
    }
  }
}

/**
 * Generates a deterministic Draft-3 offer for `tier`:
 * prioritizes at least 2 tag-matched augments (when available) + 1 wildcard.
 */
export function generateDraftOffer(
  heroTags: readonly MechanicTag[],
  ownedIds: ReadonlySet<string>,
  tier: AugmentTier,
  rerollsRemaining: number,
  rng: SeededRandom,
  excludeIds?: ReadonlySet<string>,
): AugmentOffer {
  const tagSet = new Set<MechanicTag>(heroTags);
  const pool = AUGMENTS_CATALOG.filter(
    (a) => a.tier === tier && !ownedIds.has(a.id) && !(excludeIds?.has(a.id) ?? false),
  );
  const fallbackPool =
    pool.length >= 3
      ? pool
      : AUGMENTS_CATALOG.filter((a) => a.tier === tier && !ownedIds.has(a.id));

  const matched: AugmentDef[] = [];
  const wildcards: AugmentDef[] = [];
  for (let i = 0; i < fallbackPool.length; i++) {
    const a = fallbackPool[i];
    if (!a) continue;
    if (scoreTagMatch(a, tagSet) > 0) matched.push(a);
    else wildcards.push(a);
  }

  shuffleInPlace(matched, rng);
  shuffleInPlace(wildcards, rng);

  const chosen: AugmentDef[] = [];
  const matchedIds: string[] = [];

  // Pick up to 2 tag-matched augments first.
  for (let i = 0; i < matched.length && chosen.length < 2; i++) {
    const a = matched[i];
    if (!a) continue;
    chosen.push(a);
    matchedIds.push(a.id);
  }

  // Pick 1 wildcard (if available) to encourage cross-build discovery.
  if (wildcards.length > 0 && chosen.length < 3) {
    const w = wildcards[0];
    if (w) chosen.push(w);
  }

  // Fill any remaining slots from matched or wildcard leftovers.
  const rest = [...matched, ...wildcards];
  for (let i = 0; i < rest.length && chosen.length < 3; i++) {
    const a = rest[i];
    if (!a || chosen.some((c) => c.id === a.id)) continue;
    chosen.push(a);
    if (scoreTagMatch(a, tagSet) > 0) matchedIds.push(a.id);
  }

  return {
    tier,
    options: chosen,
    matchedIds,
    rerollsRemaining,
  };
}

export class AugmentSystem {
  private readonly states = new Map<number, HeroAugmentState>();

  public reset(): void {
    this.states.clear();
  }

  public ensureUnit(unitId: number): HeroAugmentState {
    let st = this.states.get(unitId);
    if (!st) {
      st = {
        selectedIds: [],
        pendingOffer: null,
        rerollsRemaining: 1,
        triggeredMilestones: new Set<number>(),
        icdReadyAt: new Map<string, number>(),
      };
      this.states.set(unitId, st);
    }
    return st;
  }

  public getState(unitId: number): HeroAugmentState {
    return this.ensureUnit(unitId);
  }

  public checkLevelMilestones(
    unitId: number,
    level: number,
    heroTags: readonly MechanicTag[],
    rng: SeededRandom,
  ): AugmentOffer | null {
    const st = this.ensureUnit(unitId);
    if (st.pendingOffer) return st.pendingOffer;

    for (let i = 0; i < MILESTONE_TIERS.length; i++) {
      const m = MILESTONE_TIERS[i];
      if (!m || level < m.level || st.triggeredMilestones.has(m.level)) continue;
      st.triggeredMilestones.add(m.level);
      const owned = new Set(st.selectedIds);
      st.pendingOffer = generateDraftOffer(heroTags, owned, m.tier, st.rerollsRemaining, rng);
      return st.pendingOffer;
    }
    return null;
  }

  public pickAugment(unitId: number, augmentId: string): boolean {
    const st = this.ensureUnit(unitId);
    const offer = st.pendingOffer;
    if (!offer) return false;
    if (!offer.options.some((o) => o.id === augmentId)) return false;
    if (!st.selectedIds.includes(augmentId)) {
      st.selectedIds.push(augmentId);
    }
    st.pendingOffer = null;
    return true;
  }

  public rerollAugment(
    unitId: number,
    heroTags: readonly MechanicTag[],
    rng: SeededRandom,
  ): AugmentOffer | null {
    const st = this.ensureUnit(unitId);
    const offer = st.pendingOffer;
    if (!offer || st.rerollsRemaining <= 0) return null;
    st.rerollsRemaining -= 1;
    const owned = new Set(st.selectedIds);
    const exclude = new Set(offer.options.map((o) => o.id));
    st.pendingOffer = generateDraftOffer(
      heroTags,
      owned,
      offer.tier,
      st.rerollsRemaining,
      rng,
      exclude,
    );
    return st.pendingOffer;
  }

  public collectStatMods(unitId: number): StatModifierEntry[] {
    const st = this.states.get(unitId);
    if (!st || st.selectedIds.length === 0) return [];
    const out: StatModifierEntry[] = [];
    for (let i = 0; i < st.selectedIds.length; i++) {
      const id = st.selectedIds[i];
      const def = id ? AUGMENTS_BY_ID.get(id) : undefined;
      if (!def) continue;
      for (let j = 0; j < def.statMods.length; j++) {
        const sm = def.statMods[j];
        if (sm) out.push(sm);
      }
    }
    return out;
  }

  public getSelectedIds(unitId: number): readonly string[] {
    return this.states.get(unitId)?.selectedIds ?? [];
  }

  public getAllSelectedSnapshot(): Record<number, readonly string[]> {
    const out: Record<number, readonly string[]> = {};
    for (const [id, st] of this.states) {
      out[id] = [...st.selectedIds];
    }
    return out;
  }

  public dispatchHook(
    trigger: AugmentHookTrigger,
    unitId: number,
    simTimeSec: number,
    targetHpRatio: number,
    callbacks: AugmentHookCallbacks,
  ): number {
    const st = this.states.get(unitId);
    if (!st || st.selectedIds.length === 0) return 0;
    let fired = 0;
    for (let i = 0; i < st.selectedIds.length; i++) {
      const id = st.selectedIds[i];
      const def = id ? AUGMENTS_BY_ID.get(id) : undefined;
      if (!def?.hook || def.hook.trigger !== trigger) continue;

      const readyAt = st.icdReadyAt.get(def.id) ?? 0;
      if (simTimeSec < readyAt) continue;
      if (def.internalCooldownSec > 0) {
        st.icdReadyAt.set(def.id, simTimeSec + def.internalCooldownSec);
      }

      this.executeHook(def.id, def.hook, targetHpRatio, callbacks);
      fired++;
    }
    return fired;
  }

  private executeHook(
    augmentId: string,
    hook: AugmentHookDef,
    targetHpRatio: number,
    callbacks: AugmentHookCallbacks,
  ): void {
    if (hook.derivedDamage) {
      let dmg = hook.derivedDamage.amount;
      if (
        hook.derivedDamage.bonusIfTargetLowHpRatio !== undefined &&
        hook.derivedDamage.bonusMultiplier !== undefined &&
        targetHpRatio <= hook.derivedDamage.bonusIfTargetLowHpRatio
      ) {
        dmg *= hook.derivedDamage.bonusMultiplier;
      }
      callbacks.onDerivedDamage(dmg, hook.derivedDamage.damageType, augmentId);
    }
    if (hook.selfShield) {
      callbacks.onSelfShield(
        hook.selfShield.id,
        hook.selfShield.amount,
        hook.selfShield.durationSec,
      );
    }
    if (hook.selfHeal && hook.selfHeal > 0) {
      callbacks.onSelfHeal(hook.selfHeal);
    }
    if (hook.cooldownRefundSec && hook.cooldownRefundSec > 0) {
      callbacks.onCooldownRefund(hook.cooldownRefundSec);
    }
  }
}
