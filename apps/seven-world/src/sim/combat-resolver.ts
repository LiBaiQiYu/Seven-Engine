import type { SeededRandom } from '@ure/math';
import type { DamageType, StatBlock } from '../data/combat-defs';
import type { RuneKind } from '../data/runes-defs';
import { type ModifierContainer, computeMitigation } from './stats-and-modifiers';

/** Unified 7-step combat damage resolution pipeline & combat events (Layer 2: headless). */

export interface DamageEvent {
  readonly sourceUnitId: number;
  readonly targetUnitId: number;
  readonly abilityOrItemId: string;
  readonly damageType: DamageType;
  readonly rawAmount: number;
  readonly sourceFlags: {
    readonly isAutoAttack: boolean;
    readonly isDot: boolean;
    readonly isDerivedAugment: boolean;
    readonly bonusVsShieldMultiplier?: number | undefined;
    readonly lifestealRatio?: number | undefined;
  };
}

export interface CombatUnitState {
  readonly id: number;
  alive: boolean;
  x: number;
  y: number;
  z: number;
  hp: number;
  stats: StatBlock;
  readonly modifiers: ModifierContainer;
}

export type CombatEvent =
  | {
      readonly kind: 'damage';
      readonly tick: number;
      readonly sourceId: number;
      readonly targetId: number;
      readonly abilityId: string;
      readonly damageType: DamageType;
      readonly amount: number;
      readonly absorbed: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'miss';
      readonly tick: number;
      readonly sourceId: number;
      readonly targetId: number;
      readonly reason: 'uphill';
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'heal';
      readonly tick: number;
      readonly targetId: number;
      readonly amount: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'shield';
      readonly tick: number;
      readonly targetId: number;
      readonly shieldId: string;
      readonly amount: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'shieldBreak';
      readonly tick: number;
      readonly targetId: number;
      readonly shieldId: string;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'ccApplied';
      readonly tick: number;
      readonly sourceId?: number | undefined;
      readonly targetId: number;
      readonly modifierId: string;
      readonly label: string;
      readonly ccCategory?: 'hard' | 'soft' | 'none' | undefined;
      readonly durationSec: number;
      readonly drMultiplier: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'dispel';
      readonly tick: number;
      readonly targetId: number;
      readonly tier: 'basic' | 'strong';
      readonly removedCount: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'wallSlam';
      readonly tick: number;
      readonly sourceId: number;
      readonly targetId: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'projectileHit';
      readonly tick: number;
      readonly projectileId: number;
      readonly abilityId: string;
      readonly targetId: number | null;
      readonly hitWall: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'aoeDetonate';
      readonly tick: number;
      readonly abilityId: string;
      readonly radius: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'dash';
      readonly tick: number;
      readonly unitId: number;
      readonly fromX: number;
      readonly fromZ: number;
      readonly toX: number;
      readonly toZ: number;
    }
  | {
      readonly kind: 'blink';
      readonly tick: number;
      readonly unitId: number;
      readonly abilityId: string;
      readonly fromX: number;
      readonly fromZ: number;
      readonly toX: number;
      readonly toZ: number;
    }
  | {
      readonly kind: 'towerFire';
      readonly tick: number;
      readonly structureId: string;
      readonly team: 'blue' | 'red';
      readonly targetUnitId: number;
      readonly heatStacks: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'pullTether';
      readonly tick: number;
      readonly sourceId: number;
      readonly targetId: number | null;
      readonly fromX: number;
      readonly fromZ: number;
      readonly toX: number;
      readonly toZ: number;
    }
  | {
      readonly kind: 'meleeSlash';
      readonly tick: number;
      readonly sourceId: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly yaw: number;
      readonly radius: number;
      readonly team: 'blue' | 'red';
      readonly style?:
        'vanguard' | 'bruiser' | 'assassin' | 'minion' | 'super' | 'ability' | undefined;
      readonly targetX?: number | undefined;
      readonly targetY?: number | undefined;
      readonly targetZ?: number | undefined;
    }
  | {
      readonly kind: 'death';
      readonly tick: number;
      readonly killerId: number;
      readonly victimId: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'respawn';
      readonly tick: number;
      readonly unitId: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'structureDestroyed';
      readonly tick: number;
      readonly structureId: string;
      readonly team: 'blue' | 'red';
      readonly isNexus: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'structureHit';
      readonly tick: number;
      readonly sourceId: number;
      readonly structureId: string;
      readonly damage: number;
      readonly backdoorActive: boolean;
      readonly isRanged: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'runeCaptured';
      readonly tick: number;
      readonly team: 'blue' | 'red';
      readonly anchorId: string;
      readonly pickerUnitId?: number | undefined;
      readonly runeKind?: RuneKind | undefined;
      readonly runeLabel?: string | undefined;
      readonly colorHex?: number | undefined;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'levelUp';
      readonly tick: number;
      readonly unitId: number;
      readonly level: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'vortexOpen';
      readonly tick: number;
      readonly vortexId: number;
      readonly sourceId: number;
      readonly team: 'blue' | 'red';
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly outerPullRadius: number;
      readonly controlRadius: number;
      readonly durationSec: number;
    }
  | {
      readonly kind: 'vortexCollapse';
      readonly tick: number;
      readonly vortexId: number;
      readonly sourceId: number;
      readonly interrupted: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'maleficePulse';
      readonly tick: number;
      readonly sourceId: number;
      readonly targetId: number;
      readonly pulseIndex: number;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  | {
      readonly kind: 'summonSpawn';
      readonly tick: number;
      readonly sourceId: number;
      readonly unitId: number;
      readonly isSplit: boolean;
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly originX?: number | undefined;
      readonly originZ?: number | undefined;
    };

export const UPHILL_MISS_ELEVATION_DIFF = 0.85;
export const UPHILL_MISS_CHANCE = 0.25;
export const RANGED_ATTACK_THRESHOLD = 3.5;

export interface ResolveDamageOptions {
  readonly tick: number;
  readonly outgoingAmp?: number | undefined;
  readonly incomingAmp?: number | undefined;
  readonly onPostDamageHook?: ((event: DamageEvent, hpDealt: number) => void) | undefined;
}

export interface ResolveDamageResult {
  readonly missed: boolean;
  readonly mitigated: number;
  readonly absorbed: number;
  readonly hpDealt: number;
  readonly killed: boolean;
}

/**
 * Exact 7-step combat damage resolution pipeline:
 * 1) Guard & uphill miss -> 2) Amp -> 3) Mitigation -> 4) Shield -> 5) HP/Lifesteal -> 6) Death -> 7) Post Hook.
 */
export function resolveDamage(
  event: DamageEvent,
  source: CombatUnitState | null,
  target: CombatUnitState,
  rng: SeededRandom,
  outEvents: CombatEvent[],
  options: ResolveDamageOptions,
): ResolveDamageResult {
  const { tick } = options;

  // Step 1: Alive / immunity guard & uphill ranged auto-attack miss.
  if (
    !target.alive ||
    target.modifiers.hasFlag('invulnerable') ||
    target.modifiers.hasFlag('untargetable') ||
    target.modifiers.hasFlag('stasis')
  ) {
    return { missed: false, mitigated: 0, absorbed: 0, hpDealt: 0, killed: false };
  }

  if (
    event.sourceFlags.isAutoAttack &&
    source &&
    source.stats.attackRange > RANGED_ATTACK_THRESHOLD &&
    target.y - source.y > UPHILL_MISS_ELEVATION_DIFF &&
    rng.nextBool(UPHILL_MISS_CHANCE)
  ) {
    outEvents.push({
      kind: 'miss',
      tick,
      sourceId: event.sourceUnitId,
      targetId: target.id,
      reason: 'uphill',
      x: target.x,
      y: target.y,
      z: target.z,
    });
    return { missed: true, mitigated: 0, absorbed: 0, hpDealt: 0, killed: false };
  }

  // Step 2: Outgoing / incoming amplification.
  const amp = Math.max(0, (options.outgoingAmp ?? 1.0) * (options.incomingAmp ?? 1.0));
  const amplified = Math.max(0, event.rawAmount * amp);

  // Step 3: Resistance mitigation.
  let mitigated = amplified;
  if (event.damageType === 'physical') {
    mitigated = amplified * computeMitigation(target.stats.armor);
  } else if (event.damageType === 'magical') {
    mitigated = amplified * computeMitigation(target.stats.magicResist);
  }

  // Step 4: Shield absorption (with optional shield-break multiplier).
  const shieldRes = target.modifiers.absorbShieldDamage(
    mitigated,
    event.sourceFlags.bonusVsShieldMultiplier ?? 1.0,
  );
  for (let i = 0; i < shieldRes.brokenIds.length; i++) {
    const shieldId = shieldRes.brokenIds[i];
    if (!shieldId) continue;
    outEvents.push({
      kind: 'shieldBreak',
      tick,
      targetId: target.id,
      shieldId,
      x: target.x,
      y: target.y,
      z: target.z,
    });
  }

  // Step 5: HP deduction & lifesteal.
  const prevHp = target.hp;
  const hpDealt = Math.min(prevHp, shieldRes.remainingDamage);
  target.hp = Math.max(0, prevHp - hpDealt);

  if (hpDealt > 0 && source && source.alive && event.sourceFlags.lifestealRatio) {
    const grievousMult = source.modifiers.hasFlag('grievous') ? 0.6 : 1.0;
    const healAmt = hpDealt * event.sourceFlags.lifestealRatio * grievousMult;
    if (healAmt > 0) {
      const gained = Math.min(source.stats.maxHp - source.hp, healAmt);
      source.hp += gained;
      if (gained > 0.5) {
        outEvents.push({
          kind: 'heal',
          tick,
          targetId: source.id,
          amount: gained,
          x: source.x,
          y: source.y,
          z: source.z,
        });
      }
    }
  }

  outEvents.push({
    kind: 'damage',
    tick,
    sourceId: event.sourceUnitId,
    targetId: target.id,
    abilityId: event.abilityOrItemId,
    damageType: event.damageType,
    amount: Math.round(hpDealt),
    absorbed: Math.round(shieldRes.absorbed),
    x: target.x,
    y: target.y,
    z: target.z,
  });

  // Step 6: Death check.
  let killed = false;
  if (target.hp <= 0) {
    target.alive = false;
    killed = true;
    outEvents.push({
      kind: 'death',
      tick,
      killerId: event.sourceUnitId,
      victimId: target.id,
      x: target.x,
      y: target.y,
      z: target.z,
    });
  }

  // Step 7: Post-damage hook (hard anti-recursion guard when isDerivedAugment === true).
  if (!event.sourceFlags.isDerivedAugment && options.onPostDamageHook) {
    options.onPostDamageHook(event, hpDealt);
  }

  return {
    missed: false,
    mitigated,
    absorbed: shieldRes.absorbed,
    hpDealt,
    killed,
  };
}
