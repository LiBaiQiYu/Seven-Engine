import { SeededRandom } from '@ure/math';
import type { ViewshedObserver } from '@ure/terrain';
import {
  type AbilityDef,
  type AbilitySlot,
  type MechanicTag,
  type ModifierDef,
  type StatusFlag,
  TEST_DUMMY_ARCHETYPE,
  TEST_SANDBOX_ABILITIES,
  TEST_VANGUARD_ARCHETYPE,
  type UnitArchetypeDef,
} from '../data/combat-defs';
import {
  ARAM_3V3_MODE,
  ARAM_5V5_MODE,
  type GameModeConfig,
  type SimCommand,
  type TeamId,
} from '../data/game-mode';
import { HEROES_BY_ID, HERO_ROSTER, type HeroDef } from '../data/heroes-defs';
import {
  computeUnitVisionRadius,
  computeVisionRadii,
  isCasterChannelBroken,
  tickPeriodicPulsesStep,
  tickVisionZonesStep,
  tickVorticesStep,
  type VisionDayNightMode,
} from './vortex-and-pulses';
import { MINION_ARCHETYPES, SUMMON_ARCHETYPES, type MinionKind } from '../data/items-defs';
import {
  RUNE_ARCANE_CD_REFUND_RATIO,
  RUNE_BOUNTY_PICKER_BONUS_GOLD,
  RUNE_BOUNTY_PICKER_XP,
  RUNE_BUFF_ID_INVIS,
  RUNE_BUFF_ID_INVIS_FADE,
  RUNE_BUFF_ID_REGEN,
  RUNE_DEFS,
  RUNE_INVIS_FADE_BUFF,
  RUNE_INVIS_FADE_SEC,
  RUNE_PICKUP_RANGE,
  RUNE_REGEN_HP_PCT_PER_SEC,
  RUNE_SHIELD_ID,
  RUNE_SHIELD_MAX_HP_RATIO,
  computeBountyTeamGold,
} from '../data/runes-defs';
import type { FastTravelDestDef, FastTravelGateDef } from '../data/map-blueprint';
import {
  type AbilityExecContext,
  applyAttackAggroReveal,
  breakRuneInvisibility,
  dispatchHeroAugmentHook,
  executeAbilityPrimitives,
  handlePostDamageEffects,
  tryCastUnitAbility,
} from './ability-executor';
import { findStructureAttackSlot, findUnitAttackSlot } from './attack-positioning';
import {
  ATTACK_WINDUP_BREAK_BUFFER,
  STRUCTURE_WINDUP_BREAK_BUFFER,
  acquireAttackMoveTarget,
  findClickAssistTarget,
  getEffectiveAttackTimings,
  getUnitAttackRangeToStructure,
  getUnitAttackRangeToUnit,
  hasTacticalElevationSight,
  isUnitCannotAttack,
  isValidAttackTargetStructure,
  isValidAttackTargetUnit,
} from './attack-targeting';
import { AugmentSystem } from './augment-system';
import { type CombatEvent, resolveDamage } from './combat-resolver';
import { EconomySystem } from './economy-system';
import { type HeroTravelPhase, SIM_DT, SIM_HZ, VISION_MAX_ELEVATION_GAIN } from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import { MINION_BOUNTY_GOLD, MINION_BOUNTY_XP, MinionWaveSystem } from './minion-wave-system';
import { type NavTelemetry, NavigationSystem } from './navigation-system';
import { ObjectiveSystem } from './objective-system';
import { type ProjectilePoolStats, ProjectileSystem } from './projectile-system';
import { wrapAngle } from './sim-geometry';
import { buildSimWorldSnapshot, computeSimWorldHash } from './snapshot-builder';
import type {
  AbilitySlotSnapshot,
  AugmentDraftSnapshot,
  HeroDraftSnapshot,
  M2StructureState,
  MatchState,
  ProjectileVisualKind,
  SimDelayedAoe,
  SimDelayedAoeSnapshot,
  SimPeriodicPulse,
  SimProjectile,
  SimProjectileSnapshot,
  SimUnit,
  SimUnitSnapshot,
  SimVisionZone,
  SimVortex,
  SimWorldSnapshot,
  SimZone,
  SimZoneSnapshot,
} from './sim-types';
import {
  ModifierContainer,
  computeCooldownScale,
  computeEffectiveStats,
} from './stats-and-modifiers';
import { StructureSystem } from './structure-system';
import { stepTacticalAi } from './tactical-ai';
import { tickDelayedAoesStep, tickUnitDisplacements, tickZonesStep } from './unit-motion';

export { SIM_DT, SIM_HZ };
export type {
  AbilitySlotSnapshot,
  AugmentDraftSnapshot,
  HeroDraftSnapshot,
  M2StructureState,
  MatchState,
  SimDelayedAoeSnapshot,
  SimProjectileSnapshot,
  SimUnitSnapshot,
  SimWorldSnapshot,
  SimZoneSnapshot,
};

export interface SimWorldOptions {
  readonly matchLoop?: boolean | undefined;
  readonly mode?: GameModeConfig | undefined;
  readonly aiHeroes?: boolean | undefined;
  readonly aiAllHeroes?: boolean | undefined;
  readonly enableAugments?: boolean | undefined;
  readonly playerHeroId?: string | undefined;
}

const PLAYER_UNIT_ID = 1;
const DUMMY_RESPAWN_SEC = 4.0;
const OVERLOAD_STRUCT_AMP = 1.35;
const DUMMY_ANCHORS: readonly { id: number; x: number; z: number; autoShield: number }[] = [
  { id: 101, x: -18, z: -2.8, autoShield: 0 },
  { id: 102, x: -6, z: 0.5, autoShield: 0 },
  { id: 103, x: -28, z: 3.5, autoShield: 220 },
];

const HARD_CC_FLAGS: readonly StatusFlag[] = ['root', 'silence', 'disarm', 'stun', 'airborne'];

const REAL_CC_FLAGS: readonly StatusFlag[] = ['slow', ...HARD_CC_FLAGS];

export interface SpawnProjectileOptions {
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly isAutoAttack: boolean;
  readonly projectileKind?: ProjectileVisualKind | undefined;
  readonly x: number;
  readonly z: number;
  readonly startY?: number | undefined;
  readonly dirX: number;
  readonly dirZ: number;
  readonly speed: number;
  readonly maxRange: number;
  readonly radius: number;
  readonly heightLayer: 'ground' | 'air';
  readonly damage: number;
  readonly damageType: 'physical' | 'magical' | 'true';
  readonly onHitModifier?: ModifierDef | undefined;
  readonly bonusVsShieldMultiplier?: number | undefined;
  readonly targetUnitId?: number | null | undefined;
  readonly targetStructureId?: string | null | undefined;
  readonly endX?: number | undefined;
  readonly endY?: number | undefined;
  readonly endZ?: number | undefined;
  readonly arcHeight?: number | undefined;
}

/** 30Hz deterministic Seven World simulation kernel (zero DOM / zero renderer deps). */
export class SimWorld {
  public readonly map: CompiledMap;
  public readonly rng: SeededRandom;
  public mode: GameModeConfig;
  public readonly matchLoop: boolean;
  public readonly aiHeroes: boolean;
  public readonly aiAllHeroes: boolean;
  public readonly enableAugments: boolean;
  public readonly structures: StructureSystem;
  public readonly minions: MinionWaveSystem;
  public readonly objectives: ObjectiveSystem;
  public readonly augments: AugmentSystem;
  public readonly navigation: NavigationSystem;
  public readonly projectileSystem: ProjectileSystem;
  public economy: EconomySystem;

  private tickCount = 0;
  private simTimeSec = 0;
  private activeTeam: TeamId = 'blue';
  private matchState: MatchState = 'playing';
  private blueKills = 0;
  private redKills = 0;
  private minionsEnabled = true;
  private readonly initialSeed: number;
  private readonly commandQueue: SimCommand[] = [];
  private readonly observerScratch: ViewshedObserver[] = [];
  private readonly units: SimUnit[] = [];
  private readonly unitsById = new Map<number, SimUnit>();
  private readonly delayedAoes: SimDelayedAoe[] = [];
  private readonly zones: SimZone[] = [];
  private readonly vortices: SimVortex[] = [];
  private readonly periodicPulses: SimPeriodicPulse[] = [];
  private readonly visionZones: SimVisionZone[] = [];
  private readonly pendingEvents: CombatEvent[] = [];
  private readonly tickBudget = { astarUsed: 0 };
  private nextAoeId = 1;
  private nextZoneId = 1;
  private nextVortexId = 1;
  private nextPulseId = 1;
  private nextVisionZoneId = 1;
  private nextMinionId = 1000;
  private nextSummonId = 5000;
  private visionVersion = 1;
  private lastVisionKey = '';
  private dayNightOverride: VisionDayNightMode = 'auto';
  private lastAppliedNightFactor = -1;
  private visionDirty = true;
  private visionForceNow = true;
  private selectedPlayerHeroId: string | null = null;
  private heroDraftOptions: string[] = [];
  private heroDraftRerolls = 1;
  private nextAiHeroId = 2;
  private runesCapturedCount = 0;

  private pendingGateId: string | null = null;
  private travelPhase: HeroTravelPhase = 'none';
  private travelGate: FastTravelGateDef | null = null;
  private travelDest: FastTravelDestDef | null = null;
  private travelTimer = 0;
  private travelStartX = 0;
  private travelStartY = 0;
  private travelStartZ = 0;
  private travelDestY = 0;

  public constructor(
    map: CompiledMap,
    initialTeam: TeamId = 'blue',
    seed = 0x77012026,
    options: SimWorldOptions = {},
  ) {
    this.map = map;
    this.activeTeam = initialTeam;
    this.initialSeed = seed;
    this.rng = new SeededRandom(seed);
    this.mode = options.mode ?? ARAM_3V3_MODE;
    this.matchLoop = options.matchLoop ?? false;
    this.aiHeroes = options.aiHeroes ?? false;
    this.aiAllHeroes = options.aiAllHeroes ?? false;
    this.enableAugments = options.enableAugments ?? false;
    this.selectedPlayerHeroId = options.playerHeroId ?? null;
    this.structures = new StructureSystem(map);
    this.minions = new MinionWaveSystem(map);
    this.objectives = new ObjectiveSystem(map.blueprint.objectiveAnchors);
    this.augments = new AugmentSystem();
    this.navigation = new NavigationSystem(map);
    this.projectileSystem = new ProjectileSystem();
    this.economy = new EconomySystem(this.mode);

    this.rollHeroDraftOptions();
    this.initEntities(initialTeam);
    this.updateVision();
  }

  private makeExecCtx(): AbilityExecContext {
    return {
      map: this.map,
      rng: this.rng,
      tickCount: this.tickCount,
      simTimeSec: this.simTimeSec,
      matchLoop: this.matchLoop,
      enableAugments: this.enableAugments,
      units: this.units,
      unitsById: this.unitsById,
      delayedAoes: this.delayedAoes,
      zones: this.zones,
      vortices: this.vortices,
      periodicPulses: this.periodicPulses,
      visionZones: this.visionZones,
      pendingEvents: this.pendingEvents,
      augments: this.augments,
      structures: this.structures,
      nextAoeId: () => this.nextAoeId++,
      nextZoneId: () => this.nextZoneId++,
      nextVortexId: () => this.nextVortexId++,
      nextPulseId: () => this.nextPulseId++,
      nextVisionZoneId: () => this.nextVisionZoneId++,
      spawnSummon: (opts) => this.spawnSummon(opts),
      spawnProjectile: (opts) => this.spawnProjectile(opts),
      applyModifierToUnit: (tid, def, srcId) => this.applyModifierToUnit(tid, def, srcId),
      handleUnitKilled: (k, v) => this.handleUnitKilled(k, v),
      clearUnitPath: (u) => this.navigation.clearPath(u),
      cancelUnitChannel: (u, interrupted = true) => this.cancelUnitChannel(u, interrupted),
      markVisionDirty: () => {
        this.visionDirty = true;
      },
      cancelPendingOrChannel: () => this.cancelPendingOrChannel(),
      isPlayerFlying: () => this.travelPhase === 'flying',
    };
  }

