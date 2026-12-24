import type { SeededRandom } from '@ure/math';
import { TEST_VANGUARD_ARCHETYPE } from '../data/combat-defs';
import type { GameModeConfig, TeamId } from '../data/game-mode';
import { HEROES_BY_ID } from '../data/heroes-defs';
import type { FastTravelDestDef, FastTravelGateDef } from '../data/map-blueprint';
import type { AugmentSystem } from './augment-system';
import type { CombatEvent } from './combat-resolver';
import type { EconomySystem } from './economy-system';
import type { HeroTravelPhase, M0GateState } from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import type { MinionWaveSystem } from './minion-wave-system';
import type { ObjectiveSystem } from './objective-system';
import { Fnv1aHasher } from './sim-geometry';
import type {
  AbilitySlotSnapshot,
  AugmentDraftSnapshot,
  HeroDraftSnapshot,
  M2StructureState,
  MatchState,
  SimDelayedAoe,
  SimDelayedAoeSnapshot,
  SimProjectile,
  SimProjectileSnapshot,
  SimUnit,
  SimUnitSnapshot,
  SimWorldSnapshot,
  SimZone,
  SimZoneSnapshot,
} from './sim-types';
import { computeCooldownScale } from './stats-and-modifiers';
import type { StructureSystem } from './structure-system';

/** Extracted visibility evaluator, deterministic state hasher, and snapshot builder (Layer 2). */

const BRUSH_REVEAL_PROXIMITY = 3.2;

export function isUnitVisibleToTeam(
  target: SimUnit,
  activeTeam: TeamId,
  units: readonly SimUnit[],
  map: CompiledMap,
): boolean {
  if (target.team === activeTeam || target.isDummy) return true;
  if (target.modifiers.hasFlag('revealed')) return true;
  if (!map.viewshed.isVisible(target.x, target.z, 0.25)) return false;

  const brush = map.getBrushAt(target.x, target.z);
  if (!brush) return true;

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.team !== activeTeam) continue;
    const allyBrush = map.getBrushAt(u.x, u.z);
    if (allyBrush?.id === brush.id) return true;
    if (Math.hypot(u.x - target.x, u.z - target.z) <= BRUSH_REVEAL_PROXIMITY) return true;
  }
  return false;
}

export function computeSimWorldHash(params: {
  tickCount: number;
  rng: SeededRandom;
  economy: EconomySystem;
  minions: MinionWaveSystem;
  units: readonly SimUnit[];
  structures: StructureSystem;
  projectiles: readonly SimProjectile[];
  delayedAoes: readonly SimDelayedAoe[];
  zones: readonly SimZone[];
}): number {
  const h = new Fnv1aHasher();
  h.pushInt(params.tickCount);
  h.pushInt(params.rng.getState());
  h.pushFloat(params.economy.gold, 10);
  h.pushInt(params.economy.level);
  h.pushInt(params.minions.currentWaveCount);
  for (const u of params.units) {
    h.pushInt(u.id);
    h.pushInt(u.alive ? 1 : 0);
    h.pushFloat(u.x);
    h.pushFloat(u.y);
    h.pushFloat(u.z);
    h.pushFloat(u.hp, 10);
    h.pushFloat(u.modifiers.getShieldTotal(), 10);
    h.pushInt(u.modifiers.modifiers.length);
  }
  for (const st of params.structures.getAllStates()) {
    h.pushInt(st.alive ? 1 : 0);
    h.pushFloat(st.hp, 10);
  }
  for (const p of params.projectiles) {
    h.pushInt(p.id);
    h.pushFloat(p.x);
    h.pushFloat(p.z);
  }
  for (const a of params.delayedAoes) {
    h.pushInt(a.id);
    h.pushFloat(a.remainingSec);
  }
  for (const z of params.zones) {
    h.pushInt(z.id);
    h.pushFloat(z.remainingSec);
  }
  return h.digest();
}

