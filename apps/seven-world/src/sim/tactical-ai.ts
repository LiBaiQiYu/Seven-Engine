import type { SeededRandom } from '@ure/math';
import type { AbilityDef, AbilitySlot } from '../data/combat-defs';
import type { TeamId } from '../data/game-mode';
import { HEROES_BY_ID } from '../data/heroes-defs';
import { ITEMS_BY_ID } from '../data/items-defs';
import type { AugmentSystem } from './augment-system';
import type { RuneSlotSnapshot, TidalRuneSnapshot } from './objective-system';
import type { SimDelayedAoe, SimUnit } from './sim-types';
import type { StructureSystem } from './structure-system';

/** Lightweight deterministic tactical AI controller for 3v3 / 5v5 heroes (Layer 2: headless). */

export interface AiContext {
  readonly units: readonly SimUnit[];
  readonly structures: StructureSystem;
  readonly tidalRune: TidalRuneSnapshot;
  readonly runes?: readonly RuneSlotSnapshot[] | undefined;
  readonly delayedAoes: readonly SimDelayedAoe[];
  readonly augments: AugmentSystem;
  readonly rng: SeededRandom;
  readonly tick: number;
  readonly simTimeSec?: number;
  readonly isInShopZone: (u: SimUnit) => boolean;
  readonly onMove: (u: SimUnit, x: number, z: number) => void;
  readonly onPickupRune?: (u: SimUnit, anchorId: string) => void;
  readonly onAttackUnit: (u: SimUnit, target: SimUnit) => void;
  readonly onAttackStructure: (u: SimUnit, structureId: string) => void;
  readonly onCastAbility: (
    u: SimUnit,
    slot: AbilitySlot,
    tx: number,
    tz: number,
    tid: number | null,
  ) => void;
  readonly onUseActiveItem: (u: SimUnit, activeIndex: number, tx: number, tz: number) => void;
  readonly onUseGate?: (u: SimUnit) => void;
  readonly canSeeUnit?: (observerTeam: TeamId, target: SimUnit) => boolean;
}

const SLOTS_OFFENSE: readonly AbilitySlot[] = ['r', 'q', 'w', 'e'];

function getFountainX(team: TeamId): number {
  return team === 'blue' ? -137 : 137;
}

