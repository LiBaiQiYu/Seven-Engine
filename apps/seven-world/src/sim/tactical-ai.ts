import type { SeededRandom } from '@ure/math';
import type { AbilityDef, AbilitySlot } from '../data/combat-defs';
import type { TeamId } from '../data/game-mode';
import { HEROES_BY_ID } from '../data/heroes-defs';
import { ITEMS_BY_ID } from '../data/items-defs';
import type { AugmentSystem } from './augment-system';
import type { TidalRuneSnapshot } from './objective-system';
import type { SimDelayedAoe, SimUnit } from './sim-types';
import type { StructureSystem } from './structure-system';

/** Lightweight deterministic tactical AI controller for 3v3 / 5v5 heroes (Layer 2: headless). */

export interface AiContext {
  readonly units: readonly SimUnit[];
  readonly structures: StructureSystem;
  readonly tidalRune: TidalRuneSnapshot;
  readonly delayedAoes: readonly SimDelayedAoe[];
  readonly augments: AugmentSystem;
  readonly rng: SeededRandom;
  readonly tick: number;
  readonly isInShopZone: (u: SimUnit) => boolean;
  readonly onMove: (u: SimUnit, x: number, z: number) => void;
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
}

const SLOTS_OFFENSE: readonly AbilitySlot[] = ['r', 'q', 'w', 'e'];

function getFountainX(team: TeamId): number {
  return team === 'blue' ? -137 : 137;
}

function pickBestTargetHero(
  u: SimUnit,
  units: readonly SimUnit[],
  maxRange: number,
): SimUnit | null {
  let best: SimUnit | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < units.length; i++) {
    const other = units[i];
    if (!other || !other.alive || !other.isHero || other.team === u.team) continue;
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

function pickBestMinion(u: SimUnit, units: readonly SimUnit[], maxRange: number): SimUnit | null {
  let best: SimUnit | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < units.length; i++) {
    const other = units[i];
    if (!other || !other.alive || !other.isMinion || other.team === u.team) continue;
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
      p.kind === 'reveal',
  );
}

export function stepTacticalAi(u: SimUnit, ctx: AiContext): void {
  if (!u.isAi || !u.isHero) return;

  // Always auto-pick augments & shop while dead or alive.
  tryAutoPickAugment(u, ctx);
  tryAutoBuy(u, ctx);

  if (!u.alive || u.travelPhase === 'flying' || u.dashState || u.knockbackState) return;
  // Stagger AI ticks deterministically per unit id.
  if ((ctx.tick + u.id * 2) % 4 !== 0) return;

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
      const ez = d > 0.1 ? dz / d : u.id % 2 === 0 ? 1 : -1;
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

  // 3. Low-HP retreat + defensive cooldowns.
  if (hpRatio < 0.28) {
    const defSlot = pickDefensiveSlot(u);
    if (defSlot) {
      ctx.onCastAbility(u, defSlot, u.x, u.z, u.id);
    }
    const activeSlots = u.economy?.getActiveSlotIndices() ?? [];
    for (let i = 0; i < activeSlots.length; i++) {
      const sIdx = activeSlots[i];
      const entry = sIdx !== undefined ? u.economy?.slots[sIdx] : undefined;
      if (entry?.item.active && entry.cooldownRemaining <= 0) {
        ctx.onUseActiveItem(u, i, homeX, 0);
        break;
      }
    }
    const nearThreat = pickBestTargetHero(u, ctx.units, 16);
    if (nearThreat || Math.abs(u.x - homeX) > 10) {
      ctx.onMove(u, homeX, 0);
      return;
    }
  }

  // 4. Fountain Hexgate fast-travel back to lane when healthy.
  if (Math.abs(u.x) > 118 && hpRatio > 0.85 && ctx.onUseGate) {
    ctx.onUseGate(u);
  }

  // 4b. Support / Enchanter ally heal & shield check.
  if (hpRatio < 0.65) {
    const defSlot = pickDefensiveSlot(u);
    if (defSlot) {
      ctx.onCastAbility(u, defSlot, u.x, u.z, u.id);
    }
  }

  // 5. Contest Tidal Rune in the shallows when active or telegraphing soon.
  const rune = ctx.tidalRune;
  if (
    (rune.state === 'active' || (rune.state === 'telegraph' && rune.timerSec < 4.0)) &&
    Math.hypot(rune.x - u.x, rune.z - u.z) <= 38
  ) {
    const enemyNearRune = pickBestTargetHero(u, ctx.units, 14);
    if (enemyNearRune) {
      engageTarget(u, enemyNearRune, ctx);
      return;
    }
    ctx.onMove(u, rune.x, rune.z);
    return;
  }

  // 6. Focus-fire enemy hero in engagement range.
  const enemyHero = pickBestTargetHero(u, ctx.units, 20);
  if (enemyHero) {
    engageTarget(u, enemyHero, ctx);
    return;
  }

  // 7. Last-hit / clear enemy minions.
  const enemyMinion = pickBestMinion(u, ctx.units, 18);
  if (enemyMinion) {
    ctx.onAttackUnit(u, enemyMinion);
    return;
  }

  // 8. Push vulnerable enemy structure when allied minions are nearby.
  const vulnStruct = ctx.structures
    .getAllStates()
    .find((st) => st.alive && st.vulnerable && st.def.team !== u.team);
  if (vulnStruct) {
    const dStruct = Math.hypot(vulnStruct.def.x - u.x, vulnStruct.def.z - u.z);
    const hasMinions = ctx.structures.hasNearbyEnemyMinion(vulnStruct, ctx.units);
    if (hasMinions) {
      ctx.onAttackStructure(u, vulnStruct.def.id);
      return;
    }
    if (dStruct > vulnStruct.def.attackRange + 5.5) {
      // Advance along lane, slight brush offset for variety.
      const zBias = ((u.id % 3) - 1) * 2.2;
      ctx.onMove(u, vulnStruct.def.x + dirToHome * (vulnStruct.def.attackRange + 4.5), zBias);
    } else {
      ctx.onMove(
        u,
        vulnStruct.def.x + dirToHome * (vulnStruct.def.attackRange + 6.0),
        (u.id % 2 === 0 ? 1 : -1) * 4,
      );
    }
  }
}

function engageTarget(u: SimUnit, target: SimUnit, ctx: AiContext): void {
  const dist = Math.hypot(target.x - u.x, target.z - u.z);
  const homeDir = u.team === 'blue' ? -1 : 1;

  // Ranged kiting / spacing: step back between attacks when enemy closes in.
  if (u.stats.attackRange > 4.2 && u.attackCooldown > 0.15 && dist < u.stats.attackRange * 0.55) {
    ctx.onMove(u, u.x + homeDir * 4.5, u.z + (u.id % 2 === 0 ? 1.5 : -1.5));
    return;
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
      const hasDelay = ab.primitives.some((p) => p.kind === 'delayed-aoe');
      const leadSec = hasDelay ? 0.45 : Math.min(0.35, dist / 28);
      ctx.onCastAbility(u, slot, target.x + vx * leadSec, target.z + vz * leadSec, target.id);
      return;
    }
  }
  ctx.onAttackUnit(u, target);
}