export interface BuildSnapshotParams {
  readonly tickCount: number;
  readonly simTimeSec: number;
  readonly matchLoop: boolean;
  readonly matchState: MatchState;
  readonly mode: GameModeConfig;
  readonly activeTeam: TeamId;
  readonly map: CompiledMap;
  readonly hero: SimUnit;
  readonly economy: EconomySystem;
  readonly structures: StructureSystem;
  readonly minions: MinionWaveSystem;
  readonly objectives: ObjectiveSystem;
  readonly augments: AugmentSystem;
  readonly enableAugments: boolean;
  readonly minionsEnabled: boolean;
  readonly visionVersion: number;
  readonly units: readonly SimUnit[];
  readonly projectiles: readonly SimProjectile[];
  readonly delayedAoes: readonly SimDelayedAoe[];
  readonly zones: readonly SimZone[];
  readonly pendingEvents: readonly CombatEvent[];
  readonly heroDraftOptions: readonly string[];
  readonly heroDraftRerolls: number;
  readonly travelPhase: HeroTravelPhase;
  readonly travelGate: FastTravelGateDef | null;
  readonly travelDest: FastTravelDestDef | null;
  readonly travelTimer: number;
  readonly inShopZone: boolean;
  readonly resolveGateDestination: (gate: FastTravelGateDef) => FastTravelDestDef | null;
}