function pickBestTargetHero(
  u: SimUnit,
  units: readonly SimUnit[],
  maxRange: number,
  canSeeUnit?: (observerTeam: TeamId, target: SimUnit) => boolean,
): SimUnit | null {
  let best: SimUnit | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < units.length; i++) {
    const other = units[i];
    if (!other || !other.alive || !other.isHero || other.team === u.team) continue;
    if (canSeeUnit && !canSeeUnit(u.team, other)) continue;
    const d = Math.hypot(other.x - u.x, other.z - u.z);
    if (d > maxRange) continue;
    // Focus-fire low-HP enemies first, break ties by distance.
    const hpRatio = other.hp / Math.max(1, other.stats.maxHp);
    const score = hpRatio * 18 + d;
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

function pickBestMinion(
  u: SimUnit,
  units: readonly SimUnit[],
  maxRange: number,
  canSeeUnit?: (observerTeam: TeamId, target: SimUnit) => boolean,
): SimUnit | null {
  let best: SimUnit | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < units.length; i++) {
    const other = units[i];
    if (!other || !other.alive || !other.isMinion || other.team === u.team) continue;
    if (canSeeUnit && !canSeeUnit(u.team, other)) continue;
    const d = Math.hypot(other.x - u.x, other.z - u.z);
    if (d > maxRange) continue;
    // Prefer last-hittable minions.
    const score = other.hp < u.stats.attackDamage * 1.4 ? d * 0.4 : d + 8;
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

function pickDefensiveSlot(u: SimUnit): AbilitySlot | null {
  const order: readonly AbilitySlot[] = ['d', 'w', 'e', 'r'];
  for (let i = 0; i < order.length; i++) {
    const slot = order[i];
    if (!slot || (u.abilityCooldowns.get(slot) ?? 0) > 0) continue;
    const ab = u.abilities.get(slot);
    if (!ab) continue;
    const isDef = ab.primitives.some(
      (p) =>
        p.kind === 'shield' ||
        p.kind === 'heal' ||
        p.kind === 'dispel' ||
        p.kind === 'ally-shield' ||
        p.kind === 'ally-heal',
    );
    if (isDef) return slot;
  }
  return null;
}

function pickEscapeDashSlot(u: SimUnit): AbilitySlot | null {
  for (const [slot, ab] of u.abilities) {
    if ((u.abilityCooldowns.get(slot) ?? 0) > 0) continue;
    if (ab.primitives.some((p) => p.kind === 'dash' || p.kind === 'blink')) return slot;
  }
  return null;
}

function tryAutoBuy(u: SimUnit, ctx: AiContext): void {
  const eco = u.economy;
  if (!eco) return;
  const canShop = eco.canShopNow(ctx.isInShopZone(u), u.alive);
  if (!canShop) return;
  const heroDef = u.heroId ? HEROES_BY_ID.get(u.heroId) : undefined;
  const build = heroDef?.preferredItems ?? [
    'item_stride_boots',
    'item_ruby_crystal',
    'item_longsword',
    'item_cloth_armor',
  ];
  for (let i = 0; i < build.length; i++) {
    const itemId = build[i];
    if (!itemId) continue;
    const alreadyOwned = eco.slots.some((s) => s.item.id === itemId);
    if (alreadyOwned) continue;
    const item = ITEMS_BY_ID.get(itemId);
    if (!item || eco.gold < item.cost) continue;
    eco.buyItem(itemId, true);
    break;
  }
}

function tryAutoPickAugment(u: SimUnit, ctx: AiContext): void {
  const st = ctx.augments.getState(u.id);
  const offer = st.pendingOffer;
  if (!offer || offer.options.length === 0) return;
  // Prefer tag-matched augment if present.
  const preferredId =
    offer.matchedIds[0] ?? offer.options[ctx.rng.nextInt(0, offer.options.length - 1)]?.id;
  if (preferredId) {
    ctx.augments.pickAugment(u.id, preferredId);
  }
}

function isOffensiveAbility(ab: AbilityDef): boolean {
  return ab.primitives.some(
    (p) =>
      p.kind === 'projectile' ||
      p.kind === 'knockback' ||
      p.kind === 'pull' ||
      p.kind === 'delayed-aoe' ||
      p.kind === 'zone' ||
      p.kind === 'reveal' ||
      p.kind === 'periodic-pulse' ||
      p.kind === 'summon' ||
      p.kind === 'vortex',
  );
}

export function stepTacticalAi(u: SimUnit, ctx: AiContext, slotIndex = 0): void {
  if (!u.isAi || !u.isHero) return;

  // Always auto-pick augments & shop while dead or alive.
  tryAutoPickAugment(u, ctx);
  tryAutoBuy(u, ctx);

  // Never self-interrupt channeled ultimates or active cast-point windups.
  if (u.channelState || u.castState) return;

  if ((ctx.simTimeSec ?? 99) < 1.8) return;
  if (!u.alive || u.travelPhase === 'flying' || u.dashState || u.knockbackState) return;
  // Stagger AI ticks symmetrically per team slot so Blue slot k and Red slot k share cadence.
  if ((ctx.tick + slotIndex) % 4 !== 0) return;

  const hpRatio = u.hp / Math.max(1, u.stats.maxHp);
  const dirToHome = u.team === 'blue' ? -1 : 1;
  const homeX = getFountainX(u.team);

  // 1. Dodge incoming enemy delayed AOEs.
  for (let i = 0; i < ctx.delayedAoes.length; i++) {
    const aoe = ctx.delayedAoes[i];
    if (!aoe || aoe.team === u.team) continue;
    const dx = u.x - aoe.x;
    const dz = u.z - aoe.z;
    const d = Math.hypot(dx, dz);
    if (d <= aoe.radius + u.radius + 0.8) {
      const ex = d > 0.1 ? dx / d : dirToHome;
      const ez = d > 0.1 ? dz / d : slotIndex % 2 === 0 ? 1 : -1;
      const dashSlot = pickEscapeDashSlot(u);
      if (dashSlot) {
        ctx.onCastAbility(u, dashSlot, u.x + ex * 7, u.z + ez * 7, null);
      } else {
        ctx.onMove(u, u.x + ex * (aoe.radius + 3.2), u.z + ez * (aoe.radius + 3.2));
      }
      return;
    }
  }

  // 2. Tower aggro avoidance: step back if enemy tower targets us without allied minion tanking.
  for (const st of ctx.structures.getAllStates()) {
    if (!st.alive || st.def.team === u.team || st.targetUnitId !== u.id) continue;
    const dx = u.x - st.def.x;
    const dz = u.z - st.def.z;
    const d = Math.hypot(dx, dz) || 1;
    ctx.onMove(u, st.def.x + (dx / d) * (st.def.attackRange + 2.8), st.def.z + (dz / d) * 0.6);
    return;
  }

  // 3. Low-HP retreat + defensive cooldowns & active items (Stasis Hourglass / Blink / Locket).
  if (hpRatio < 0.32) {
    const defSlot = pickDefensiveSlot(u);
    if (defSlot) {
      ctx.onCastAbility(u, defSlot, u.x, u.z, null);
    }
    const nearThreat = pickBestTargetHero(u, ctx.units, 14, ctx.canSeeUnit);
    if (!defSlot && nearThreat && Math.hypot(nearThreat.x - u.x, nearThreat.z - u.z) <= 9.5) {
      const escSlot = pickEscapeDashSlot(u);
      if (escSlot) {
        ctx.onCastAbility(u, escSlot, homeX, 0, null);
        return;
      }
    }
    const activeSlots = u.economy?.getActiveSlotIndices() ?? [];
    for (let i = 0; i < activeSlots.length; i++) {
      const sIdx = activeSlots[i];
      const entry = sIdx !== undefined ? u.economy?.slots[sIdx] : undefined;
      if (!entry?.item.active || entry.cooldownRemaining > 0) continue;
      if (entry.item.id === 'item_stasis_hourglass') {
        if (nearThreat && Math.hypot(nearThreat.x - u.x, nearThreat.z - u.z) <= 9.5) {
          ctx.onUseActiveItem(u, i, u.x, u.z);
          return;
        }
        continue;
      }
      if (entry.item.id === 'item_starlight_scanner') continue;
      ctx.onUseActiveItem(u, i, homeX, 0);
      break;
    }
    if (nearThreat || Math.abs(u.x - homeX) > 10) {
      ctx.onMove(u, homeX, 0);
      return;
    }
  }

  // 4. Fountain Hexgate fast-travel back to lane when healthy (after opening walkout).
  if ((ctx.simTimeSec ?? 99) >= 20.0 && Math.abs(u.x) > 122 && hpRatio > 0.72 && ctx.onUseGate) {
    ctx.onUseGate(u);
    return;
  }

  // 4b. Support / Enchanter ally heal & shield check.
  if (hpRatio < 0.65) {
    const defSlot = pickDefensiveSlot(u);
    if (defSlot) {
      ctx.onCastAbility(u, defSlot, u.x, u.z, null);
    }
  }

  // 5. Contest Dota 2 river runes (evaluate both North & South slots, prefer Regen/Shield when hurt).
  let bestRuneSlot: RuneSlotSnapshot | null = null;
  let bestRuneScore = Infinity;
  const runeSlots = ctx.runes;
  if (runeSlots && runeSlots.length > 0) {
    for (let i = 0; i < runeSlots.length; i++) {
      const slot = runeSlots[i];
      if (!slot) continue;
      if (slot.state !== 'active' && !(slot.state === 'telegraph' && slot.timerSec < 7.5)) {
        continue;
      }
      const d = Math.hypot(slot.x - u.x, slot.z - u.z);
      if (d > 62) continue;
      let priorityBias = 0;
      if (slot.state === 'active') {
        if (slot.runeKind === 'regeneration' || slot.runeKind === 'shield') {
          priorityBias = hpRatio < 0.65 ? -18 : -6;
        } else if (slot.runeKind === 'double_damage' || slot.runeKind === 'arcane') {
          priorityBias = -12;
        } else if (slot.runeKind === 'haste' || slot.runeKind === 'invisibility') {
          priorityBias = -9;
        } else {
          priorityBias = -4;
        }
      }
      const score = d + priorityBias;
      if (score < bestRuneScore) {
        bestRuneScore = score;
        bestRuneSlot = slot;
      }
    }
  }
  const runeTarget = bestRuneSlot
    ? {
        x: bestRuneSlot.x,
        z: bestRuneSlot.z,
        anchorId: bestRuneSlot.state === 'active' ? bestRuneSlot.anchorId : null,
      }
    : ctx.tidalRune.state === 'active' ||
        (ctx.tidalRune.state === 'telegraph' && ctx.tidalRune.timerSec < 7.5)
      ? {
          x: ctx.tidalRune.x,
          z: ctx.tidalRune.z,
          anchorId: ctx.tidalRune.state === 'active' ? ctx.tidalRune.anchorId : null,
        }
      : null;
  if (runeTarget && Math.hypot(runeTarget.x - u.x, runeTarget.z - u.z) <= 62) {
    // Use Starlight Scanner if carried and approaching rune contest.
    const activeSlots = u.economy?.getActiveSlotIndices() ?? [];
    for (let i = 0; i < activeSlots.length; i++) {
      const sIdx = activeSlots[i];
      const entry = sIdx !== undefined ? u.economy?.slots[sIdx] : undefined;
      if (
        entry?.item.id === 'item_starlight_scanner' &&
        entry.cooldownRemaining <= 0 &&
        Math.hypot(runeTarget.x - u.x, runeTarget.z - u.z) <= 23
      ) {
        ctx.onUseActiveItem(u, i, runeTarget.x, runeTarget.z);
        break;
      }
    }
    const enemyNearRune = pickBestTargetHero(u, ctx.units, 12, ctx.canSeeUnit);
    if (enemyNearRune && Math.hypot(runeTarget.x - u.x, runeTarget.z - u.z) > 4.0) {
      engageTarget(u, enemyNearRune, ctx, slotIndex);
      return;
    }
    if (runeTarget.anchorId && ctx.onPickupRune) {
      ctx.onPickupRune(u, runeTarget.anchorId);
    } else {
      ctx.onMove(u, runeTarget.x, runeTarget.z);
    }
    return;
  }

  // 5b. Healthy melee bruiser/assassin river/brush flank routing to pressure shallows.
  const heroDef = u.heroId ? HEROES_BY_ID.get(u.heroId) : undefined;
  if (
    heroDef &&
    (heroDef.role === 'assassin' || heroDef.role === 'bruiser') &&
    hpRatio > 0.7 &&
    Math.abs(u.x) < 42 &&
    Math.abs(u.z) < 8 &&
    !pickBestTargetHero(u, ctx.units, 16, ctx.canSeeUnit)
  ) {
    const flankZ = slotIndex % 2 === 0 ? -15.5 : 15.5;
    ctx.onMove(u, u.x + -dirToHome * 8, flankZ);
    return;
  }

  // 6. Focus-fire enemy hero in engagement range.
  const enemyHero = pickBestTargetHero(u, ctx.units, 20, ctx.canSeeUnit);
  if (enemyHero) {
    // Offensive Blink Dagger gap-close onto low-HP target when healthy.
    if (hpRatio > 0.55) {
      const dHero = Math.hypot(enemyHero.x - u.x, enemyHero.z - u.z);
      const tHpRatio = enemyHero.hp / Math.max(1, enemyHero.stats.maxHp);
      if (dHero > 5.0 && dHero < 13.0 && tHpRatio < 0.55) {
        const activeSlots = u.economy?.getActiveSlotIndices() ?? [];
        for (let i = 0; i < activeSlots.length; i++) {
          const sIdx = activeSlots[i];
          const entry = sIdx !== undefined ? u.economy?.slots[sIdx] : undefined;
          if (entry?.item.id === 'item_blink_dagger' && entry.cooldownRemaining <= 0) {
            ctx.onUseActiveItem(u, i, enemyHero.x, enemyHero.z);
            break;
          }
        }
      }
    }
    engageTarget(u, enemyHero, ctx, slotIndex);
    return;
  }

  // 7. Last-hit / clear enemy minions.
  const enemyMinion = pickBestMinion(u, ctx.units, 18, ctx.canSeeUnit);
  if (enemyMinion) {
    ctx.onAttackUnit(u, enemyMinion);
    return;
  }

  // 8. Push closest vulnerable enemy structure (Nexus prioritized).
  let vulnStruct = ctx.structures
    .getAllStates()
    .find((st) => st.alive && st.vulnerable && st.def.team !== u.team && st.def.kind === 'nexus');
  if (!vulnStruct) {
    let bestD = Infinity;
    for (const st of ctx.structures.getAllStates()) {
      if (!st.alive || !st.vulnerable || st.def.team === u.team) continue;
      const sd = Math.hypot(st.def.x - u.x, st.def.z - u.z);
      if (sd < bestD) {
        bestD = sd;
        vulnStruct = st;
      }
    }
  }
  if (vulnStruct) {
    const dStruct = Math.hypot(vulnStruct.def.x - u.x, vulnStruct.def.z - u.z);
    const hasMinions = ctx.structures.hasNearbyEnemyMinion(vulnStruct, ctx.units);
    const isUnarmed = vulnStruct.def.attackRange <= 0;
    if (
      hasMinions ||
      isUnarmed ||
      (vulnStruct.hp < 320 && hpRatio > 0.45) ||
      (u.stats.attackRange > vulnStruct.def.attackRange - 0.5 && hpRatio > 0.65)
    ) {
      ctx.onAttackStructure(u, vulnStruct.def.id);
      return;
    }
    if (dStruct > vulnStruct.def.attackRange + 5.5) {
      const zBias = ((slotIndex % 3) - 1) * 2.2;
      ctx.onMove(u, vulnStruct.def.x + dirToHome * (vulnStruct.def.attackRange + 4.5), zBias);
    } else {
      ctx.onMove(
        u,
        vulnStruct.def.x + dirToHome * (vulnStruct.def.attackRange + 6.0),
        (slotIndex % 2 === 0 ? 1 : -1) * 4,
      );
    }
  }
}

function engageTarget(u: SimUnit, target: SimUnit, ctx: AiContext, slotIndex = 0): void {
  const dist = Math.hypot(target.x - u.x, target.z - u.z);
  const homeDir = u.team === 'blue' ? -1 : 1;
  const hpRatio = u.hp / Math.max(1, u.stats.maxHp);

  // Ranged kiting / spacing: step back between attacks when enemy closes in.
  if (u.stats.attackRange > 4.2 && u.attackCooldown > 0.15 && dist < u.stats.attackRange * 0.55) {
    ctx.onMove(u, u.x + homeDir * 4.5, u.z + (slotIndex % 2 === 0 ? 1.5 : -1.5));
    return;
  }

  // Healthy melee gap-close dash onto targets outside immediate swing reach.
  if (u.stats.attackRange <= 3.5 && hpRatio > 0.45 && dist >= 4.0) {
    for (let i = 0; i < SLOTS_OFFENSE.length; i++) {
      const slot = SLOTS_OFFENSE[i];
      if (!slot || (u.abilityCooldowns.get(slot) ?? 0) > 0) continue;
      const ab = u.abilities.get(slot);
      if (!ab || !ab.primitives.some((p) => p.kind === 'dash')) continue;
      const effRange = ab.range > 0 ? ab.range : 8.0;
      if (dist <= effRange * 0.96) {
        ctx.onCastAbility(u, slot, target.x, target.z, target.id);
        return;
      }
    }
  }

  // Predictive skillshot lead based on target's last-tick velocity.
  const vx = (target.x - target.prevX) * 30;
  const vz = (target.z - target.prevZ) * 30;
  for (let i = 0; i < SLOTS_OFFENSE.length; i++) {
    const slot = SLOTS_OFFENSE[i];
    if (!slot || (u.abilityCooldowns.get(slot) ?? 0) > 0) continue;
    const ab = u.abilities.get(slot);
    if (!ab || !isOffensiveAbility(ab)) continue;
    const effRange = ab.range > 0 ? ab.range : 4.2;
    if (dist <= effRange * 0.96) {
      const isVortex = ab.primitives.some((p) => p.kind === 'vortex');
      if (isVortex) {
        ctx.onCastAbility(u, slot, target.x, target.z, target.id);
        return;
      }
      const hasDelay = ab.primitives.some((p) => p.kind === 'delayed-aoe');
      const leadSec = hasDelay ? 0.45 : Math.min(0.35, dist / 28);
      ctx.onCastAbility(u, slot, target.x + vx * leadSec, target.z + vz * leadSec, target.id);
      return;
    }
  }
  ctx.onAttackUnit(u, target);
}
