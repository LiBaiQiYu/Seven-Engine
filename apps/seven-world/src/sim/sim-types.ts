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
import type { TidalRuneSnapshot, RuneSlotSnapshot } from './objective-system';
import type { RuneKind } from '../data/runes-defs';
import type { ModifierContainer } from './stats-and-modifiers';

/** Internal & snapshot contracts for Seven World M1/M2 SimWorld (Layer 2: zero DOM / renderer deps). */

export type MatchState = 'playing' | 'blue-victory' | 'red-victory';

export interface M2StructureState extends M0StructureState {
  readonly hp: number;
  readonly maxHp: number;
  readonly targetUnitId: number | null;
  readonly backdoorActive: boolean;
  readonly attackChargeProgress?: number | undefined;
  readonly heatStacks?: number | undefined;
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

export type AbilityIndicatorKind =
  'none' | 'direction' | 'line' | 'circle' | 'cone' | 'unit-target' | 'dash';

export type AbilityTargetFilter = 'none' | 'ground' | 'enemy-unit' | 'ally-hero' | 'any-unit';

export type ManualOrderKind =
  'none' | 'move' | 'attack-unit' | 'attack-structure' | 'attack-move' | 'hold';

export type CombatActionState =
  | 'idle'
  | 'moving'
  | 'acquiring'
  | 'approaching'
  | 'attack-windup'
  | 'attack-backswing'
  | 'casting'
  | 'dashing'
  | 'knockback'
  | 'traveling'
  | 'dead';

export type ProjectileVisualKind =
  'skillshot' | 'unit-auto' | 'tower-shot' | 'structure-bolt' | 'siege-shell';

export interface AbilitySlotSnapshot {
  readonly slot: AbilitySlot;
  readonly id: string;
  readonly label: string;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
  readonly range: number;
  readonly casting: boolean;
  /** Active cast phase for this slot: windup (cast-point) or channel (guided). */
  readonly castingPhase: 'none' | 'windup' | 'channel';
  readonly castRemainingSec: number;
  readonly castDurationSec: number;
  readonly castProgress: number;
  readonly indicatorKind: AbilityIndicatorKind;
  readonly indicatorRadius: number;
  readonly indicatorWidth: number;
  readonly indicatorHalfAngleRad: number;
  readonly secondaryRadius: number;
  readonly selfCentered: boolean;
  readonly targetFilter: AbilityTargetFilter;
  readonly blocksOnWall: boolean;
  readonly canCrossCliff: boolean;
  readonly castType: 'instant' | 'cast-point' | 'channel';
  readonly windupSec: number;
  readonly mechanicTags: readonly string[];
  readonly summary: string;
}

export interface ActiveRuneBuffSnapshot {
  readonly kind: RuneKind;
  readonly label: string;
  readonly colorHex: number;
  readonly remainingSec: number;
  readonly durationSec: number;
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
  readonly isSummon: boolean;
  readonly ownerUnitId?: number | null | undefined;
  readonly summonRemainingSec?: number | undefined;
  readonly summonDurationSec?: number | undefined;
  readonly summonAttackCount?: number | undefined;
  readonly summonSplitAfter?: number | undefined;
  readonly primaryShieldId?: string | null | undefined;
  readonly manualOrderKind?: ManualOrderKind | undefined;
  readonly waypoints?: readonly NavPoint2D[] | undefined;
  readonly waypointIndex?: number | undefined;
  readonly targetX?: number | null | undefined;
  readonly targetZ?: number | null | undefined;
  readonly channeling: boolean;
  readonly channelProgress: number;
  /** Unified active cast/channel indicator payload (none while idle). */
  readonly castPhase: 'none' | 'windup' | 'channel';
  readonly castAbilityId: string | null;
  readonly castLabel: string | null;
  readonly castSlot: AbilitySlot | null;
  readonly castRemainingSec: number;
  readonly castDurationSec: number;
  readonly castProgress: number;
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
  readonly behaviorState: CombatActionState;
  readonly attackWindupSec: number;
  readonly attackBackswingSec: number;
  readonly debuffFlags: readonly StatusFlag[];
  readonly stunned: boolean;
  readonly inStasis: boolean;
  readonly inBrushStealth: boolean;
  readonly activeRuneBuffs?: readonly ActiveRuneBuffSnapshot[] | undefined;
  readonly visibleToActiveTeam: boolean;
  readonly revealedInFog: boolean;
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
  readonly targetStructureId: string | null;
  readonly kind: ProjectileVisualKind;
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
  readonly visualStyle: 'default' | 'heal' | 'void';
}

export interface SimVortexSnapshot {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly outerPullRadius: number;
  readonly controlRadius: number;
  readonly durationSec: number;
  readonly remainingSec: number;
  readonly elapsedSec: number;
  readonly channeled: boolean;
  readonly visionRadius: number;
}

export interface SimPeriodicPulseSnapshot {
  readonly id: number;
  readonly abilityId: string;
  readonly sourceId: number;
  readonly targetId: number;
  readonly pulsesRemaining: number;
  readonly totalPulses: number;
  readonly nextPulseInSec: number;
  readonly intervalSec: number;
}

export interface SimVisionZoneSnapshot {
  readonly id: number;
  readonly team: TeamId;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly remainingSec: number;
  readonly durationSec: number;
  readonly flying: boolean;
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
  readonly runes: readonly RuneSlotSnapshot[];
  readonly waveCount: number;
  readonly nextWaveSec: number;
  readonly minionsEnabled: boolean;
  readonly units: readonly SimUnitSnapshot[];
  readonly projectiles: readonly SimProjectileSnapshot[];
  readonly delayedAoes: readonly SimDelayedAoeSnapshot[];
  readonly zones: readonly SimZoneSnapshot[];
  readonly vortices: readonly SimVortexSnapshot[];
  readonly periodicPulses?: readonly SimPeriodicPulseSnapshot[] | undefined;
  readonly visionZones: readonly SimVisionZoneSnapshot[];
  readonly heroVisionRadius: number;
  readonly isNightVision: boolean;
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
    readonly width: number;
    readonly halfAngleRad: number;
    readonly secondaryRadius: number;
    readonly targetX: number;
    readonly targetZ: number;
    readonly endX: number;
    readonly endZ: number;
    readonly hitWall: boolean;
    readonly targetUnitId: number | null;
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

export interface ActiveChannelState {
  readonly abilityId: string;
  readonly slot: AbilitySlot;
  remainingSec: number;
  readonly durationSec: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly vortexId: number | null;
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
  readonly isSummon: boolean;
  readonly ownerUnitId: number | null;
  summonRemainingSec: number;
  summonDurationSec: number;
  summonAttackCount: number;
  summonSplitAfter: number;
  summonSplitGen: number;
  summonMaxSplitGen: number;
  summonMaxPerCaster: number;
  readonly anchorX: number;
  readonly anchorZ: number;
  readonly autoShieldAmount: number;
  autoShieldTimer: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  yaw: number;
  prevYaw: number;
  vx: number;
  vz: number;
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
  pathGoalX: number;
  pathGoalZ: number;
  pathNavVersion: number;
  pendingRepath: boolean;
  stuckTimer: number;
  lastProgressX: number;
  lastProgressZ: number;
  attackSlotX: number;
  attackSlotZ: number;
  hasAttackSlot: boolean;
  attackTargetId: number | null;
  attackStructureId: string | null;
  attackMoveTarget: { x: number; z: number } | null;
  manualOrderKind: ManualOrderKind;
  behaviorState: CombatActionState;
  attackPhase: 'idle' | 'windup' | 'backswing';
  attackTimer: number;
  attackCooldown: number;
  attackFired: boolean;
  castState: ActiveCastState | null;
  channelState: ActiveChannelState | null;
  dashState: ActiveDashState | null;
  knockbackState: ActiveKnockbackState | null;
  travelPhase: HeroTravelPhase;
  respawnTimer: number;
  pendingRuneAnchorId: string | null;
  runeInvisFadeSec: number;
  runeRegenHealAccum: number;
  runeRegenEmitTimer: number;
}

export interface SimProjectile {
  active: boolean;
  id: number;
  sourceId: number;
  team: TeamId;
  abilityId: string;
  isAutoAttack: boolean;
  projectileKind: ProjectileVisualKind;
  speed: number;
  maxRange: number;
  radius: number;
  heightLayer: 'ground' | 'air';
  damage: number;
  damageType: DamageType;
  onHitModifier?: ModifierDef | undefined;
  bonusVsShieldMultiplier?: number | undefined;
  targetUnitId: number | null;
  targetStructureId: string | null;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endY: number;
  endZ: number;
  totalDist: number;
  arcHeight: number;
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
  readonly maxHpPctPerTick: number;
  readonly maxHpNonHeroCap: number;
  readonly visualStyle: 'default' | 'heal' | 'void';
}

export interface SimVortex {
  readonly id: number;
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly outerPullRadius: number;
  readonly controlRadius: number;
  readonly durationSec: number;
  remainingSec: number;
  readonly tickIntervalSec: number;
  tickTimer: number;
  readonly damagePerTick: number;
  readonly damageType: DamageType;
  readonly channeled: boolean;
  readonly visionRadius: number;
  readonly capturedUnitIds: Set<number>;
}

export interface SimPeriodicPulse {
  readonly id: number;
  readonly sourceId: number;
  readonly targetId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly debuffId: string;
  remainingPulses: number;
  readonly totalPulses: number;
  pulseIndex: number;
  readonly intervalSec: number;
  timerSec: number;
  readonly damagePerPulse: number;
  readonly damageType: DamageType;
  readonly pulseModifier?: ModifierDef | undefined;
}

export interface SimVisionZone {
  readonly id: number;
  readonly team: TeamId;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  remainingSec: number;
  readonly durationSec: number;
  readonly flying: boolean;
}