  private rollHeroDraftOptions(excludeIds: readonly string[] = []): void {
    const pool = HERO_ROSTER.map((h) => h.id).filter((id) => !excludeIds.includes(id));
    const src = pool.length >= 3 ? pool : HERO_ROSTER.map((h) => h.id);
    const chosen: string[] = [];
    const shuffled = [...src];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = this.rng.nextInt(0, i);
      const a = shuffled[i];
      const b = shuffled[j];
      if (a && b) {
        shuffled[i] = b;
        shuffled[j] = a;
      }
    }
    for (let i = 0; i < shuffled.length && chosen.length < 3; i++) {
      const id = shuffled[i];
      if (id) chosen.push(id);
    }
    this.heroDraftOptions = chosen;
  }

  private getHeroTags(u: SimUnit): readonly MechanicTag[] {
    if (u.heroId) {
      const hd = HEROES_BY_ID.get(u.heroId);
      if (hd) return hd.mechanicTags;
    }
    const tags = new Set<MechanicTag>();
    for (const ab of u.abilities.values()) {
      for (const t of ab.mechanicTags) tags.add(t);
    }
    return [...tags];
  }

  private initEntities(team: TeamId): void {
    this.units.length = 0;
    this.unitsById.clear();
    this.projectileSystem.reset();
    this.delayedAoes.length = 0;
    this.zones.length = 0;
    this.vortices.length = 0;
    this.periodicPulses.length = 0;
    this.visionZones.length = 0;
    this.pendingEvents.length = 0;
    this.nextAoeId = 1;
    this.nextZoneId = 1;
    this.nextVortexId = 1;
    this.nextPulseId = 1;
    this.nextVisionZoneId = 1;
    this.nextMinionId = 1000;
    this.nextSummonId = 5000;
    this.lastVisionKey = '';
    this.nextAiHeroId = 2;
    this.runesCapturedCount = 0;
    this.blueKills = 0;
    this.redKills = 0;
    this.cancelPendingOrChannel(false);

    const shuffleRoster = (): HeroDef[] => {
      const pool = [...HERO_ROSTER];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = this.rng.nextInt(0, i);
        const a = pool[i];
        const b = pool[j];
        if (a && b) {
          pool[i] = b;
          pool[j] = a;
        }
      }
      return pool;
    };
    const allyPool = this.aiAllHeroes ? shuffleRoster() : null;
    const enemyPool = this.aiAllHeroes ? shuffleRoster() : null;

    const playerHeroDef = this.selectedPlayerHeroId
      ? HEROES_BY_ID.get(this.selectedPlayerHeroId)
      : allyPool
        ? allyPool[0]
        : this.aiHeroes
          ? HERO_ROSTER[0]
          : undefined;
    const player = this.createPlayerUnit(team, playerHeroDef);
    this.units.push(player);
    this.unitsById.set(player.id, player);
    this.placeUnitAtTeamSpawn(player, team, 0);

    if (this.aiHeroes) {
      const enemyTeam: TeamId = team === 'blue' ? 'red' : 'blue';
      const usedAlly = new Set<string>(playerHeroDef ? [playerHeroDef.id] : []);
      for (let slot = 1; slot < this.mode.teamSize; slot++) {
        const allyPick = allyPool?.[slot];
        const hd =
          allyPick && !usedAlly.has(allyPick.id) ? allyPick : this.pickDistinctHero(usedAlly, slot);
        usedAlly.add(hd.id);
        const ally = this.createAiHeroUnit(this.nextAiHeroId++, team, hd);
        this.units.push(ally);
        this.unitsById.set(ally.id, ally);
        this.placeUnitAtTeamSpawn(ally, team, slot);
      }
      const usedEnemy = new Set<string>();
      for (let slot = 0; slot < this.mode.teamSize; slot++) {
        const enemyPick = enemyPool?.[slot];
        const hd =
          enemyPick && !usedEnemy.has(enemyPick.id)
            ? enemyPick
            : this.pickDistinctHero(usedEnemy, slot + 1);
        usedEnemy.add(hd.id);
        const enemy = this.createAiHeroUnit(this.nextAiHeroId++, enemyTeam, hd);
        this.units.push(enemy);
        this.unitsById.set(enemy.id, enemy);
        this.placeUnitAtTeamSpawn(enemy, enemyTeam, slot);
      }
    } else if (!this.matchLoop) {
      const enemyTeam: TeamId = team === 'blue' ? 'red' : 'blue';
      for (const anchor of DUMMY_ANCHORS) {
        const dummy = this.createDummyUnit(
          anchor.id,
          enemyTeam,
          anchor.x,
          anchor.z,
          anchor.autoShield,
        );
        this.units.push(dummy);
        this.unitsById.set(dummy.id, dummy);
      }
    }

    if (this.enableAugments) {
      for (const u of this.units) {
        if (!u.isHero) continue;
        this.augments.checkLevelMilestones(
          u.id,
          u.economy?.level ?? this.mode.startingLevel,
          this.getHeroTags(u),
          this.rng,
        );
      }
    }
  }

  private pickDistinctHero(used: Set<string>, fallbackOffset: number): HeroDef {
    for (let i = 0; i < HERO_ROSTER.length; i++) {
      const h = HERO_ROSTER[(i + fallbackOffset) % HERO_ROSTER.length];
      if (h && !used.has(h.id)) return h;
    }
    return HERO_ROSTER[fallbackOffset % HERO_ROSTER.length] as HeroDef;
  }

  public restartMatch(): void {
    this.tickCount = 0;
    this.simTimeSec = 0;
    this.matchState = 'playing';
    this.rng.setState(this.initialSeed);
    this.commandQueue.length = 0;
    this.structures.reset();
    this.minions.reset();
    this.objectives.reset();
    this.augments.reset();
    this.economy.reset();
    this.dayNightOverride = 'auto';
    this.lastAppliedNightFactor = -1;
    this.heroDraftRerolls = 1;
    this.rollHeroDraftOptions();
    this.initEntities(this.activeTeam);
    this.updateVision();
  }

  public get tick(): number {
    return this.tickCount;
  }

  public getUnit(id: number): SimUnit | undefined {
    return this.unitsById.get(id);
  }

  public getPlayer(): SimUnit {
    const p = this.unitsById.get(PLAYER_UNIT_ID);
    if (!p) throw new Error('Player unit missing');
    return p;
  }

  public enqueueCommand(cmd: SimCommand): void {
    this.commandQueue.push(cmd);
  }

  public applyModifierToUnit(targetId: number, def: ModifierDef, sourceId = 0): boolean {
    const target = this.unitsById.get(targetId);
    if (!target || !target.alive) return false;
    const res = target.modifiers.applyModifier(
      def,
      sourceId,
      target.stats.tenacity,
      this.simTimeSec,
    );
    if (res.applied) {
      const ccCategory: 'hard' | 'soft' | 'none' =
        def.polarity !== 'debuff'
          ? 'none'
          : def.statusFlags?.some((f) => HARD_CC_FLAGS.includes(f))
            ? 'hard'
            : def.statusFlags?.includes('slow')
              ? 'soft'
              : 'none';
      this.pendingEvents.push({
        kind: 'ccApplied',
        tick: this.tickCount,
        sourceId,
        targetId: target.id,
        modifierId: def.id,
        label: def.label,
        ccCategory,
        durationSec: res.durationSec,
        drMultiplier: res.drMultiplier,
        x: target.x,
        y: target.y,
        z: target.z,
      });
      if (
        def.polarity === 'debuff' &&
        sourceId > 0 &&
        sourceId !== target.id &&
        def.statusFlags?.some((f) => REAL_CC_FLAGS.includes(f))
      ) {
        const src = this.unitsById.get(sourceId);
        if (src?.isHero) {
          dispatchHeroAugmentHook(this.makeExecCtx(), 'onCcApplied', src, target);
        }
      }
    }
    return res.applied;
  }

  public spawnProjectile(opts: SpawnProjectileOptions): SimProjectile {
    return this.projectileSystem.spawn(opts, this.map.getHeightAt(opts.x, opts.z));
  }

  public getNavTelemetry(): NavTelemetry {
    return this.navigation.telemetry;
  }

  public resetNavTelemetry(): void {
    this.navigation.resetTelemetry();
  }

  public getProjectileStats(): ProjectilePoolStats {
    return this.projectileSystem.getStats();
  }

  public isStructureAlive(id: string): boolean {
    return this.structures.isAlive(id);
  }

  public isStructureVulnerable(id: string): boolean {
    return this.structures.isVulnerable(id);
  }

  public resolveGateDestination(gate: FastTravelGateDef): FastTravelDestDef | null {
    for (const dest of gate.destinations) {
      if (this.structures.isAlive(dest.requiredStructureId)) return dest;
    }
    return null;
  }

  public isHeroInShopZone(unit?: SimUnit): boolean {
    const hero = unit ?? this.getPlayer();
    const shop = this.map.blueprint.shopZones.find((sz) => sz.team === hero.team);
    return shop ? Math.hypot(hero.x - shop.x, hero.z - shop.z) <= shop.radius : false;
  }

  public getRunesCapturedCount(): number {
    return this.runesCapturedCount;
  }

  public getAllUnits(): readonly SimUnit[] {
    return this.units;
  }

  public step(): SimWorldSnapshot {
    this.pendingEvents.length = 0;
    this.tickBudget.astarUsed = 0;

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u) continue;
      u.prevX = u.x;
      u.prevY = u.y;
      u.prevZ = u.z;
      u.prevYaw = u.yaw;
    }

    // 1. Commands
    this.consumeCommands();

    if (this.matchState === 'playing') {
      const overloadActive = this.simTimeSec >= this.mode.overloadStartSec;
      const reverseOrder = (this.tickCount & 1) === 1;
      const execCtx = this.makeExecCtx();
      const stepRadii = computeVisionRadii(this.simTimeSec, this.matchLoop, this.dayNightOverride);
      const canSeeUnit = (observerTeam: TeamId, target: SimUnit): boolean =>
        hasTacticalElevationSight(
          observerTeam,
          target,
          this.units,
          this.structures,
          this.visionZones,
          this.vortices,
          this.map,
          stepRadii,
        );

      // 2. Timers, economy, augments, waves, objectives, and structures
      this.tickTimers(SIM_DT);
      if (this.matchLoop) {
        for (let i = 0; i < this.units.length; i++) {
          const u = this.units[i];
          if (!u || !u.isHero || !u.economy) continue;
          const leveled = u.economy.tick(SIM_DT, true);
          if (leveled) this.emitLevelUp(u);
          if (this.enableAugments) {
            this.augments.checkLevelMilestones(
              u.id,
              u.economy.level,
              this.getHeroTags(u),
              this.rng,
            );
          }
        }

        this.minions.tickCombat(
          SIM_DT,
          this.simTimeSec,
          this.units,
          this.unitsById,
          this.structures,
          {
            onAttackUnit: (att, tgt) => this.fireUnitAttack(att, tgt),
            onAttackStructure: (att, stId) => this.fireStructureAttack(att, stId),
            onSpawnMinion: (team, kind, x, z) => this.spawnMinion(team, kind, x, z),
            onSummonAttacked: (s) => this.trySplitSummon(s),
            canSeeUnit,
          },
          this.minionsEnabled,
          overloadActive,
          reverseOrder,
        );

        const towerShots = this.structures.tick(SIM_DT, this.units, this.unitsById, reverseOrder);
        for (let i = 0; i < towerShots.length; i++) {
          const shot = towerShots[i];
          if (!shot) continue;
          const target = this.unitsById.get(shot.targetUnitId);
          if (!target || !target.alive) continue;
          const st = this.structures.getState(shot.structureId);
          const stY = this.map.getHeightAt(shot.x, shot.z);
          const coreOffset = st
            ? shot.team === 'blue'
              ? 1.28 + st.def.height * 0.98
              : 1.07 + st.def.height * 0.94
            : 6.2;
          const startY = stY + coreOffset;
          this.spawnProjectile({
            sourceId: 0,
            team: shot.team,
            abilityId: shot.structureId,
            isAutoAttack: false,
            x: shot.x,
            z: shot.z,
            startY,
            dirX: target.x - shot.x,
            dirZ: target.z - shot.z,
            endX: target.x,
            endZ: target.z,
            arcHeight: 0.48,
            speed: shot.projectileSpeed,
            maxRange: 26,
            radius: 0.45,
            heightLayer: 'air',
            damage: shot.damage,
            damageType: 'physical',
            targetUnitId: target.id,
          });
          this.pendingEvents.push({
            kind: 'towerFire',
            tick: this.tickCount,
            structureId: shot.structureId,
            team: shot.team,
            targetUnitId: target.id,
            heatStacks: st?.heatStacks ?? 0,
            x: shot.x,
            y: startY,
            z: shot.z,
          });
        }

        this.objectives.tick(SIM_DT, this.rng, overloadActive);
        this.processPendingRunePickups();
      }

      // 2.5 Tactical AI decisions for AI heroes
      if (this.aiHeroes) {
        const runeSnap = this.objectives.getSnapshot();
        const runeSlotsSnap = this.objectives.getSlotsSnapshot();
        const aiCtx = {
          units: this.units,
          structures: this.structures,
          tidalRune: runeSnap,
          runes: runeSlotsSnap,
          delayedAoes: this.delayedAoes,
          augments: this.augments,
          rng: this.rng,
          tick: this.tickCount,
          simTimeSec: this.simTimeSec,
          isInShopZone: (u: SimUnit) => this.isHeroInShopZone(u),
          canSeeUnit,
          onMove: (u: SimUnit, x: number, z: number) => {
            u.attackTargetId = null;
            u.attackStructureId = null;
            u.pendingRuneAnchorId = null;
            u.hasAttackSlot = false;
            this.navigation.requestPath(u, x, z, this.tickBudget, {
              priority: 'normal',
              repathThreshold: 1.0,
            });
          },
          onPickupRune: (u: SimUnit, anchorId: string) => {
            this.orderHeroPickupRune(u, anchorId, 'normal');
          },
          onAttackUnit: (u: SimUnit, target: SimUnit) => {
            if (u.attackTargetId !== target.id) {
              u.attackTargetId = target.id;
              u.attackStructureId = null;
              u.pendingRuneAnchorId = null;
              u.hasAttackSlot = false;
            }
          },
          onAttackStructure: (u: SimUnit, structureId: string) => {
            if (u.attackStructureId !== structureId) {
              u.attackTargetId = null;
              u.attackStructureId = structureId;
              u.pendingRuneAnchorId = null;
              u.hasAttackSlot = false;
            }
          },
          onCastAbility: (
            u: SimUnit,
            slot: AbilitySlot,
            tx: number,
            tz: number,
            tid: number | null,
          ) => {
            tryCastUnitAbility(execCtx, u, slot, tx, tz, tid);
          },
          onUseActiveItem: (u: SimUnit, activeIndex: number, tx: number, tz: number) => {
            this.useActiveItemForUnit(u, activeIndex, tx, tz);
          },
          onUseGate: (u: SimUnit) => {
            const gate = this.map.blueprint.fastTravelGates.find((g) => g.team === u.team);
            if (!gate) return;
            const dest = this.resolveGateDestination(gate);
            if (!dest) return;
            if (Math.hypot(u.x - gate.x, u.z - gate.z) <= gate.interactRadius + 1.6) {
              const dist = Math.hypot(dest.x - u.x, dest.z - u.z);
              this.navigation.clearPath(u);
              u.dashState = {
                startX: u.x,
                startZ: u.z,
                targetX: dest.x,
                targetZ: dest.z,
                speed: Math.max(24, dist / Math.max(0.4, gate.flightSec)),
                elapsedSec: 0,
                durationSec: gate.flightSec,
              };
              this.visionDirty = true;
            } else {
              this.navigation.requestPath(u, gate.x, gate.z, this.tickBudget, {
                priority: 'normal',
                repathThreshold: 1.0,
              });
            }
          },
        };
        const aiHeroesList: { unit: SimUnit; slotIndex: number }[] = [];
        let blueSlot = 0;
        let redSlot = 0;
        for (let i = 0; i < this.units.length; i++) {
          const u = this.units[i];
          if (!u || !u.isHero) continue;
          const slotIndex = u.team === 'blue' ? blueSlot++ : redSlot++;
          if (u.isAi) aiHeroesList.push({ unit: u, slotIndex });
        }
        const aiReverseOrder = ((this.tickCount >> 2) & 1) === 1;
        const aStart = aiReverseOrder ? aiHeroesList.length - 1 : 0;
        const aEnd = aiReverseOrder ? -1 : aiHeroesList.length;
        const aStep = aiReverseOrder ? -1 : 1;
        for (let i = aStart; i !== aEnd; i += aStep) {
          const entry = aiHeroesList[i];
          if (entry) stepTacticalAi(entry.unit, aiCtx, entry.slotIndex);
        }
      }

      // 3. Hero combat actions (all heroes)
      this.tickCombatActions(SIM_DT, reverseOrder);

      // 4. Displacements (dash/knockback) + Unified Navigation & RVO crowd steering (heroes + minions)
      tickUnitDisplacements(execCtx, SIM_DT);
      this.navigation.stepSteering(
        this.units,
        SIM_DT,
        this.travelPhase === 'channeling' || this.travelPhase === 'flying',
        this.tickBudget,
        (u, out) => this.fillUnitPreferredVelocity(u, out),
        (hero, dt) => this.integrateTravel(hero, dt),
        (hero) => this.checkPlayerGateArrival(hero),
        () => {
          this.visionDirty = true;
        },
      );
      if (this.matchLoop) {
        this.processPendingRunePickups();
      }

      // 5. Pooled projectiles (unit homing, building ballistic, linear skillshots), delayed AOEs & zones
      this.projectileSystem.tick(
        execCtx,
        SIM_DT,
        (src, _srcId, structureId, damage, hitX, hitY, hitZ) => {
          this.applyStructureDamage(src, structureId, damage, true, hitX, hitY, hitZ);
        },
      );
      tickDelayedAoesStep(execCtx, SIM_DT);
      tickZonesStep(execCtx, SIM_DT);
      tickVorticesStep(execCtx, this.vortices, SIM_DT);
      tickPeriodicPulsesStep(execCtx, this.periodicPulses, SIM_DT);
      if (tickVisionZonesStep(this.visionZones, SIM_DT)) {
        this.visionDirty = true;
      }

      // 6. Cleanup dead minions / expired summons & recompute stats (incl. augment statMods)
      for (let i = this.units.length - 1; i >= 0; i--) {
        const u = this.units[i];
        if (!u) continue;
        if (u.isSummon && u.alive) {
          u.summonRemainingSec -= SIM_DT;
          if (u.summonRemainingSec <= 0) {
            u.alive = false;
            this.visionDirty = true;
          }
        }
        if ((u.isMinion || u.isSummon) && !u.alive) {
          this.unitsById.delete(u.id);
          this.units.splice(i, 1);
          continue;
        }
        u.modifiers.tick(SIM_DT, this.simTimeSec);
        const riverFactor = this.map.sampleAt(u.x, u.z).zone === 'river' ? 0.86 : 1.0;
        const base =
          u.isHero && this.matchLoop && u.economy
            ? u.economy.buildEffectiveBaseStats(u.archetype.baseStats)
            : u.archetype.baseStats;
        const augMods = u.isHero && this.enableAugments ? this.augments.collectStatMods(u.id) : [];
        const statList =
          augMods.length > 0
            ? [
                ...u.modifiers.modifiers,
                {
                  def: {
                    id: '__aug_stats__',
                    label: 'aug',
                    polarity: 'buff' as const,
                    dispelTier: 'undispellable' as const,
                    stackRule: 'refresh' as const,
                    maxStacks: 1,
                    durationSec: 1,
                    statMods: augMods,
                  },
                  sourceUnitId: u.id,
                  stacks: 1,
                  remainingSec: 1,
                  durationSec: 1,
                },
              ]
            : u.modifiers.modifiers;
        u.stats = computeEffectiveStats(base, statList, riverFactor);
        if (u.hp > u.stats.maxHp) u.hp = u.stats.maxHp;

        if (u.isHero && u.alive && this.matchLoop) {
          const sp = this.map.blueprint.spawnZones.find((z) => z.team === u.team);
          if (sp && Math.hypot(u.x - sp.x, u.z - sp.z) <= sp.radius && u.hp < u.stats.maxHp) {
            u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.maxHp * 0.18 * SIM_DT);
          }
        }
        // Per-tick Dota 2 rune buff mechanics (invisibility fade-in + regeneration heal/full-HP end).
        if (u.isHero && u.alive) {
          if (u.runeInvisFadeSec > 0) {
            u.runeInvisFadeSec -= SIM_DT;
            if (u.runeInvisFadeSec <= 0) {
              u.runeInvisFadeSec = 0;
              u.modifiers.removeModifier(RUNE_BUFF_ID_INVIS_FADE);
              const invisMod = RUNE_DEFS.invisibility.modifierDef;
              if (invisMod) this.applyModifierToUnit(u.id, invisMod, u.id);
              this.visionDirty = true;
            }
          }
          if (u.modifiers.hasModifier(RUNE_BUFF_ID_REGEN)) {
            if (u.hp >= u.stats.maxHp - 0.5) {
              u.modifiers.removeModifier(RUNE_BUFF_ID_REGEN);
              u.runeRegenHealAccum = 0;
              u.runeRegenEmitTimer = 0;
            } else {
              const rawGain = u.stats.maxHp * RUNE_REGEN_HP_PCT_PER_SEC * SIM_DT;
              const grievousMult = u.modifiers.hasFlag('grievous') ? 0.6 : 1.0;
              const actual = Math.min(u.stats.maxHp - u.hp, rawGain * grievousMult);
              u.hp += actual;
              u.runeRegenHealAccum += actual;
              u.runeRegenEmitTimer += SIM_DT;
              if (u.runeRegenEmitTimer >= 0.5 && u.runeRegenHealAccum >= 1) {
                const emitAmt = Math.round(u.runeRegenHealAccum);
                u.runeRegenHealAccum = 0;
                u.runeRegenEmitTimer = 0;
                this.pendingEvents.push({
                  kind: 'heal',
                  tick: this.tickCount,
                  targetId: u.id,
                  amount: emitAmt,
                  x: u.x,
                  y: u.y,
                  z: u.z,
                });
              }
            }
          }
        }
      }
    }

    // 7. Vision update (immediate for teleports/structures/mode/vortex; 15Hz for routine motion)
    const curNightFactor = computeVisionRadii(
      this.simTimeSec,
      this.matchLoop,
      this.dayNightOverride,
    ).nightFactor;
    if (Math.abs(curNightFactor - this.lastAppliedNightFactor) >= 0.01) {
      this.visionDirty = true;
    }
    if (
      this.visionForceNow ||
      (this.visionDirty && !this.aiAllHeroes && this.tickCount % 2 === 0)
    ) {
      this.updateVision();
      this.visionForceNow = false;
    }

    this.tickCount++;
    this.simTimeSec = this.tickCount * SIM_DT;
    return this.getSnapshot();
  }

  private emitLevelUp(hero: SimUnit): void {
    const eco = hero.economy ?? this.economy;
    hero.hp = Math.min(hero.hp + 92, eco.buildEffectiveBaseStats(hero.archetype.baseStats).maxHp);
    this.pendingEvents.push({
      kind: 'levelUp',
      tick: this.tickCount,
      unitId: hero.id,
      level: eco.level,
      x: hero.x,
      y: hero.y,
      z: hero.z,
    });
  }

  private createAbilityMaps(abilities: readonly AbilityDef[]): {
    map: Map<AbilitySlot, AbilityDef>;
    cds: Map<AbilitySlot, number>;
  } {
    const map = new Map<AbilitySlot, AbilityDef>();
    const cds = new Map<AbilitySlot, number>();
    for (const ab of abilities) {
      map.set(ab.slot, ab);
      cds.set(ab.slot, 0);
    }
    return { map, cds };
  }

  public spawnMinion(team: TeamId, kind: MinionKind, x: number, z: number): SimUnit {
    const arch = MINION_ARCHETYPES[kind];
    const id = this.nextMinionId++;
    const y = this.map.getHeightAt(x, z);
    const u: SimUnit = {
      id,
      archetype: arch,
      team,
      isPlayer: false,
      isHero: false,
      isAi: false,
      heroId: null,
      isDummy: false,
      isMinion: true,
      isSummon: false,
      ownerUnitId: null,
      summonRemainingSec: 0,
      summonDurationSec: 0,
      summonAttackCount: 0,
      summonSplitAfter: 0,
      summonSplitGen: 0,
      summonMaxSplitGen: 0,
      summonMaxPerCaster: 0,
      anchorX: x,
      anchorZ: z,
      autoShieldAmount: 0,
      autoShieldTimer: 0,
      alive: true,
      x,
      y,
      z,
      prevX: x,
      prevY: y,
      prevZ: z,
      yaw: team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5,
      prevYaw: team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5,
      vx: 0,
      vz: 0,
      radius: arch.radius,
      hp: arch.baseStats.maxHp,
      stats: { ...arch.baseStats },
      modifiers: new ModifierContainer(),
      abilities: new Map(),
      abilityCooldowns: new Map(),
      economy: null,
      waypoints: [],
      waypointIndex: 0,
      targetX: null,
      targetZ: null,
      pathGoalX: x,
      pathGoalZ: z,
      pathNavVersion: -1,
      pendingRepath: false,
      stuckTimer: 0,
      lastProgressX: x,
      lastProgressZ: z,
      attackSlotX: x,
      attackSlotZ: z,
      hasAttackSlot: false,
      attackTargetId: null,
      attackStructureId: null,
      attackMoveTarget: null,
      manualOrderKind: 'none',
      behaviorState: 'moving',
      attackPhase: 'idle',
      attackTimer: 0,
      attackCooldown: 0,
      attackFired: false,
      castState: null,
      channelState: null,
      dashState: null,
      knockbackState: null,
      travelPhase: 'none',
      respawnTimer: 0,
      pendingRuneAnchorId: null,
      runeInvisFadeSec: 0,
      runeRegenHealAccum: 0,
      runeRegenEmitTimer: 0,
    };
    this.units.push(u);
    this.unitsById.set(id, u);
    return u;
  }

  private fireStructureAttack(attacker: SimUnit, structureId: string): void {
    const st = this.structures.getState(structureId);
    if (!st || !st.alive || !st.vulnerable || st.def.team === attacker.team) return;
    breakRuneInvisibility(attacker, () => {
      this.visionDirty = true;
    });
    applyAttackAggroReveal(attacker, st.def.x, st.def.z, (tid, def, sid) =>
      this.applyModifierToUnit(tid, def, sid),
    );
    const rx = st.def.x - attacker.x;
    const rz = st.def.z - attacker.z;
    const len = Math.hypot(rx, rz) || 1;
    const dx = rx / len;
    const dz = rz / len;
    const stY = this.map.getHeightAt(st.def.x, st.def.z);
    const impactX = st.def.x - dx * st.def.radius * 0.85;
    const impactY = stY + Math.min(st.def.height * 0.52, 2.8);
    const impactZ = st.def.z - dz * st.def.radius * 0.85;

    // Ranged heroes, ranged minions & siege cannons launch ballistic projectiles onto building surface!
    if (attacker.stats.attackRange > 3.5 && attacker.archetype.projectileSpeed > 0) {
      const isSiege = attacker.archetype.id === 'minion_siege';
      const launchX = attacker.x + dx * attacker.radius * 0.75;
      const launchZ = attacker.z + dz * attacker.radius * 0.75;
      const launchY = attacker.y + (isSiege ? 0.95 : attacker.isHero ? 1.25 : 0.95);
      const flightDist = Math.hypot(impactX - launchX, impactZ - launchZ);
      const arcHeight = isSiege
        ? Math.max(0.7, Math.min(2.0, flightDist * 0.14))
        : Math.max(0.22, Math.min(0.88, flightDist * 0.06));
      this.spawnProjectile({
        sourceId: attacker.id,
        team: attacker.team,
        abilityId: isSiege ? 'siege_structure_attack' : 'structure_attack',
        isAutoAttack: true,
        projectileKind: isSiege ? 'siege-shell' : 'structure-bolt',
        x: launchX,
        z: launchZ,
        startY: launchY,
        dirX: dx,
        dirZ: dz,
        speed: attacker.archetype.projectileSpeed,
        maxRange: flightDist + 4,
        radius: isSiege ? 0.42 : 0.3,
        heightLayer: 'air',
        damage: attacker.stats.attackDamage,
        damageType: 'physical',
        targetStructureId: st.def.id,
        endX: impactX,
        endY: impactY,
        endZ: impactZ,
        arcHeight,
      });
      return;
    }

    // Melee strike: crescent slash + immediate structure impact event.
    const isSuper = attacker.archetype.id === 'minion_super';
    this.pendingEvents.push({
      kind: 'meleeSlash',
      tick: this.tickCount,
      sourceId: attacker.id,
      x: attacker.x,
      y: attacker.y + (attacker.isHero ? 1.08 : isSuper ? 0.96 : 0.78),
      z: attacker.z,
      yaw: Math.atan2(dx, dz),
      radius: attacker.isHero
        ? Math.max(2.35, attacker.stats.attackRange + 0.65)
        : isSuper
          ? 2.15
          : 1.55,
      team: attacker.team,
      style: this.getMeleeSlashStyle(attacker),
      targetX: impactX,
      targetY: impactY,
      targetZ: impactZ,
    });
    this.applyStructureDamage(
      attacker,
      structureId,
      attacker.stats.attackDamage,
      false,
      impactX,
      impactY,
      impactZ,
    );
  }

  private applyStructureDamage(
    attacker: SimUnit | null,
    structureId: string,
    rawDamage: number,
    isRanged: boolean,
    hitX?: number,
    hitY?: number,
    hitZ?: number,
  ): void {
    const st = this.structures.getState(structureId);
    if (!st || !this.structures.isVulnerable(structureId)) return;
    const overloadAmp = this.simTimeSec >= this.mode.overloadStartSec ? OVERLOAD_STRUCT_AMP : 1.0;
    const res = this.structures.applyDamage(structureId, rawDamage, this.units, overloadAmp);
    const stY = this.map.getHeightAt(st.def.x, st.def.z);
    if (res.applied > 0) {
      this.pendingEvents.push({
        kind: 'structureHit',
        tick: this.tickCount,
        sourceId: attacker?.id ?? 0,
        structureId: st.def.id,
        damage: Math.round(res.applied),
        backdoorActive: res.backdoorActive,
        isRanged,
        x: hitX ?? st.def.x,
        y: hitY ?? stY + Math.min(st.def.height * 0.52, 2.8),
        z: hitZ ?? st.def.z,
      });
    }
    if (res.destroyed) {
      this.pendingEvents.push({
        kind: 'structureDestroyed',
        tick: this.tickCount,
        structureId: st.def.id,
        team: st.def.team,
        isNexus: res.isNexus,
        x: st.def.x,
        y: stY,
        z: st.def.z,
      });
      const creditTeam = attacker ? attacker.team : st.def.team === 'red' ? 'blue' : 'red';
      for (const u of this.units) {
        if (u.isHero && u.team === creditTeam && u.economy) {
          u.economy.gold += res.goldBounty;
          u.economy.openAirdropWindow();
        }
      }
      if (res.isNexus) {
        this.matchState = st.def.team === 'red' ? 'blue-victory' : 'red-victory';
      }
      this.visionDirty = true;
      this.visionForceNow = true;
    }
  }

  private getMeleeSlashStyle(
    source: SimUnit,
  ): 'vanguard' | 'bruiser' | 'assassin' | 'minion' | 'super' {
    if (source.isHero) {
      if (source.archetype.role === 'bruiser') return 'bruiser';
      if (source.archetype.role === 'assassin') return 'assassin';
      return 'vanguard';
    }
    if (source.archetype.id === 'minion_super') return 'super';
    return 'minion';
  }

  private makeBaseUnit(
    id: number,
    archetype: UnitArchetypeDef,
    team: TeamId,
    flags: {
      isPlayer: boolean;
      isHero: boolean;
      isAi: boolean;
      isDummy: boolean;
      heroId: string | null;
    },
    x: number,
    z: number,
    abilities: Map<AbilitySlot, AbilityDef>,
    abilityCooldowns: Map<AbilitySlot, number>,
    economy: EconomySystem | null,
    autoShieldAmount = 0,
  ): SimUnit {
    const y = this.map.getHeightAt(x, z);
    const modifiers = new ModifierContainer();
    if (autoShieldAmount > 0) modifiers.applyShield(`dummy_shield_${id}`, autoShieldAmount, 8.0);
    const base =
      economy && this.matchLoop
        ? economy.buildEffectiveBaseStats(archetype.baseStats)
        : archetype.baseStats;
    const yaw = team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5;
    return {
      id,
      archetype,
      team,
      ...flags,
      isMinion: false,
      isSummon: false,
      ownerUnitId: null,
      summonRemainingSec: 0,
      summonDurationSec: 0,
      summonAttackCount: 0,
      summonSplitAfter: 0,
      summonSplitGen: 0,
      summonMaxSplitGen: 0,
      summonMaxPerCaster: 0,
      anchorX: x,
      anchorZ: z,
      autoShieldAmount,
      autoShieldTimer: 0,
      alive: true,
      x,
      y,
      z,
      prevX: x,
      prevY: y,
      prevZ: z,
      yaw,
      prevYaw: yaw,
      vx: 0,
      vz: 0,
      radius: archetype.radius,
      hp: base.maxHp,
      stats: { ...base },
      modifiers,
      abilities,
      abilityCooldowns,
      economy,
      waypoints: [],
      waypointIndex: 0,
      targetX: null,
      targetZ: null,
      pathGoalX: x,
      pathGoalZ: z,
      pathNavVersion: -1,
      pendingRepath: false,
      stuckTimer: 0,
      lastProgressX: x,
      lastProgressZ: z,
      attackSlotX: x,
      attackSlotZ: z,
      hasAttackSlot: false,
      attackTargetId: null,
      attackStructureId: null,
      attackMoveTarget: null,
      manualOrderKind: 'none',
      behaviorState: 'idle',
      attackPhase: 'idle',
      attackTimer: 0,
      attackCooldown: 0,
      attackFired: false,
      castState: null,
      channelState: null,
      dashState: null,
      knockbackState: null,
      travelPhase: 'none',
      respawnTimer: 0,
      pendingRuneAnchorId: null,
      runeInvisFadeSec: 0,
      runeRegenHealAccum: 0,
      runeRegenEmitTimer: 0,
    };
  }

  private cancelUnitChannel(u: SimUnit, interrupted = true): void {
    const ch = u.channelState;
    if (!ch) return;
    u.channelState = null;
    if (ch.vortexId !== null) {
      const idx = this.vortices.findIndex((v) => v.id === ch.vortexId);
      if (idx >= 0) {
        const v = this.vortices[idx];
        this.vortices.splice(idx, 1);
        if (v) {
          this.pendingEvents.push({
            kind: 'vortexCollapse',
            tick: this.tickCount,
            vortexId: v.id,
            sourceId: v.sourceId,
            interrupted,
            x: v.x,
            y: v.y,
            z: v.z,
          });
        }
        this.visionDirty = true;
      }
    }
  }

  public spawnSummon(opts: {
    owner: SimUnit;
    archetypeId: 'summon_eidolon';
    x: number;
    z: number;
    durationSec: number;
    maxHpBonus: number;
    attackDamageBonus: number;
    splitAfterAttacks: number;
    splitGen: number;
    maxSplitGen: number;
    maxPerCaster: number;
    isSplit: boolean;
    originX?: number | undefined;
    originZ?: number | undefined;
  }): SimUnit | null {
    const arch = SUMMON_ARCHETYPES.eidolon;
    const id = this.nextSummonId++;
    const y = this.map.getHeightAt(opts.x, opts.z);
    const stats = {
      ...arch.baseStats,
      maxHp: Math.max(80, arch.baseStats.maxHp + opts.maxHpBonus),
      attackDamage: Math.max(10, arch.baseStats.attackDamage + opts.attackDamageBonus),
    };
    const u: SimUnit = {
      id,
      archetype: arch,
      team: opts.owner.team,
      isPlayer: false,
      isHero: false,
      isAi: false,
      heroId: null,
      isDummy: false,
      isMinion: false,
      isSummon: true,
      ownerUnitId: opts.owner.id,
      summonRemainingSec: opts.durationSec,
      summonDurationSec: opts.durationSec,
      summonAttackCount: 0,
      summonSplitAfter: opts.splitAfterAttacks,
      summonSplitGen: opts.splitGen,
      summonMaxSplitGen: opts.maxSplitGen,
      summonMaxPerCaster: opts.maxPerCaster,
      anchorX: opts.x,
      anchorZ: opts.z,
      autoShieldAmount: 0,
      autoShieldTimer: 0,
      alive: true,
      x: opts.x,
      y,
      z: opts.z,
      prevX: opts.x,
      prevY: y,
      prevZ: opts.z,
      yaw: opts.owner.yaw,
      prevYaw: opts.owner.yaw,
      vx: 0,
      vz: 0,
      radius: arch.radius,
      hp: stats.maxHp,
      stats,
      modifiers: new ModifierContainer(),
      abilities: new Map(),
      abilityCooldowns: new Map(),
      economy: null,
      waypoints: [],
      waypointIndex: 0,
      targetX: null,
      targetZ: null,
      pathGoalX: opts.x,
      pathGoalZ: opts.z,
      pathNavVersion: -1,
      pendingRepath: false,
      stuckTimer: 0,
      lastProgressX: opts.x,
      lastProgressZ: opts.z,
      attackSlotX: opts.x,
      attackSlotZ: opts.z,
      hasAttackSlot: false,
      attackTargetId: null,
      attackStructureId: null,
      attackMoveTarget: null,
      manualOrderKind: 'none',
      behaviorState: 'idle',
      attackPhase: 'idle',
      attackTimer: 0,
      attackCooldown: 0,
      attackFired: false,
      castState: null,
      channelState: null,
      dashState: null,
      knockbackState: null,
      travelPhase: 'none',
      respawnTimer: 0,
      pendingRuneAnchorId: null,
      runeInvisFadeSec: 0,
      runeRegenHealAccum: 0,
      runeRegenEmitTimer: 0,
    };
    this.units.push(u);
    this.unitsById.set(id, u);
    this.pendingEvents.push({
      kind: 'summonSpawn',
      tick: this.tickCount,
      sourceId: opts.owner.id,
      unitId: id,
      isSplit: opts.isSplit,
      x: opts.x,
      y,
      z: opts.z,
      originX: opts.originX ?? opts.owner.x,
      originZ: opts.originZ ?? opts.owner.z,
    });
    return u;
  }

  private trySplitSummon(summon: SimUnit): void {
    if (!summon.isSummon || !summon.alive || summon.ownerUnitId === null) return;
    if (summon.summonSplitAfter <= 0 || summon.summonSplitGen >= summon.summonMaxSplitGen) return;
    summon.summonAttackCount++;
    if (summon.summonAttackCount < summon.summonSplitAfter) return;
    summon.summonAttackCount = 0;

    const owner = this.unitsById.get(summon.ownerUnitId);
    if (!owner) return;
    const activeCount = this.units.filter(
      (u) => u.alive && u.isSummon && u.ownerUnitId === owner.id,
    ).length;
    if (activeCount >= summon.summonMaxPerCaster) return;

    summon.hp = summon.stats.maxHp;
    summon.summonRemainingSec = summon.summonDurationSec;
    summon.summonSplitGen++;
    const sx = summon.x + (this.rng.nextFloat() - 0.5) * 2.0;
    const sz = summon.z + (this.rng.nextFloat() - 0.5) * 2.0;
    const safeX = this.map.isWalkable(sx, sz) ? sx : summon.x;
    const safeZ = this.map.isWalkable(sx, sz) ? sz : summon.z;
    const archBase = SUMMON_ARCHETYPES.eidolon.baseStats;
    const child = this.spawnSummon({
      owner,
      archetypeId: 'summon_eidolon',
      x: safeX,
      z: safeZ,
      durationSec: summon.summonDurationSec,
      maxHpBonus: summon.stats.maxHp - archBase.maxHp,
      attackDamageBonus: summon.stats.attackDamage - archBase.attackDamage,
      splitAfterAttacks: summon.summonSplitAfter,
      splitGen: summon.summonSplitGen,
      maxSplitGen: summon.summonMaxSplitGen,
      maxPerCaster: summon.summonMaxPerCaster,
      isSplit: true,
      originX: summon.x,
      originZ: summon.z,
    });
    if (child && summon.manualOrderKind !== 'none') {
      child.manualOrderKind = summon.manualOrderKind;
      child.attackTargetId = summon.attackTargetId;
      child.attackStructureId = summon.attackStructureId;
      child.attackMoveTarget = summon.attackMoveTarget ? { ...summon.attackMoveTarget } : null;
      if (summon.targetX !== null && summon.targetZ !== null) {
        this.navigation.requestPath(child, summon.targetX, summon.targetZ, this.tickBudget, {
          priority: 'player',
          repathThreshold: 0.6,
        });
      }
    }
    this.visionDirty = true;
  }

  private createPlayerUnit(team: TeamId, heroDef?: HeroDef): SimUnit {
    const arch: UnitArchetypeDef = heroDef ?? TEST_VANGUARD_ARCHETYPE;
    const { map, cds } = this.createAbilityMaps(
      heroDef ? heroDef.abilities : TEST_SANDBOX_ABILITIES,
    );
    return this.makeBaseUnit(
      PLAYER_UNIT_ID,
      arch,
      team,
      {
        isPlayer: true,
        isHero: true,
        isAi: this.aiAllHeroes,
        isDummy: false,
        heroId: heroDef?.id ?? null,
      },
      -137,
      0,
      map,
      cds,
      this.economy,
    );
  }

  private createAiHeroUnit(id: number, team: TeamId, heroDef: HeroDef): SimUnit {
    const { map, cds } = this.createAbilityMaps(heroDef.abilities);
    const eco = new EconomySystem(this.mode);
    return this.makeBaseUnit(
      id,
      heroDef,
      team,
      { isPlayer: false, isHero: true, isAi: true, isDummy: false, heroId: heroDef.id },
      team === 'blue' ? -137 : 137,
      0,
      map,
      cds,
      eco,
    );
  }

  private createDummyUnit(
    id: number,
    team: TeamId,
    x: number,
    z: number,
    autoShieldAmount: number,
  ): SimUnit {
    return this.makeBaseUnit(
      id,
      TEST_DUMMY_ARCHETYPE,
      team,
      { isPlayer: false, isHero: false, isAi: false, isDummy: true, heroId: null },
      x,
      z,
      new Map(),
      new Map(),
      null,
      autoShieldAmount,
    );
  }

  private placeUnitAtTeamSpawn(u: SimUnit, team: TeamId, slotOffset = 0): void {
    const sp = this.map.blueprint.spawnZones.find((z) => z.team === team);
    const offsets: readonly (readonly [number, number])[] = [
      [0, 0],
      [1.6, -2.1],
      [1.6, 2.1],
      [-1.4, -3.1],
      [-1.4, 3.1],
    ];
    const off = offsets[slotOffset % offsets.length] ?? [0, 0];
    const fwd = team === 'blue' ? 1 : -1;
    u.x = (sp ? sp.x : team === 'blue' ? -137.0 : 137.0) + fwd * off[0];
    u.z = off[1];
    u.y = this.map.getHeightAt(u.x, u.z);
    u.prevX = u.x;
    u.prevY = u.y;
    u.prevZ = u.z;
    u.yaw = team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5;
    u.prevYaw = u.yaw;
    u.vx = 0;
    u.vz = 0;
    u.hasAttackSlot = false;
    u.behaviorState = 'idle';
    this.navigation.clearPath(u);
    this.visionDirty = true;
  }

  public flushPreMatchCommands(): SimWorldSnapshot {
    if (this.commandQueue.length > 0) {
      this.consumeCommands();
      this.updateVision();
    }
    return this.getSnapshot();
  }

  private resetAllDummies(): void {
    for (const u of this.units) {
      if (!u.isDummy) continue;
      u.alive = true;
      u.hp = u.archetype.baseStats.maxHp;
      u.x = u.anchorX;
      u.z = u.anchorZ;
      u.y = this.map.getHeightAt(u.x, u.z);
      u.prevX = u.x;
      u.prevY = u.y;
      u.prevZ = u.z;
      u.knockbackState = null;
      u.respawnTimer = 0;
      u.modifiers.clearAll();
      if (u.autoShieldAmount > 0) {
        u.modifiers.applyShield(`dummy_shield_${u.id}`, u.autoShieldAmount, 8.0);
        u.autoShieldTimer = 0;
      }
      u.stats = { ...u.archetype.baseStats };
      this.pendingEvents.push({
        kind: 'respawn',
        tick: this.tickCount,
        unitId: u.id,
        x: u.x,
        y: u.y,
        z: u.z,
      });
    }
  }

  private cancelPendingOrChannel(syncHero = true): void {
    this.pendingGateId = null;
    if (this.travelPhase === 'channeling') {
      this.travelPhase = 'none';
      this.travelGate = null;
      this.travelDest = null;
      this.travelTimer = 0;
      if (syncHero && this.unitsById.has(PLAYER_UNIT_ID)) {
        this.getPlayer().travelPhase = 'none';
      }
    }
  }

  private orderHeroPickupRune(
    hero: SimUnit,
    anchorId: string,
    priority: 'player' | 'normal',
  ): void {
    if (!hero.alive || !hero.isHero) return;
    const slot = this.objectives.getActiveSlot(anchorId);
    if (!slot) {
      hero.pendingRuneAnchorId = null;
      return;
    }
    if (hero.isPlayer) {
      if (this.travelPhase === 'flying') return;
      this.cancelPendingOrChannel();
    }
    if (hero.channelState) this.cancelUnitChannel(hero, true);
    hero.attackTargetId = null;
    hero.attackStructureId = null;
    hero.attackMoveTarget = null;
    hero.hasAttackSlot = false;
    hero.castState = null;
    if (hero.attackPhase === 'windup') {
      hero.attackPhase = 'idle';
      hero.attackTimer = 0;
      hero.attackCooldown = 0;
      hero.attackFired = false;
    } else if (hero.attackPhase === 'backswing') {
      hero.attackPhase = 'idle';
      hero.attackTimer = 0;
    }
    if (Math.hypot(hero.x - slot.x, hero.z - slot.z) <= RUNE_PICKUP_RANGE) {
      this.executeRunePickup(hero, anchorId);
      hero.pendingRuneAnchorId = null;
      this.navigation.clearPath(hero);
      return;
    }
    hero.pendingRuneAnchorId = anchorId;
    this.navigation.requestPath(hero, slot.x, slot.z, this.tickBudget, {
      priority,
      repathThreshold: 0.25,
    });
  }

  private processPendingRunePickups(): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u || !u.isHero || !u.alive || !u.pendingRuneAnchorId) continue;
      const slot = this.objectives.getActiveSlot(u.pendingRuneAnchorId);
      if (!slot) {
        u.pendingRuneAnchorId = null;
        continue;
      }
      if (Math.hypot(u.x - slot.x, u.z - slot.z) <= RUNE_PICKUP_RANGE) {
        const picked = this.executeRunePickup(u, slot.anchorId);
        u.pendingRuneAnchorId = null;
        if (picked) this.navigation.clearPath(u);
      }
    }
  }

  private executeRunePickup(hero: SimUnit, anchorId: string): boolean {
    const res = this.objectives.tryPickup(anchorId, hero);
    if (!res) return false;
    this.runesCapturedCount++;
    const hy = this.map.getHeightAt(res.x, res.z);
    this.pendingEvents.push({
      kind: 'runeCaptured',
      tick: this.tickCount,
      team: res.team,
      anchorId: res.anchorId,
      pickerUnitId: res.unitId,
      runeKind: res.runeKind,
      runeLabel: res.runeLabel,
      colorHex: res.colorHex,
      x: res.x,
      y: hy,
      z: res.z,
    });

    const runeMod = RUNE_DEFS[res.runeKind].modifierDef;
    if (res.runeKind === 'bounty') {
      const teamGold = computeBountyTeamGold(this.simTimeSec);
      for (let i = 0; i < this.units.length; i++) {
        const u = this.units[i];
        if (!u || !u.isHero || u.team !== res.team || !u.economy) continue;
        u.economy.gold += teamGold;
        u.economy.openAirdropWindow();
      }
      if (hero.economy) {
        hero.economy.gold += RUNE_BOUNTY_PICKER_BONUS_GOLD;
        if (hero.economy.addXp(RUNE_BOUNTY_PICKER_XP)) this.emitLevelUp(hero);
      }
    } else if (res.runeKind === 'double_damage') {
      if (runeMod) this.applyModifierToUnit(hero.id, runeMod, hero.id);
    } else if (res.runeKind === 'haste') {
      if (runeMod) this.applyModifierToUnit(hero.id, runeMod, hero.id);
    } else if (res.runeKind === 'regeneration') {
      hero.runeRegenHealAccum = 0;
      hero.runeRegenEmitTimer = 0;
      if (runeMod) this.applyModifierToUnit(hero.id, runeMod, hero.id);
    } else if (res.runeKind === 'invisibility') {
      hero.modifiers.removeModifier(RUNE_BUFF_ID_INVIS);
      hero.runeInvisFadeSec = RUNE_INVIS_FADE_SEC;
      this.applyModifierToUnit(hero.id, RUNE_INVIS_FADE_BUFF, hero.id);
    } else if (res.runeKind === 'arcane') {
      if (runeMod) this.applyModifierToUnit(hero.id, runeMod, hero.id);
      for (const [slot, cd] of hero.abilityCooldowns) {
        if (cd > 0) hero.abilityCooldowns.set(slot, cd * (1 - RUNE_ARCANE_CD_REFUND_RATIO));
      }
    } else if (res.runeKind === 'shield') {
      if (runeMod) this.applyModifierToUnit(hero.id, runeMod, hero.id);
      const amount = Math.round(hero.stats.maxHp * RUNE_SHIELD_MAX_HP_RATIO);
      hero.modifiers.applyShield(RUNE_SHIELD_ID, amount, RUNE_DEFS.shield.durationSec);
      this.pendingEvents.push({
        kind: 'shield',
        tick: this.tickCount,
        targetId: hero.id,
        shieldId: RUNE_SHIELD_ID,
        amount,
        x: hero.x,
        y: hero.y,
        z: hero.z,
      });
    }
    this.visionDirty = true;
    return true;
  }

  private useActiveItemForUnit(u: SimUnit, activeIdx: number, tx: number, tz: number): void {
    const eco = u.economy;
    if (!eco || !u.alive || u.modifiers.hasFlag('stasis')) return;
    const activeSlots = eco.getActiveSlotIndices();
    const slotIdx = activeSlots[activeIdx];
    const entry = slotIdx !== undefined ? eco.slots[slotIdx] : undefined;
    if (!entry?.item.active || entry.cooldownRemaining > 0) return;
    breakRuneInvisibility(u, () => {
      this.visionDirty = true;
    });
    executeAbilityPrimitives(this.makeExecCtx(), u, entry.item.active, tx, tz);
    entry.cooldownRemaining =
      entry.item.active.cooldownSec * computeCooldownScale(u.stats.cooldownHaste);
  }

  private resolveControllableTargets(cmd: SimCommand, hero: SimUnit): SimUnit[] {
    const rawIds = cmd.payload.unitIds;
    if (Array.isArray(rawIds)) {
      const seen = new Set<number>();
      const out: SimUnit[] = [];
      for (let i = 0; i < rawIds.length; i++) {
        const id = rawIds[i];
        if (typeof id !== 'number' || seen.has(id)) continue;
        seen.add(id);
        const u = this.unitsById.get(id);
        if (!u || !u.alive) continue;
        if (u.isPlayer || (u.isSummon && u.ownerUnitId === PLAYER_UNIT_ID)) {
          out.push(u);
        }
      }
      return out;
    }
    return hero.alive ? [hero] : [];
  }

  private computeFormationPoints(
    targets: readonly SimUnit[],
    goalX: number,
    goalZ: number,
  ): { x: number; z: number }[] {
    if (targets.length <= 1) {
      return [{ x: goalX, z: goalZ }];
    }
    const g = this.map.navGrid;
    const out: { x: number; z: number }[] = [];
    const spacing = 1.45;
    let avgX = 0;
    let avgZ = 0;
    for (let i = 0; i < targets.length; i++) {
      avgX += targets[i]?.x ?? goalX;
      avgZ += targets[i]?.z ?? goalZ;
    }
    avgX /= targets.length;
    avgZ /= targets.length;
    const fx = goalX - avgX;
    const fz = goalZ - avgZ;
    const fl = Math.hypot(fx, fz);
    const dirX = fl > 1e-4 ? fx / fl : 1;
    const dirZ = fl > 1e-4 ? fz / fl : 0;
    const rightX = -dirZ;
    const rightZ = dirX;

    for (let i = 0; i < targets.length; i++) {
      let wx = goalX;
      let wz = goalZ;
      if (i > 0) {
        const ringIdx = i - 1;
        const ring = ringIdx < 6 ? 1 : 2;
        const countOnRing = ring === 1 ? Math.min(6, targets.length - 1) : targets.length - 7;
        const localIdx = ring === 1 ? ringIdx : ringIdx - 6;
        const ang = (localIdx / Math.max(1, countOnRing)) * Math.PI * 2 + Math.PI * 0.5;
        const rad = spacing * ring;
        const lx = Math.cos(ang) * rad;
        const lz = Math.sin(ang) * rad;
        wx = goalX + rightX * lx + dirX * lz;
        wz = goalZ + rightZ * lx + dirZ * lz;
      }
      if (!g.isWorldWalkable(wx, wz)) {
        const cell = g.findNearestWalkableCell(g.worldToCellX(wx), g.worldToCellZ(wz), 8);
        if (cell >= 0) {
          const pt = { x: wx, z: wz };
          g.cellToWorld(cell % g.width, Math.floor(cell / g.width), pt);
          wx = pt.x;
          wz = pt.z;
        } else {
          wx = goalX;
          wz = goalZ;
        }
      }
      out.push({ x: wx, z: wz });
    }
    return out;
  }

  private consumeCommands(): void {
    if (this.commandQueue.length === 0) return;
    this.commandQueue.sort((a, b) => a.tick - b.tick || a.actorId - b.actorId);
    const cmds = this.commandQueue.splice(0, this.commandQueue.length);
    const hero = this.getPlayer();

    for (const cmd of cmds) {
      if (cmd.kind === 'restartMatch') {
        this.restartMatch();
        return;
      }
      if (cmd.kind === 'buyItem') {
        const itemId = typeof cmd.payload.itemId === 'string' ? cmd.payload.itemId : '';
        this.economy.buyItem(itemId, this.economy.canShopNow(this.isHeroInShopZone(), hero.alive));
        continue;
      }
      if (cmd.kind === 'sellItem') {
        const slotIndex = typeof cmd.payload.slotIndex === 'number' ? cmd.payload.slotIndex : -1;
        this.economy.sellItem(
          slotIndex,
          this.economy.canShopNow(this.isHeroInShopZone(), hero.alive),
        );
        continue;
      }
      if (cmd.kind === 'toggleWaveMode') {
        this.minionsEnabled = !this.minionsEnabled;
        continue;
      }
      if (cmd.kind === 'pickHero') {
        const heroId = typeof cmd.payload.heroId === 'string' ? cmd.payload.heroId : '';
        const hd = HEROES_BY_ID.get(heroId);
        if (hd) {
          this.selectedPlayerHeroId = hd.id;
          if (this.tickCount < 30) {
            this.restartMatch();
            return;
          }
          hero.heroId = hd.id;
          hero.archetype = hd;
          hero.radius = hd.radius;
          hero.abilities.clear();
          hero.abilityCooldowns.clear();
          for (const ab of hd.abilities) {
            hero.abilities.set(ab.slot, ab);
            hero.abilityCooldowns.set(ab.slot, 0);
          }
          const base = this.matchLoop
            ? this.economy.buildEffectiveBaseStats(hd.baseStats)
            : hd.baseStats;
          hero.stats = { ...base };
          hero.hp = base.maxHp;
        }
        continue;
      }
      if (cmd.kind === 'rerollHero') {
        if (this.heroDraftRerolls > 0) {
          this.heroDraftRerolls -= 1;
          this.rollHeroDraftOptions(this.heroDraftOptions);
        }
        continue;
      }
      if (cmd.kind === 'pickAugment') {
        const augmentId = typeof cmd.payload.augmentId === 'string' ? cmd.payload.augmentId : '';
        this.augments.pickAugment(hero.id, augmentId);
        continue;
      }
      if (cmd.kind === 'rerollAugment') {
        this.augments.rerollAugment(hero.id, this.getHeroTags(hero), this.rng);
        continue;
      }
      if (cmd.kind === 'setTeamSize') {
        const nextSize = cmd.payload.teamSize === 5 ? 5 : 3;
        if (nextSize !== this.mode.teamSize) {
          this.mode = nextSize === 5 ? ARAM_5V5_MODE : ARAM_3V3_MODE;
          this.economy = new EconomySystem(this.mode);
          this.restartMatch();
          return;
        }
        continue;
      }
      if (cmd.kind === 'setDayNightMode') {
        const raw = cmd.payload.mode;
        if (raw === 'auto' || raw === 'day' || raw === 'dusk' || raw === 'night') {
          this.dayNightOverride = raw;
          this.visionDirty = true;
          this.visionForceNow = true;
        }
        continue;
      }
      if (cmd.kind === 'useItem') {
        const activeIdx = typeof cmd.payload.activeIndex === 'number' ? cmd.payload.activeIndex : 0;
        const tx =
          typeof cmd.payload.targetX === 'number'
            ? cmd.payload.targetX
            : hero.x + Math.sin(hero.yaw) * 6;
        const tz =
          typeof cmd.payload.targetZ === 'number'
            ? cmd.payload.targetZ
            : hero.z + Math.cos(hero.yaw) * 6;
        this.useActiveItemForUnit(hero, activeIdx, tx, tz);
        continue;
      }
      if (cmd.kind === 'move') {
        const targets = this.resolveControllableTargets(cmd, hero);
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : hero.x;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : hero.z;
        const pts = this.computeFormationPoints(targets, tx, tz);
        for (let ti = 0; ti < targets.length; ti++) {
          const u = targets[ti];
          const pt = pts[ti] ?? { x: tx, z: tz };
          if (!u || !u.alive || u.dashState || u.knockbackState) continue;
          if (u.isPlayer) {
            if (this.travelPhase === 'flying') continue;
            this.cancelPendingOrChannel();
          }
          if (u.channelState) this.cancelUnitChannel(u, true);
          u.attackTargetId = null;
          u.attackStructureId = null;
          u.attackMoveTarget = null;
          u.pendingRuneAnchorId = null;
          u.hasAttackSlot = false;
          u.castState = null;
          if (u.isSummon) u.manualOrderKind = 'move';
          // Cancel windup (refunding cooldown since shot didn't fire) or backswing (orb-walking).
          if (u.attackPhase === 'windup') {
            u.attackPhase = 'idle';
            u.attackTimer = 0;
            u.attackCooldown = 0;
            u.attackFired = false;
          } else if (u.attackPhase === 'backswing') {
            u.attackPhase = 'idle';
            u.attackTimer = 0;
          }
          this.navigation.requestPath(u, pt.x, pt.z, this.tickBudget, {
            priority: 'player',
            repathThreshold: 0.35,
          });
        }
      } else if (cmd.kind === 'stop') {
        const targets = this.resolveControllableTargets(cmd, hero);
        for (let ti = 0; ti < targets.length; ti++) {
          const u = targets[ti];
          if (!u || !u.alive) continue;
          if (u.isPlayer) {
            if (this.travelPhase === 'flying') continue;
            this.cancelPendingOrChannel();
          }
          if (u.channelState) this.cancelUnitChannel(u, true);
          this.navigation.clearPath(u);
          u.attackTargetId = null;
          u.attackStructureId = null;
          u.attackMoveTarget = null;
          u.pendingRuneAnchorId = null;
          u.hasAttackSlot = false;
          if (u.isSummon) u.manualOrderKind = 'hold';
          if (u.attackPhase === 'windup') {
            u.attackCooldown = 0;
            u.attackFired = false;
          }
          u.attackPhase = 'idle';
          u.attackTimer = 0;
          u.castState = null;
          u.behaviorState = 'idle';
        }
      } else if (cmd.kind === 'attackUnit') {
        const targets = this.resolveControllableTargets(cmd, hero);
        const tid = typeof cmd.payload.targetId === 'number' ? cmd.payload.targetId : -1;
        const target = this.unitsById.get(tid);
        for (let ti = 0; ti < targets.length; ti++) {
          const u = targets[ti];
          if (!u || !u.alive) continue;
          if (u.isPlayer) {
            if (this.travelPhase === 'flying') continue;
            this.cancelPendingOrChannel();
          }
          if (u.channelState) this.cancelUnitChannel(u, true);
          if (isValidAttackTargetUnit(u, target, this.map, this.units, false)) {
            if (u.isSummon) u.manualOrderKind = 'attack-unit';
            u.pendingRuneAnchorId = null;
            if (u.attackTargetId !== target.id || u.attackStructureId !== null) {
              u.attackTargetId = target.id;
              u.attackStructureId = null;
              u.attackMoveTarget = null;
              u.hasAttackSlot = false;
            }
          }
        }
      } else if (cmd.kind === 'attackStructure') {
        const targets = this.resolveControllableTargets(cmd, hero);
        const sid = typeof cmd.payload.structureId === 'string' ? cmd.payload.structureId : '';
        const st = this.structures.getState(sid);
        for (let ti = 0; ti < targets.length; ti++) {
          const u = targets[ti];
          if (!u || !u.alive) continue;
          if (u.isPlayer) {
            if (this.travelPhase === 'flying') continue;
            this.cancelPendingOrChannel();
          }
          if (u.channelState) this.cancelUnitChannel(u, true);
          if (isValidAttackTargetStructure(u, st)) {
            if (u.isSummon) u.manualOrderKind = 'attack-structure';
            u.pendingRuneAnchorId = null;
            if (u.attackStructureId !== sid || u.attackTargetId !== null) {
              u.attackTargetId = null;
              u.attackStructureId = sid;
              u.attackMoveTarget = null;
              u.hasAttackSlot = false;
            }
          }
        }
      } else if (cmd.kind === 'attackMove') {
        const targets = this.resolveControllableTargets(cmd, hero);
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : hero.x;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : hero.z;
        const pts = this.computeFormationPoints(targets, tx, tz);
        for (let ti = 0; ti < targets.length; ti++) {
          const u = targets[ti];
          const pt = pts[ti] ?? { x: tx, z: tz };
          if (!u || !u.alive) continue;
          if (u.isPlayer) {
            if (this.travelPhase === 'flying') continue;
            this.cancelPendingOrChannel();
          }
          if (u.channelState) this.cancelUnitChannel(u, true);
          u.pendingRuneAnchorId = null;
          const near = findClickAssistTarget(u, this.units, this.structures, this.map, tx, tz);
          if (near.unitId !== null) {
            u.attackTargetId = near.unitId;
            u.attackStructureId = null;
            u.attackMoveTarget = null;
            u.hasAttackSlot = false;
            if (u.isSummon) u.manualOrderKind = 'attack-unit';
          } else if (near.structureId !== null) {
            u.attackTargetId = null;
            u.attackStructureId = near.structureId;
            u.attackMoveTarget = null;
            u.hasAttackSlot = false;
            if (u.isSummon) u.manualOrderKind = 'attack-structure';
          } else {
            u.attackMoveTarget = { x: pt.x, z: pt.z };
            if (u.isSummon) u.manualOrderKind = 'attack-move';
            const acquired = acquireAttackMoveTarget(
              u,
              this.units,
              this.unitsById,
              this.structures,
              this.map,
              null,
              null,
            );
            u.attackTargetId = acquired.unitId;
            u.attackStructureId = acquired.structureId;
            u.hasAttackSlot = false;
            if (!u.attackTargetId && !u.attackStructureId) {
              this.navigation.requestPath(u, pt.x, pt.z, this.tickBudget, {
                priority: 'player',
                repathThreshold: 0.35,
              });
            }
          }
        }
      } else if (cmd.kind === 'pickupRune') {
        const anchorId = typeof cmd.payload.anchorId === 'string' ? cmd.payload.anchorId : '';
        if (anchorId) {
          this.orderHeroPickupRune(hero, anchorId, 'player');
        }
      } else if (cmd.kind === 'castAbility') {
        const slot = cmd.payload.slot as AbilitySlot | undefined;
        if (!slot) continue;
        const tx =
          typeof cmd.payload.targetX === 'number'
            ? cmd.payload.targetX
            : hero.x + Math.sin(hero.yaw) * 6;
        const tz =
          typeof cmd.payload.targetZ === 'number'
            ? cmd.payload.targetZ
            : hero.z + Math.cos(hero.yaw) * 6;
        const tid = typeof cmd.payload.targetId === 'number' ? cmd.payload.targetId : null;
        tryCastUnitAbility(this.makeExecCtx(), hero, slot, tx, tz, tid);
      } else if (cmd.kind === 'resetDummies') {
        this.resetAllDummies();
      } else if (cmd.kind === 'toggleStructure') {
        const id = typeof cmd.payload.id === 'string' ? cmd.payload.id : '';
        this.structures.toggleStructure(id);
        this.visionDirty = true;
        this.visionForceNow = true;
      } else if (cmd.kind === 'switchTeam') {
        const next: TeamId = cmd.payload.team === 'red' ? 'red' : 'blue';
        if (next !== this.activeTeam) {
          this.activeTeam = next;
          hero.team = next;
          this.cancelPendingOrChannel();
          this.placeUnitAtTeamSpawn(hero, next);
          const enemyTeam: TeamId = next === 'blue' ? 'red' : 'blue';
          for (const u of this.units) {
            if (u.isDummy) u.team = enemyTeam;
          }
        }
      } else if (cmd.kind === 'teleport') {
        this.cancelPendingOrChannel();
        if (hero.channelState) this.cancelUnitChannel(hero, true);
        hero.dashState = null;
        hero.knockbackState = null;
        hero.castState = null;
        hero.pendingRuneAnchorId = null;
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : hero.x;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : hero.z;
        const g = this.map.navGrid;
        let wx = tx;
        let wz = tz;
        if (!g.isWorldWalkable(wx, wz)) {
          const cell = g.findNearestWalkableCell(g.worldToCellX(wx), g.worldToCellZ(wz), 24);
          if (cell >= 0) {
            const pt = { x: 0, z: 0 };
            g.cellToWorld(cell % g.width, Math.floor(cell / g.width), pt);
            wx = pt.x;
            wz = pt.z;
          }
        }
        hero.x = wx;
        hero.z = wz;
        hero.y = this.map.getHeightAt(hero.x, hero.z);
        hero.prevX = hero.x;
        hero.prevY = hero.y;
        hero.prevZ = hero.z;
        hero.vx = 0;
        hero.vz = 0;
        hero.hasAttackSlot = false;
        hero.attackPhase = 'idle';
        hero.attackTimer = 0;
        hero.behaviorState = 'idle';
        this.navigation.clearPath(hero);
        this.visionDirty = true;
        this.visionForceNow = true;
      } else if (cmd.kind === 'useGate') {
        if (!hero.alive || this.travelPhase === 'flying') continue;
        const gateId = typeof cmd.payload.gateId === 'string' ? cmd.payload.gateId : '';
        const gate = gateId
          ? this.map.blueprint.fastTravelGates.find((g) => g.id === gateId)
          : this.map.blueprint.fastTravelGates.find((g) => g.team === this.activeTeam);
        if (!gate || gate.team !== this.activeTeam || !this.resolveGateDestination(gate)) continue;
        this.cancelPendingOrChannel();
        if (hero.channelState) this.cancelUnitChannel(hero, true);
        hero.attackTargetId = null;
        hero.attackStructureId = null;
        hero.attackMoveTarget = null;
        hero.pendingRuneAnchorId = null;
        hero.hasAttackSlot = false;
        hero.castState = null;
        if (Math.hypot(hero.x - gate.x, hero.z - gate.z) <= gate.interactRadius) {
          this.startGateChannel(gate);
        } else {
          this.pendingGateId = gate.id;
          this.navigation.requestPath(hero, gate.x, gate.z, this.tickBudget, {
            priority: 'player',
            repathThreshold: 0.35,
          });
        }
      }
    }
  }

  private handleUnitKilled(killer: SimUnit | null, victim: SimUnit): void {
    if (killer?.isHero) {
      dispatchHeroAugmentHook(this.makeExecCtx(), 'onKillOrAssist', killer, null);
    }
    if (victim.isDummy) {
      victim.respawnTimer = DUMMY_RESPAWN_SEC;
      return;
    }
    if (victim.isHero) {
      if (victim.team === 'red') this.blueKills++;
      else this.redKills++;
      const eco = victim.economy ?? this.economy;
      victim.respawnTimer = Math.min(18, 4.5 + eco.level * 0.75);
      victim.attackTargetId = null;
      victim.attackStructureId = null;
      victim.attackMoveTarget = null;
      victim.pendingRuneAnchorId = null;
      victim.runeInvisFadeSec = 0;
      victim.runeRegenHealAccum = 0;
      victim.runeRegenEmitTimer = 0;
      victim.hasAttackSlot = false;
      victim.castState = null;
      if (victim.channelState) this.cancelUnitChannel(victim, true);
      victim.dashState = null;
      victim.knockbackState = null;
      victim.attackPhase = 'idle';
      victim.attackTimer = 0;
      victim.vx = 0;
      victim.vz = 0;
      victim.behaviorState = 'dead';
      this.navigation.clearPath(victim);
      if (this.matchLoop && killer && killer.team !== victim.team && killer.economy) {
        killer.economy.gold += 300;
        if (killer.economy.addXp(180)) this.emitLevelUp(killer);
      }
      return;
    }
    if (
      victim.isSummon &&
      this.matchLoop &&
      killer &&
      killer.team !== victim.team &&
      killer.economy
    ) {
      killer.economy.gold += 12;
      if (killer.economy.addXp(16)) this.emitLevelUp(killer);
      this.visionDirty = true;
      return;
    }
    if (victim.isMinion && this.matchLoop) {
      for (const h of this.units) {
        if (!h.isHero || h.team === victim.team || !h.economy) continue;
        if (killer?.id === h.id) {
          h.economy.gold += MINION_BOUNTY_GOLD;
          if (h.economy.addXp(MINION_BOUNTY_XP)) this.emitLevelUp(h);
        } else if (
          h.alive &&
          Math.hypot(h.x - victim.x, h.z - victim.z) <= this.mode.xpShareRadius
        ) {
          h.economy.gold += MINION_BOUNTY_GOLD * this.mode.nonLastHitGoldRatio;
          if (h.economy.addXp(MINION_BOUNTY_XP * 0.8)) this.emitLevelUp(h);
        }
      }
    }
  }

  private tickTimers(dt: number): void {
    for (const u of this.units) {
      if (u.isHero) {
        for (const [slot, cd] of u.abilityCooldowns) {
          if (cd > 0) u.abilityCooldowns.set(slot, Math.max(0, cd - dt));
        }
      }
      if (u.attackCooldown > 0) u.attackCooldown = Math.max(0, u.attackCooldown - dt);
      if (u.isHero && !u.alive) {
        u.respawnTimer -= dt;
        if (u.respawnTimer <= 0) {
          u.alive = true;
          u.modifiers.clearAll();
          this.placeUnitAtTeamSpawn(u, u.team, u.id % 5);
          const eco = u.economy ?? this.economy;
          const base = this.matchLoop
            ? eco.buildEffectiveBaseStats(u.archetype.baseStats)
            : u.archetype.baseStats;
          u.hp = base.maxHp;
          this.pendingEvents.push({
            kind: 'respawn',
            tick: this.tickCount,
            unitId: u.id,
            x: u.x,
            y: u.y,
            z: u.z,
          });
        }
      } else if (u.isDummy) {
        if (!u.alive) {
          u.respawnTimer -= dt;
          if (u.respawnTimer <= 0) {
            u.alive = true;
            u.hp = u.archetype.baseStats.maxHp;
            u.x = u.anchorX;
            u.z = u.anchorZ;
            u.y = this.map.getHeightAt(u.x, u.z);
            u.modifiers.clearAll();
            if (u.autoShieldAmount > 0) {
              u.modifiers.applyShield(`dummy_shield_${u.id}`, u.autoShieldAmount, 8.0);
              u.autoShieldTimer = 0;
            }
            this.pendingEvents.push({
              kind: 'respawn',
              tick: this.tickCount,
              unitId: u.id,
              x: u.x,
              y: u.y,
              z: u.z,
            });
          }
        } else if (u.autoShieldAmount > 0) {
          u.autoShieldTimer += dt;
          if (u.autoShieldTimer >= 8.0) {
            u.autoShieldTimer = 0;
            u.modifiers.applyShield(`dummy_shield_${u.id}`, u.autoShieldAmount, 8.0);
          }
        }
      }
    }
  }

  private tickCombatActions(dt: number, reverseOrder = false): void {
    const execCtx = this.makeExecCtx();
    const start = reverseOrder ? this.units.length - 1 : 0;
    const end = reverseOrder ? -1 : this.units.length;
    const step = reverseOrder ? -1 : 1;
    for (let i = start; i !== end; i += step) {
      const hero = this.units[i];
      if (!hero || !hero.isHero) continue;
      if (!hero.alive) {
        hero.behaviorState = 'dead';
        continue;
      }

      if (hero.knockbackState) {
        hero.behaviorState = 'knockback';
        continue;
      }
      if (hero.dashState) {
        hero.behaviorState = 'dashing';
        continue;
      }
      if (hero.isPlayer && (this.travelPhase === 'channeling' || this.travelPhase === 'flying')) {
        hero.behaviorState = 'traveling';
        continue;
      }

      // 0. Active channel (e.g. Enigma Black Hole): lock movement/actions until completed or interrupted.
      if (hero.channelState) {
        const ch = hero.channelState;
        if (ch.vortexId !== null && isCasterChannelBroken(hero, ch.vortexId)) {
          this.cancelUnitChannel(hero, true);
          hero.behaviorState = 'idle';
        } else {
          hero.behaviorState = 'casting';
          ch.remainingSec -= dt;
          if (ch.remainingSec <= 0) {
            hero.channelState = null;
            hero.behaviorState = 'idle';
          }
          continue;
        }
      }

      // 1. Cast-point windup with authentic CC/silence/stasis interruption (no cooldown consumed).
      if (hero.castState) {
        const isStrongCleanse = hero.castState.ability.primitives.some(
          (p) => p.kind === 'dispel' && p.tier === 'strong',
        );
        const interrupted =
          !isStrongCleanse &&
          (hero.modifiers.hasFlag('stun') ||
            hero.modifiers.hasFlag('airborne') ||
            hero.modifiers.hasFlag('silence') ||
            hero.modifiers.hasFlag('stasis'));
        if (interrupted) {
          hero.castState = null;
          hero.behaviorState = 'idle';
          continue;
        }
        hero.behaviorState = 'casting';
        hero.castState.remainingSec -= dt;
        if (hero.castState.remainingSec <= 0) {
          const cs = hero.castState;
          hero.castState = null;
          executeAbilityPrimitives(execCtx, hero, cs.ability, cs.targetX, cs.targetZ, cs.targetId);
          hero.abilityCooldowns.set(
            cs.ability.slot,
            cs.ability.cooldownSec * computeCooldownScale(hero.stats.cooldownHaste),
          );
          hero.behaviorState = 'idle';
        }
        continue;
      }

      const cannotAttack = isUnitCannotAttack(hero);
      const timings = getEffectiveAttackTimings(hero);

      // 2. Attack windup with interruption, target/range validation, and AS-scaled timing.
      if (hero.attackPhase === 'windup') {
        hero.behaviorState = 'attack-windup';
        if (cannotAttack) {
          hero.attackPhase = 'idle';
          hero.attackTimer = 0;
          hero.attackCooldown = 0;
          hero.attackFired = false;
          continue;
        }
        const target =
          hero.attackTargetId !== null ? this.unitsById.get(hero.attackTargetId) : undefined;
        const st = hero.attackStructureId
          ? this.structures.getState(hero.attackStructureId)
          : undefined;
        const unitValid =
          target !== undefined &&
          isValidAttackTargetUnit(hero, target, this.map, this.units, false) &&
          Math.hypot(target.x - hero.x, target.z - hero.z) <=
            getUnitAttackRangeToUnit(hero, target) + ATTACK_WINDUP_BREAK_BUFFER;
        const structValid =
          !unitValid &&
          st !== undefined &&
          isValidAttackTargetStructure(hero, st) &&
          Math.hypot(st.def.x - hero.x, st.def.z - hero.z) <=
            getUnitAttackRangeToStructure(hero, st.def) + STRUCTURE_WINDUP_BREAK_BUFFER;

        if (!unitValid && !structValid) {
          hero.attackPhase = 'idle';
          hero.attackTimer = 0;
          hero.attackCooldown = 0;
          hero.attackFired = false;
          continue;
        }
        hero.attackTimer -= dt;
        if (hero.attackTimer <= 0) {
          if (unitValid && target && !hero.attackFired) {
            hero.attackFired = true;
            this.fireUnitAttack(hero, target);
          } else if (structValid && st && !hero.attackFired) {
            hero.attackFired = true;
            this.fireStructureAttack(hero, st.def.id);
          }
          hero.attackPhase = 'backswing';
          hero.attackTimer = timings.backswingSec;
          hero.attackCooldown = Math.max(0, timings.intervalSec - timings.windupSec);
        }
        continue;
      }

      if (hero.attackPhase === 'backswing') {
        hero.behaviorState = 'attack-backswing';
        hero.attackTimer -= dt;
        if (hero.attackTimer <= 0) hero.attackPhase = 'idle';
        else continue;
      }

      // 3. Attack-Move acquisition with hysteresis & visibility check.
      if (hero.attackMoveTarget) {
        const acq = acquireAttackMoveTarget(
          hero,
          this.units,
          this.unitsById,
          this.structures,
          this.map,
          hero.attackTargetId,
          hero.attackStructureId,
        );
        if (acq.unitId !== hero.attackTargetId || acq.structureId !== hero.attackStructureId) {
          hero.hasAttackSlot = false;
        }
        hero.attackTargetId = acq.unitId;
        hero.attackStructureId = acq.structureId;
      }

      // 4. Structure attack approach & trigger (using valid perimeter slots, never center).
      if (hero.attackStructureId) {
        const st = this.structures.getState(hero.attackStructureId);
        if (!isValidAttackTargetStructure(hero, st)) {
          hero.attackStructureId = null;
          hero.hasAttackSlot = false;
          if (hero.attackMoveTarget) {
            this.navigation.requestPath(
              hero,
              hero.attackMoveTarget.x,
              hero.attackMoveTarget.z,
              this.tickBudget,
              { priority: hero.isPlayer && !this.aiAllHeroes ? 'player' : 'normal' },
            );
          }
          continue;
        }
        const effRange = getUnitAttackRangeToStructure(hero, st.def);
        if (Math.hypot(st.def.x - hero.x, st.def.z - hero.z) <= effRange) {
          this.navigation.clearPath(hero);
          hero.behaviorState = 'idle';
          if (hero.attackCooldown <= 0 && !cannotAttack) {
            hero.attackPhase = 'windup';
            hero.attackTimer = timings.windupSec;
            hero.attackFired = false;
            hero.behaviorState = 'attack-windup';
          }
        } else {
          hero.behaviorState = 'approaching';
          const slot = findStructureAttackSlot(this.map, hero, st.def, this.units);
          this.navigation.requestPath(hero, slot.x, slot.z, this.tickBudget, {
            priority: hero.isPlayer && !this.aiAllHeroes ? 'player' : 'normal',
            repathThreshold: 1.0,
          });
        }
        continue;
      }

      // 5. Unit attack approach & trigger (with dynamic repath when target moves!).
      if (hero.attackTargetId !== null) {
        const target = this.unitsById.get(hero.attackTargetId);
        const checkPlayerVision = hero.team === this.activeTeam && !hero.isAi;
        if (
          !isValidAttackTargetUnit(
            hero,
            target,
            this.map,
            this.units,
            checkPlayerVision,
            this.structures,
          )
        ) {
          hero.attackTargetId = null;
          hero.hasAttackSlot = false;
          if (hero.attackMoveTarget) {
            this.navigation.requestPath(
              hero,
              hero.attackMoveTarget.x,
              hero.attackMoveTarget.z,
              this.tickBudget,
              { priority: hero.isPlayer && !this.aiAllHeroes ? 'player' : 'normal' },
            );
          }
          continue;
        }
        const effRange = getUnitAttackRangeToUnit(hero, target);
        if (Math.hypot(target.x - hero.x, target.z - hero.z) <= effRange) {
          this.navigation.clearPath(hero);
          hero.behaviorState = 'idle';
          if (hero.attackCooldown <= 0 && !cannotAttack) {
            hero.attackPhase = 'windup';
            hero.attackTimer = timings.windupSec;
            hero.attackFired = false;
            hero.behaviorState = 'attack-windup';
          }
        } else {
          hero.behaviorState = 'approaching';
          const slot = findUnitAttackSlot(this.map, hero, target, this.units);
          this.navigation.requestPath(hero, slot.x, slot.z, this.tickBudget, {
            priority: hero.isPlayer && !this.aiAllHeroes ? 'player' : 'normal',
            repathThreshold: 1.25,
          });
        }
        continue;
      }

      hero.hasAttackSlot = false;
      if (hero.attackMoveTarget && hero.waypointIndex >= hero.waypoints.length) {
        if (
          Math.hypot(hero.attackMoveTarget.x - hero.x, hero.attackMoveTarget.z - hero.z) <= 0.65
        ) {
          hero.attackMoveTarget = null;
          hero.behaviorState = 'idle';
        } else {
          this.navigation.requestPath(
            hero,
            hero.attackMoveTarget.x,
            hero.attackMoveTarget.z,
            this.tickBudget,
            { priority: hero.isPlayer && !this.aiAllHeroes ? 'player' : 'normal' },
          );
          hero.behaviorState = 'moving';
        }
      } else {
        hero.behaviorState = hero.waypointIndex < hero.waypoints.length ? 'moving' : 'idle';
      }
    }
  }

  private fillUnitPreferredVelocity(
    u: SimUnit,
    out: { vx: number; vz: number; desiredYaw: number | null },
  ): void {
    if (u.isMinion || (u.isSummon && u.manualOrderKind === 'none')) {
      this.minions.fillPreferredVelocity(u, this.units, this.unitsById, this.structures, out);
      return;
    }
    if (u.isSummon && u.manualOrderKind !== 'none') {
      if (u.manualOrderKind === 'hold') {
        out.vx = 0;
        out.vz = 0;
        return;
      }
      if (
        (u.manualOrderKind === 'attack-unit' && u.attackTargetId !== null) ||
        (u.manualOrderKind === 'attack-structure' && u.attackStructureId !== null)
      ) {
        this.minions.fillPreferredVelocity(u, this.units, this.unitsById, this.structures, out);
        return;
      }
      if (
        u.manualOrderKind === 'attack-move' &&
        (u.attackTargetId !== null || u.attackStructureId !== null)
      ) {
        this.minions.fillPreferredVelocity(u, this.units, this.unitsById, this.structures, out);
        return;
      }
      while (u.waypointIndex < u.waypoints.length) {
        const wp = u.waypoints[u.waypointIndex];
        if (!wp) break;
        const isLast = u.waypointIndex === u.waypoints.length - 1;
        const d = Math.hypot(wp.x - u.x, wp.z - u.z);
        if (d <= (isLast ? 0.14 : 0.35)) {
          u.waypointIndex++;
          continue;
        }
        const speed =
          isLast && d < 0.45 ? Math.max(0.8, u.stats.moveSpeed * (d / 0.45)) : u.stats.moveSpeed;
        out.vx = ((wp.x - u.x) / d) * speed;
        out.vz = ((wp.z - u.z) / d) * speed;
        out.desiredYaw = null;
        return;
      }
      if (u.waypoints.length > 0) this.navigation.clearPath(u);
      if (u.manualOrderKind === 'move' || u.manualOrderKind === 'attack-move') {
        u.attackMoveTarget = null;
        u.manualOrderKind = 'none';
      }
      return;
    }

    // Face locked combat target cleanly during windup/backswing/in-range hold.
    if (u.attackTargetId !== null) {
      const tgt = this.unitsById.get(u.attackTargetId);
      if (tgt && tgt.alive) {
        out.desiredYaw = Math.atan2(tgt.x - u.x, tgt.z - u.z);
      }
    } else if (u.attackStructureId) {
      const st = this.structures.getState(u.attackStructureId);
      if (st && st.alive) {
        out.desiredYaw = Math.atan2(st.def.x - u.x, st.def.z - u.z);
      }
    }

    if (u.attackPhase === 'windup' || u.attackPhase === 'backswing') {
      return;
    }

    // Advance waypoints smoothly (corner tolerance 0.35m for intermediates, crisp 0.08m stop for goal).
    while (u.waypointIndex < u.waypoints.length) {
      const wp = u.waypoints[u.waypointIndex];
      if (!wp) break;
      const isLast = u.waypointIndex === u.waypoints.length - 1;
      const d = Math.hypot(wp.x - u.x, wp.z - u.z);
      const reachTol = isLast ? 0.08 : 0.35;
      if (d <= reachTol) {
        u.waypointIndex++;
        continue;
      }
      let speed = u.stats.moveSpeed;
      if (isLast && d < 0.45) {
        speed = Math.max(0.8, speed * (d / 0.45));
      }
      out.vx = ((wp.x - u.x) / d) * speed;
      out.vz = ((wp.z - u.z) / d) * speed;
      out.desiredYaw = null; // follow movement heading while running!
      return;
    }
    if (u.waypoints.length > 0) {
      this.navigation.clearPath(u);
    }
  }

  private fireUnitAttack(source: SimUnit, target: SimUnit): void {
    breakRuneInvisibility(source, () => {
      this.visionDirty = true;
    });
    applyAttackAggroReveal(source, target.x, target.z, (tid, def, sid) =>
      this.applyModifierToUnit(tid, def, sid),
    );
    const shieldMult =
      this.matchLoop && source.economy ? source.economy.getBonusVsShieldMultiplier() : 1.0;
    if (source.stats.attackRange > 3.5 && source.archetype.projectileSpeed > 0) {
      this.spawnProjectile({
        sourceId: source.id,
        team: source.team,
        abilityId:
          source.isSummon && source.archetype.id === 'summon_eidolon'
            ? 'eidolon_auto'
            : 'auto_attack',
        isAutoAttack: true,
        x: source.x,
        z: source.z,
        dirX: target.x - source.x,
        dirZ: target.z - source.z,
        speed: source.archetype.projectileSpeed,
        maxRange: source.stats.attackRange + 5,
        radius: 0.35,
        heightLayer: 'air',
        damage: source.stats.attackDamage,
        damageType: 'physical',
        bonusVsShieldMultiplier: shieldMult,
        targetUnitId: target.id,
      });
    } else {
      const isSuper = source.archetype.id === 'minion_super';
      this.pendingEvents.push({
        kind: 'meleeSlash',
        tick: this.tickCount,
        sourceId: source.id,
        x: source.x,
        y: source.y + (source.isHero ? 1.08 : isSuper ? 0.96 : 0.78),
        z: source.z,
        yaw: Math.atan2(target.x - source.x, target.z - source.z),
        radius: source.isHero
          ? Math.max(2.35, source.stats.attackRange + 0.65)
          : isSuper
            ? 2.15
            : 1.55,
        team: source.team,
        style: this.getMeleeSlashStyle(source),
        targetX: target.x,
        targetY: target.y + (target.isHero ? 1.05 : 0.78),
        targetZ: target.z,
      });
      const execCtx = this.makeExecCtx();
      const res = resolveDamage(
        {
          sourceUnitId: source.id,
          targetUnitId: target.id,
          abilityOrItemId: 'auto_attack',
          damageType: 'physical',
          rawAmount: source.stats.attackDamage,
          sourceFlags: {
            isAutoAttack: true,
            isDot: false,
            isDerivedAugment: false,
            bonusVsShieldMultiplier: shieldMult,
          },
        },
        source,
        target,
        this.rng,
        this.pendingEvents,
        {
          tick: this.tickCount,
          onPostDamageHook: (ev, hpDealt) =>
            handlePostDamageEffects(execCtx, ev, hpDealt, source, target),
        },
      );
      if (res.killed) this.handleUnitKilled(source, target);
    }
  }

  private checkPlayerGateArrival(hero: SimUnit): void {
    if (!this.pendingGateId) return;
    const gate = this.map.blueprint.fastTravelGates.find((g) => g.id === this.pendingGateId);
    if (gate && Math.hypot(hero.x - gate.x, hero.z - gate.z) <= gate.interactRadius + 0.25) {
      this.pendingGateId = null;
      this.navigation.clearPath(hero);
      this.startGateChannel(gate);
    }
  }

  private startGateChannel(gate: FastTravelGateDef): void {
    const dest = this.resolveGateDestination(gate);
    if (!dest) return;
    this.travelPhase = 'channeling';
    this.travelGate = gate;
    this.travelDest = dest;
    this.travelTimer = 0;
    this.getPlayer().travelPhase = 'channeling';
  }

  private integrateTravel(hero: SimUnit, dt: number): void {
    if (!this.travelGate || !this.travelDest) {
      this.travelPhase = 'none';
      hero.travelPhase = 'none';
      return;
    }
    this.travelTimer += dt;
    if (this.travelPhase === 'channeling') {
      if (this.travelTimer >= this.travelGate.channelSec) {
        const dest = this.resolveGateDestination(this.travelGate);
        if (!dest) {
          this.cancelPendingOrChannel();
          return;
        }
        this.travelDest = dest;
        this.travelPhase = 'flying';
        hero.travelPhase = 'flying';
        this.travelTimer = 0;
        this.travelStartX = hero.x;
        this.travelStartY = hero.y;
        this.travelStartZ = hero.z;
        this.travelDestY = this.map.getHeightAt(dest.x, dest.z);
        hero.yaw = Math.atan2(dest.x - hero.x, dest.z - hero.z);
      }
    } else if (this.travelPhase === 'flying') {
      const t = Math.min(1, this.travelTimer / this.travelGate.flightSec);
      const ease = t * t * (3 - 2 * t);
      hero.x = this.travelStartX + (this.travelDest.x - this.travelStartX) * ease;
      hero.z = this.travelStartZ + (this.travelDest.z - this.travelStartZ) * ease;
      const baseLineY = this.travelStartY + (this.travelDestY - this.travelStartY) * ease;
      hero.y = baseLineY + 4 * this.travelGate.arcHeight * t * (1 - t);
      this.visionDirty = true;
      if (t >= 1) {
        hero.x = this.travelDest.x;
        hero.z = this.travelDest.z;
        hero.y = this.travelDestY;
        this.travelPhase = 'none';
        hero.travelPhase = 'none';
        this.travelGate = null;
        this.travelDest = null;
        this.travelTimer = 0;
      }
    }
  }

  private updateVision(): void {
    const radii = computeVisionRadii(this.simTimeSec, this.matchLoop, this.dayNightOverride);
    this.lastAppliedNightFactor = radii.nightFactor;
    let key = `${this.activeTeam}|${this.dayNightOverride}|${Math.round(radii.heroRadius * 4)}|${this.visionZones.length}|${this.vortices.length}`;
    this.observerScratch.length = 0;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u || !u.alive || u.team !== this.activeTeam) continue;
      const r = computeUnitVisionRadius(u, radii);
      key += `|u${u.id}:${Math.round(u.x * 2)},${Math.round(u.z * 2)}:${Math.round(r * 4)}`;
      this.observerScratch.push({
        x: u.x,
        z: u.z,
        radius: r,
        eyeHeight: u.isHero ? 1.2 : 0.9,
        targetHeight: 0.35,
        maxElevationGain: VISION_MAX_ELEVATION_GAIN,
        elevationBlend: 0.42,
        softEdge: 2.0,
        tacticalDownhill: true,
      });
    }
    for (const st of this.structures.getAllStates()) {
      if (st.def.team !== this.activeTeam || !st.alive) continue;
      key += `|s${st.def.id}`;
      this.observerScratch.push({
        x: st.def.x,
        z: st.def.z,
        radius: st.def.visionRadius,
        eyeHeight: 2.2,
        targetHeight: 0.35,
        maxElevationGain: VISION_MAX_ELEVATION_GAIN,
        elevationBlend: 0.42,
        softEdge: 2.0,
        tacticalDownhill: true,
      });
    }
    for (let i = 0; i < this.visionZones.length; i++) {
      const vz = this.visionZones[i];
      if (!vz || vz.team !== this.activeTeam) continue;
      key += `|z${vz.id}:${Math.round(vz.x * 2)},${Math.round(vz.z * 2)}`;
      this.observerScratch.push({
        x: vz.x,
        z: vz.z,
        radius: vz.radius,
        eyeHeight: 1.5,
        targetHeight: 0.35,
        softEdge: 2.0,
        flying: vz.flying,
      });
    }
    for (let i = 0; i < this.vortices.length; i++) {
      const v = this.vortices[i];
      if (!v || v.visionRadius <= 0) continue;
      key += `|v${v.id}:${Math.round(v.x * 2)},${Math.round(v.z * 2)}`;
      this.observerScratch.push({
        x: v.x,
        z: v.z,
        radius: v.visionRadius,
        eyeHeight: 2.5,
        targetHeight: 0.35,
        softEdge: 2.0,
        flying: true,
      });
    }
    if (!this.visionForceNow && key === this.lastVisionKey) {
      this.visionDirty = false;
      return;
    }
    this.lastVisionKey = key;
    this.map.viewshed.evaluate(this.observerScratch);
    this.visionVersion++;
    this.visionDirty = false;
  }

  public computeStateHash(): number {
    return computeSimWorldHash({
      tickCount: this.tickCount,
      rng: this.rng,
      economy: this.economy,
      minions: this.minions,
      units: this.units,
      structures: this.structures,
      projectiles: this.projectileSystem.active,
      delayedAoes: this.delayedAoes,
      zones: this.zones,
      vortices: this.vortices,
      periodicPulses: this.periodicPulses,
      visionZones: this.visionZones,
      objectives: this.objectives,
    });
  }

  public getSnapshot(): SimWorldSnapshot {
    const hero = this.getPlayer();
    const inShopZone = this.isHeroInShopZone(hero);
    const radii = computeVisionRadii(this.simTimeSec, this.matchLoop, this.dayNightOverride);
    return buildSimWorldSnapshot({
      tickCount: this.tickCount,
      simTimeSec: this.simTimeSec,
      matchLoop: this.matchLoop,
      matchState: this.matchState,
      blueKills: this.blueKills,
      redKills: this.redKills,
      mode: this.mode,
      activeTeam: this.activeTeam,
      map: this.map,
      hero,
      economy: this.economy,
      structures: this.structures,
      minions: this.minions,
      objectives: this.objectives,
      augments: this.augments,
      enableAugments: this.enableAugments,
      minionsEnabled: this.minionsEnabled,
      visionVersion: this.visionVersion,
      units: this.units,
      projectiles: this.projectileSystem.active,
      delayedAoes: this.delayedAoes,
      zones: this.zones,
      vortices: this.vortices,
      periodicPulses: this.periodicPulses,
      visionZones: this.visionZones,
      heroVisionRadius: computeUnitVisionRadius(hero, radii),
      isNightVision: radii.isNight,
      pendingEvents: this.pendingEvents,
      heroDraftOptions: this.heroDraftOptions,
      heroDraftRerolls: this.heroDraftRerolls,
      travelPhase: this.travelPhase,
      travelGate: this.travelGate,
      travelDest: this.travelDest,
      travelTimer: this.travelTimer,
      inShopZone,
      resolveGateDestination: (g) => this.resolveGateDestination(g),
    });
  }
}

export { wrapAngle };
