import type { NavPoint2D } from '@ure/nav';
import type {
  AbilityDef,
  AbilitySlot,
  DamageType,
  HeroRole,
  ModifierDef,
  StatBlock,
  StatusFlag,
  UnitArchetypeDef,
} from '../data/combat-defs';
import type { AugmentDef, AugmentTier } from '../data/augments-defs';
import type { TeamId } from '../data/game-mode';
import type { CombatEvent, CombatUnitState } from './combat-resolver';
import type { EconomySystem } from './economy-system';
import type { HeroTravelPhase, M0StructureState, M0WorldSnapshot } from './m0-sandbox';
import type { TidalRuneSnapshot } from './objective-system';
import type { ModifierContainer } from './stats-and-modifiers';

/** Internal & snapshot contracts for Seven World M1/M2 SimWorld (Layer 2: zero DOM / renderer deps). */

export type MatchState = 'playing' | 'blue-victory' | 'red-victory';

export interface M2StructureState extends M0StructureState {
  readonly hp: number;
  readonly maxHp: number;
  readonly targetUnitId: number | null;
  readonly backdoorActive: boolean;
}

export interface InventorySlotSnapshot {
  readonly slotIndex: number;
  readonly itemId: string;
  readonly label: string;
  readonly tier: 1 | 2;
  readonly hasActive: boolean;
  readonly activeKey: string | null;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
}

export type AbilityIndicatorKind = 'none' | 'line' | 'circle' | 'dash';

export interface AbilitySlotSnapshot {
  readonly slot: AbilitySlot;
  readonly id: string;
  readonly label: string;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
  readonly range: number;
  readonly casting: boolean;
  readonly indicatorKind: AbilityIndicatorKind;
  readonly indicatorRadius: number;
  readonly mechanicTags: readonly string[];
  readonly summary: string;
}

export interface SimUnitSnapshot {
  readonly id: number;
  readonly archetypeId: string;
  readonly label: string;
  readonly team: TeamId;
  readonly isPlayer: boolean;
  readonly isHero: boolean;
  readonly isAi: boolean;
  readonly isDummy: boolean;
  readonly heroId: string | null;
  readonly role: HeroRole | null;
  readonly tintHex: number;
  readonly augmentIds: readonly string[];
  readonly level: number;
  readonly alive: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly prevX: number;
  readonly prevY: number;
  readonly prevZ: number;
  readonly yaw: number;
  readonly prevYaw: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly moveSpeed: number;
  readonly attackPhase: 'idle' | 'windup' | 'backswing';
  readonly debuffFlags: readonly StatusFlag[];
  readonly stunned: boolean;
  readonly inStasis: boolean;
  readonly inBrushStealth: boolean;
  readonly visibleToActiveTeam: boolean;
  readonly stats: StatBlock;
  readonly respawnRemaining: number;
}

export interface SimProjectileSnapshot {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly prevX: number;
  readonly prevZ: number;
  readonly radius: number;
  readonly heightLayer: 'ground' | 'air';
  readonly damageType: DamageType;
  readonly isAutoAttack: boolean;
}

export interface SimDelayedAoeSnapshot {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly remainingSec: number;
  readonly delaySec: number;
}

export interface SimZoneSnapshot {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly remainingSec: number;
  readonly durationSec: number;
  readonly isHealZone: boolean;
}

export interface HeroDraftSnapshot {
  readonly options: readonly string[];
  readonly rerollsRemaining: number;
  readonly selectedHeroId: string;
}

export interface AugmentDraftSnapshot {
  readonly tier: AugmentTier;
  readonly options: readonly AugmentDef[];
  readonly matchedIds: readonly string[];
  readonly rerollsRemaining: number;
}