export function buildSimWorldSnapshot(p: BuildSnapshotParams): SimWorldSnapshot {
  const sample = p.map.sampleAt(p.hero.x, p.hero.z);
  const brush = p.map.getBrushAt(p.hero.x, p.hero.z);

  const structures: M2StructureState[] = p.structures.getAllStates().map((st) => ({
    def: st.def,
    alive: st.alive,
    vulnerable: st.vulnerable,
    hp: st.hp,
    maxHp: st.maxHp,
    targetUnitId: st.targetUnitId,
    backdoorActive: st.backdoorActive,
  }));

  const gates: M0GateState[] = p.map.blueprint.fastTravelGates.map((def) => {
    const activeDest = p.resolveGateDestination(def);
    return { def, activeDest, available: activeDest !== null };
  });

  const travelProgress =
    p.travelPhase === 'channeling' && p.travelGate
      ? Math.min(1, p.travelTimer / p.travelGate.channelSec)
      : p.travelPhase === 'flying' && p.travelGate
        ? Math.min(1, p.travelTimer / p.travelGate.flightSec)
        : 0;

  const unitSnaps: SimUnitSnapshot[] = p.units.map((u) => {
    const heroDef = u.heroId ? HEROES_BY_ID.get(u.heroId) : undefined;
    return {
      id: u.id,
      archetypeId: u.archetype.id,
      label: u.archetype.label,
      team: u.team,
      isPlayer: u.isPlayer,
      isHero: u.isHero,
      isAi: u.isAi,
      isDummy: u.isDummy,
      heroId: u.heroId,
      role: heroDef?.role ?? u.archetype.role ?? null,
      tintHex: heroDef?.tintHex ?? u.archetype.tintHex ?? (u.team === 'blue' ? 0x3b82f6 : 0xef4444),
      augmentIds: u.isHero && p.enableAugments ? [...p.augments.getSelectedIds(u.id)] : [],
      level: u.economy?.level ?? p.mode.startingLevel,
      alive: u.alive,
      x: u.x,
      y: u.y,
      z: u.z,
      prevX: u.prevX,
      prevY: u.prevY,
      prevZ: u.prevZ,
      yaw: u.yaw,
      prevYaw: u.prevYaw,
      radius: u.radius,
      hp: u.hp,
      maxHp: u.stats.maxHp,
      shield: u.modifiers.getShieldTotal(),
      moveSpeed: u.stats.moveSpeed,
      attackPhase: u.attackPhase,
      debuffFlags: u.modifiers.getActiveDebuffFlags(),
      stunned: u.modifiers.hasFlag('stun') || u.modifiers.hasFlag('airborne'),
      visibleToActiveTeam: isUnitVisibleToTeam(u, p.activeTeam, p.units, p.map),
      stats: { ...u.stats },
      respawnRemaining: Math.max(0, u.respawnTimer),
    };
  });

  const projSnaps: SimProjectileSnapshot[] = p.projectiles.map((pr) => ({
    id: pr.id,
    sourceId: pr.sourceId,
    team: pr.team,
    abilityId: pr.abilityId,
    x: pr.x,
    y: pr.y,
    z: pr.z,
    prevX: pr.prevX,
    prevZ: pr.prevZ,
    radius: pr.radius,
    heightLayer: pr.heightLayer,
    damageType: pr.damageType,
    isAutoAttack: pr.isAutoAttack,
  }));

  const aoeSnaps: SimDelayedAoeSnapshot[] = p.delayedAoes.map((a) => ({
    id: a.id,
    sourceId: a.sourceId,
    team: a.team,
    abilityId: a.abilityId,
    x: a.x,
    y: a.y,
    z: a.z,
    radius: a.radius,
    remainingSec: a.remainingSec,
    delaySec: a.delaySec,
  }));

  const zoneSnaps: SimZoneSnapshot[] = p.zones.map((z) => ({
    id: z.id,
    sourceId: z.sourceId,
    team: z.team,
    abilityId: z.abilityId,
    x: z.x,
    y: z.y,
    z: z.z,
    radius: z.radius,
    remainingSec: z.remainingSec,
    durationSec: z.durationSec,
    isHealZone: z.healPerTick > 0,
  }));

  const abilitySnaps: AbilitySlotSnapshot[] = [...p.hero.abilities.values()].map((ab) => ({
    slot: ab.slot,
    id: ab.id,
    label: ab.label,
    cooldownRemaining: p.hero.abilityCooldowns.get(ab.slot) ?? 0,
    cooldownTotal: ab.cooldownSec * computeCooldownScale(p.hero.stats.cooldownHaste),
    range: ab.range,
    casting: p.hero.castState?.ability.slot === ab.slot,
  }));

  const heroDraft: HeroDraftSnapshot = {
    options: [...p.heroDraftOptions],
    rerollsRemaining: p.heroDraftRerolls,
    selectedHeroId: p.hero.heroId ?? TEST_VANGUARD_ARCHETYPE.id,
  };

  const playerAugState = p.enableAugments ? p.augments.getState(p.hero.id) : null;
  const augmentDraft: AugmentDraftSnapshot | null = playerAugState?.pendingOffer
    ? {
        tier: playerAugState.pendingOffer.tier,
        options: playerAugState.pendingOffer.options,
        matchedIds: playerAugState.pendingOffer.matchedIds,
        rerollsRemaining: playerAugState.pendingOffer.rerollsRemaining,
      }
    : null;

  return {
    tick: p.tickCount,
    simTimeSec: p.simTimeSec,
    matchLoop: p.matchLoop,
    matchState: p.matchState,
    teamSize: p.mode.teamSize,
    overloadActive: p.simTimeSec >= p.mode.overloadStartSec,
    gold: Math.floor(p.economy.gold),
    level: p.economy.level,
    xp: Math.floor(p.economy.xp),
    xpToNext: p.economy.getXpToNextLevel(),
    playerStats: { ...p.hero.stats },
    airdropRemainingSec: p.economy.airdropRemainingSec,
    canShopNow: p.economy.canShopNow(p.inShopZone, p.hero.alive),
    inventory: p.economy.getSnapshots(p.hero.stats.cooldownHaste),
    activeTeam: p.activeTeam,
    hero: {
      team: p.hero.team,
      x: p.hero.x,
      y: p.hero.y,
      z: p.hero.z,
      prevX: p.hero.prevX,
      prevY: p.hero.prevY,
      prevZ: p.hero.prevZ,
      yaw: p.hero.yaw,
      prevYaw: p.hero.prevYaw,
      speed: p.hero.stats.moveSpeed,
      moving:
        p.hero.waypointIndex < p.hero.waypoints.length ||
        p.travelPhase === 'flying' ||
        p.hero.dashState !== null,
      zone: sample.zone,
      brushId: brush?.id ?? null,
      brushLabel: brush?.label ?? null,
      waypoints: p.hero.waypoints,
      waypointIndex: p.hero.waypointIndex,
      targetX: p.hero.targetX,
      targetZ: p.hero.targetZ,
      travelPhase: p.travelPhase,
      travelProgress,
      travelDestLabel: p.travelDest?.label ?? null,
      inShopZone: p.inShopZone,
    },
    structures,
    gates,
    tidalRune: p.objectives.getSnapshot(),
    waveCount: p.minions.currentWaveCount,
    nextWaveSec: p.minions.getNextWaveRemaining(p.simTimeSec),
    minionsEnabled: p.minionsEnabled,
    visionVersion: p.visionVersion,
    navVersion: p.map.navGrid.version,
    units: unitSnaps,
    projectiles: projSnaps,
    delayedAoes: aoeSnaps,
    zones: zoneSnaps,
    abilities: abilitySnaps,
    heroDraft,
    augmentDraft,
    playerAugments: p.enableAugments ? [...p.augments.getSelectedIds(p.hero.id)] : [],
    playerAttackTargetId: p.hero.attackTargetId,
    playerAttackStructureId: p.hero.attackStructureId,
    allHeroAugments: p.enableAugments ? p.augments.getAllSelectedSnapshot() : {},
    combatEvents: [...p.pendingEvents],
  };
}