export interface SimWorldSnapshot extends M0WorldSnapshot {
  readonly simTimeSec: number;
  readonly matchLoop: boolean;
  readonly matchState: MatchState;
  readonly blueKills: number;
  readonly redKills: number;
  readonly teamSize: number;
  readonly overloadActive: boolean;
  readonly gold: number;
  readonly level: number;
  readonly xp: number;
  readonly xpToNext: number;
  readonly playerStats: StatBlock;
  readonly airdropRemainingSec: number;
  readonly canShopNow: boolean;
  readonly inventory: readonly InventorySlotSnapshot[];
  readonly structures: readonly M2StructureState[];
  readonly tidalRune: TidalRuneSnapshot;
  readonly waveCount: number;
  readonly nextWaveSec: number;
  readonly minionsEnabled: boolean;
  readonly units: readonly SimUnitSnapshot[];
  readonly projectiles: readonly SimProjectileSnapshot[];
  readonly delayedAoes: readonly SimDelayedAoeSnapshot[];
  readonly zones: readonly SimZoneSnapshot[];
  readonly abilities: readonly AbilitySlotSnapshot[];
  readonly heroDraft: HeroDraftSnapshot;
  readonly augmentDraft: AugmentDraftSnapshot | null;
  readonly playerAugments: readonly string[];
  readonly playerAttackTargetId: number | null;
  readonly playerAttackStructureId: string | null;
  readonly castPreview: {
    readonly slot: AbilitySlot;
    readonly indicatorKind: AbilityIndicatorKind;
    readonly radius: number;
    readonly targetX: number;
    readonly targetZ: number;
  } | null;
  readonly allHeroAugments: Readonly<Record<number, readonly string[]>>;
  readonly combatEvents: readonly CombatEvent[];
}

export interface ActiveDashState {
  readonly startX: number;
  readonly startZ: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly speed: number;
  elapsedSec: number;
  readonly durationSec: number;
}

export interface ActiveKnockbackState {
  readonly sourceId: number;
  readonly abilityId: string;
  readonly dirX: number;
  readonly dirZ: number;
  remainingDist: number;
  readonly speed: number;
  readonly wallSlamDamage: number;
  readonly wallSlamStunSec: number;
}

export interface ActiveCastState {
  readonly ability: AbilityDef;
  remainingSec: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly targetId: number | null;
}

export interface SimUnit extends CombatUnitState {
  readonly id: number;
  archetype: UnitArchetypeDef;
  team: TeamId;
  readonly isPlayer: boolean;
  readonly isHero: boolean;
  readonly isAi: boolean;
  heroId: string | null;
  readonly isDummy: boolean;
  readonly isMinion: boolean;
  readonly anchorX: number;
  readonly anchorZ: number;
  readonly autoShieldAmount: number;
  autoShieldTimer: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  yaw: number;
  prevYaw: number;
  radius: number;
  stats: StatBlock;
  readonly modifiers: ModifierContainer;
  readonly abilities: Map<AbilitySlot, AbilityDef>;
  readonly abilityCooldowns: Map<AbilitySlot, number>;
  readonly economy: EconomySystem | null;
  waypoints: NavPoint2D[];
  waypointIndex: number;
  targetX: number | null;
  targetZ: number | null;
  attackTargetId: number | null;
  attackStructureId: string | null;
  attackMoveTarget: { x: number; z: number } | null;
  attackPhase: 'idle' | 'windup' | 'backswing';
  attackTimer: number;
  attackCooldown: number;
  attackFired: boolean;
  castState: ActiveCastState | null;
  dashState: ActiveDashState | null;
  knockbackState: ActiveKnockbackState | null;
  travelPhase: HeroTravelPhase;
  respawnTimer: number;
}

export interface SimProjectile {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly isAutoAttack: boolean;
  readonly speed: number;
  readonly maxRange: number;
  readonly radius: number;
  readonly heightLayer: 'ground' | 'air';
  readonly damage: number;
  readonly damageType: DamageType;
  readonly onHitModifier?: ModifierDef | undefined;
  readonly bonusVsShieldMultiplier?: number | undefined;
  readonly targetUnitId: number | null;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevZ: number;
  dirX: number;
  dirZ: number;
  traveled: number;
}

export interface SimDelayedAoe {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly delaySec: number;
  remainingSec: number;
  readonly damage: number;
  readonly damageType: DamageType;
  readonly onHitModifier?: ModifierDef | undefined;
}

export interface SimZone {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly durationSec: number;
  remainingSec: number;
  readonly tickIntervalSec: number;
  tickTimer: number;
  readonly damagePerTick: number;
  readonly damageType: DamageType;
  readonly onTickModifier?: ModifierDef | undefined;
  readonly healPerTick: number;
}
