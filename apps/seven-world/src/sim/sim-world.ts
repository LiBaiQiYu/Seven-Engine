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
import { MINION_ARCHETYPES, TIDAL_BLESSING_BUFF, type MinionKind } from '../data/items-defs';
import type { FastTravelDestDef, FastTravelGateDef } from '../data/map-blueprint';
import {
  type AbilityExecContext,
  applyCombatExposureReveal,
  dispatchHeroAugmentHook,
  executeAbilityPrimitives,
  handlePostDamageEffects,
  tryCastUnitAbility,
} from './ability-executor';
import { AugmentSystem } from './augment-system';
import { type CombatEvent, resolveDamage } from './combat-resolver';
import { EconomySystem } from './economy-system';
import {
  HERO_VISION_RADIUS,
  type HeroTravelPhase,
  SIM_DT,
  SIM_HZ,
  VISION_MAX_ELEVATION_GAIN,
} from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import { MINION_BOUNTY_GOLD, MINION_BOUNTY_XP, MinionWaveSystem } from './minion-wave-system';
import { ObjectiveSystem } from './objective-system';
import { wrapAngle } from './sim-geometry';
import { buildSimWorldSnapshot, computeSimWorldHash } from './snapshot-builder';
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
import {
  ModifierContainer,
  computeCooldownScale,
  computeEffectiveStats,
} from './stats-and-modifiers';
import { StructureSystem } from './structure-system';
import { stepTacticalAi } from './tactical-ai';
import {
  clearUnitPath,
  setUnitPathTo,
  tickDelayedAoesStep,
  tickProjectilesStep,
  tickUnitsMotion,
  tickZonesStep,
} from './unit-motion';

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
  readonly x: number;
  readonly z: number;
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
  private readonly projectiles: SimProjectile[] = [];
  private readonly delayedAoes: SimDelayedAoe[] = [];
  private readonly zones: SimZone[] = [];
  private readonly pendingEvents: CombatEvent[] = [];
  private nextProjectileId = 1;
  private nextAoeId = 1;
  private nextZoneId = 1;
  private nextMinionId = 1000;
  private visionVersion = 1;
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
      pendingEvents: this.pendingEvents,
      augments: this.augments,
      structures: this.structures,
      nextAoeId: () => this.nextAoeId++,
      nextZoneId: () => this.nextZoneId++,
      spawnProjectile: (opts) => this.spawnProjectile(opts),
      applyModifierToUnit: (tid, def, srcId) => this.applyModifierToUnit(tid, def, srcId),
      handleUnitKilled: (k, v) => this.handleUnitKilled(k, v),
      clearUnitPath: (u) => clearUnitPath(u),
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
    this.projectiles.length = 0;
    this.delayedAoes.length = 0;
    this.zones.length = 0;
    this.pendingEvents.length = 0;
    this.nextProjectileId = 1;
    this.nextAoeId = 1;
    this.nextZoneId = 1;
    this.nextMinionId = 1000;
    this.nextAiHeroId = 2;
    this.runesCapturedCount = 0;
    this.blueKills = 0;
    this.redKills = 0;
    this.cancelPendingOrChannel(false);

    const playerHeroDef = this.selectedPlayerHeroId
      ? HEROES_BY_ID.get(this.selectedPlayerHeroId)
      : this.aiAllHeroes
        ? HERO_ROSTER[this.rng.nextInt(0, HERO_ROSTER.length - 1)]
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
      const allyStartOffset = this.aiAllHeroes ? this.rng.nextInt(0, HERO_ROSTER.length - 1) : 0;
      for (let slot = 1; slot < this.mode.teamSize; slot++) {
        const hd = this.pickDistinctHero(usedAlly, slot + allyStartOffset);
        usedAlly.add(hd.id);
        const ally = this.createAiHeroUnit(this.nextAiHeroId++, team, hd);
        this.units.push(ally);
        this.unitsById.set(ally.id, ally);
        this.placeUnitAtTeamSpawn(ally, team, slot);
      }
      const usedEnemy = new Set<string>();
      const enemyStartOffset = this.aiAllHeroes ? this.rng.nextInt(0, HERO_ROSTER.length - 1) : 1;
      for (let slot = 0; slot < this.mode.teamSize; slot++) {
        const hd = this.pickDistinctHero(usedEnemy, slot + enemyStartOffset);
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
    const len = Math.hypot(opts.dirX, opts.dirZ) || 1;
    const p: SimProjectile = {
      id: this.nextProjectileId++,
      sourceId: opts.sourceId,
      team: opts.team,
      abilityId: opts.abilityId,
      isAutoAttack: opts.isAutoAttack,
      speed: opts.speed,
      maxRange: opts.maxRange,
      radius: opts.radius,
      heightLayer: opts.heightLayer,
      damage: opts.damage,
      damageType: opts.damageType,
      onHitModifier: opts.onHitModifier,
      bonusVsShieldMultiplier: opts.bonusVsShieldMultiplier,
      targetUnitId: opts.targetUnitId ?? null,
      x: opts.x,
      y: this.map.getHeightAt(opts.x, opts.z) + (opts.heightLayer === 'air' ? 1.5 : 0.9),
      z: opts.z,
      prevX: opts.x,
      prevZ: opts.z,
      dirX: opts.dirX / len,
      dirZ: opts.dirZ / len,
      traveled: 0,
    };
    this.projectiles.push(p);
    return p;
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
      const execCtx = this.makeExecCtx();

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

        this.minions.tick(
          SIM_DT,
          this.simTimeSec,
          this.units,
          this.structures,
          {
            onAttackUnit: (att, tgt) => this.fireUnitAttack(att, tgt),
            onAttackStructure: (att, stId) => this.hitStructure(att, stId, att.stats.attackDamage),
            onSpawnMinion: (team, kind, x, z) => this.spawnMinion(team, kind, x, z),
          },
          this.minionsEnabled,
          overloadActive,
        );

        const towerShots = this.structures.tick(SIM_DT, this.units, this.unitsById);
        for (let i = 0; i < towerShots.length; i++) {
          const shot = towerShots[i];
          if (!shot) continue;
          const target = this.unitsById.get(shot.targetUnitId);
          if (!target || !target.alive) continue;
          this.spawnProjectile({
            sourceId: 0,
            team: shot.team,
            abilityId: shot.structureId,
            isAutoAttack: false,
            x: shot.x,
            z: shot.z,
            dirX: target.x - shot.x,
            dirZ: target.z - shot.z,
            speed: shot.projectileSpeed,
            maxRange: 26,
            radius: 0.45,
            heightLayer: 'air',
            damage: shot.damage,
            damageType: 'physical',
            targetUnitId: target.id,
          });
        }

        const runeCap = this.objectives.tick(SIM_DT, this.rng, this.units, overloadActive);
        if (runeCap) {
          this.runesCapturedCount++;
          this.pendingEvents.push({
            kind: 'runeCaptured',
            tick: this.tickCount,
            team: runeCap.team,
            anchorId: runeCap.anchorId,
            x: runeCap.x,
            y: this.map.getHeightAt(runeCap.x, runeCap.z),
            z: runeCap.z,
          });
          for (let i = 0; i < this.units.length; i++) {
            const u = this.units[i];
            if (!u || !u.isHero || u.team !== runeCap.team || !u.economy) continue;
            u.economy.gold += runeCap.gold;
            u.economy.openAirdropWindow();
            if (u.economy.addXp(runeCap.xp)) this.emitLevelUp(u);
            this.applyModifierToUnit(u.id, TIDAL_BLESSING_BUFF, u.id);
            if (u.alive) {
              u.modifiers.applyShield('shield_tidal_blessing', 160, 8.0);
              this.pendingEvents.push({
                kind: 'shield',
                tick: this.tickCount,
                targetId: u.id,
                shieldId: 'shield_tidal_blessing',
                amount: 160,
                x: u.x,
                y: u.y,
                z: u.z,
              });
            }
          }
        }
      }

      // 2.5 Tactical AI decisions for AI heroes
      if (this.aiHeroes) {
        const runeSnap = this.objectives.getSnapshot();
        const aiCtx = {
          units: this.units,
          structures: this.structures,
          tidalRune: runeSnap,
          delayedAoes: this.delayedAoes,
          augments: this.augments,
          rng: this.rng,
          tick: this.tickCount,
          simTimeSec: this.simTimeSec,
          isInShopZone: (u: SimUnit) => this.isHeroInShopZone(u),
          onMove: (u: SimUnit, x: number, z: number) => {
            u.attackTargetId = null;
            u.attackStructureId = null;
            setUnitPathTo(this.map, u, x, z);
          },
          onAttackUnit: (u: SimUnit, target: SimUnit) => {
            u.attackTargetId = target.id;
            u.attackStructureId = null;
          },
          onAttackStructure: (u: SimUnit, structureId: string) => {
            u.attackTargetId = null;
            u.attackStructureId = structureId;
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
              clearUnitPath(u);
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
              setUnitPathTo(this.map, u, gate.x, gate.z);
            }
          },
        };
        for (let i = 0; i < this.units.length; i++) {
          const u = this.units[i];
          if (u && u.isAi && u.isHero) stepTacticalAi(u, aiCtx);
        }
      }

      // 3. Hero combat actions (all heroes)
      this.tickCombatActions(SIM_DT);

      // 4. Motion, dashes, knockbacks & Hexgate travel
      tickUnitsMotion(
        execCtx,
        SIM_DT,
        this.travelPhase === 'channeling' || this.travelPhase === 'flying',
        (hero, dt) => this.integrateTravel(hero, dt),
        (hero) => this.checkPlayerGateArrival(hero),
      );

      // 5. Projectiles, delayed AOEs & persistent zones
      tickProjectilesStep(execCtx, this.projectiles, SIM_DT);
      tickDelayedAoesStep(execCtx, SIM_DT);
      tickZonesStep(execCtx, SIM_DT);

      // 6. Cleanup dead minions & recompute stats (incl. augment statMods)
      for (let i = this.units.length - 1; i >= 0; i--) {
        const u = this.units[i];
        if (!u) continue;
        if (u.isMinion && !u.alive) {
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
      }
    }

    // 7. Vision update (immediate for teleports/structures/mode changes; throttled 6Hz for routine motion)
    if (
      this.visionForceNow ||
      (this.visionDirty && !this.aiAllHeroes && this.tickCount % 5 === 0)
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

  private spawnMinion(team: TeamId, kind: MinionKind, x: number, z: number): SimUnit {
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
      attackTargetId: null,
      attackStructureId: null,
      attackMoveTarget: null,
      attackPhase: 'idle',
      attackTimer: 0,
      attackCooldown: 0,
      attackFired: false,
      castState: null,
      dashState: null,
      knockbackState: null,
      travelPhase: 'none',
      respawnTimer: 0,
    };
    this.units.push(u);
    this.unitsById.set(id, u);
    return u;
  }

  private hitStructure(attacker: SimUnit, structureId: string, rawDamage: number): void {
    const st = this.structures.getState(structureId);
    if (!st || !this.structures.isVulnerable(structureId)) return;
    if (attacker.stats.attackRange <= 3.5) {
      const rx = st.def.x - attacker.x;
      const rz = st.def.z - attacker.z;
      const len = Math.hypot(rx, rz) || 1;
      const dx = rx / len;
      const dz = rz / len;
      const stY = this.map.getHeightAt(st.def.x, st.def.z);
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
        targetX: st.def.x - dx * st.def.radius,
        targetY: stY + 1.05,
        targetZ: st.def.z - dz * st.def.radius,
      });
    }
    const overloadAmp = this.simTimeSec >= this.mode.overloadStartSec ? OVERLOAD_STRUCT_AMP : 1.0;
    const res = this.structures.applyDamage(structureId, rawDamage, this.units, overloadAmp);
    if (res.destroyed) {
      this.pendingEvents.push({
        kind: 'structureDestroyed',
        tick: this.tickCount,
        structureId: st.def.id,
        team: st.def.team,
        isNexus: res.isNexus,
        x: st.def.x,
        y: this.map.getHeightAt(st.def.x, st.def.z),
        z: st.def.z,
      });
      for (const u of this.units) {
        if (u.isHero && u.team === attacker.team && u.economy) {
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
      attackTargetId: null,
      attackStructureId: null,
      attackMoveTarget: null,
      attackPhase: 'idle',
      attackTimer: 0,
      attackCooldown: 0,
      attackFired: false,
      castState: null,
      dashState: null,
      knockbackState: null,
      travelPhase: 'none',
      respawnTimer: 0,
    };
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
    clearUnitPath(u);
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

  private useActiveItemForUnit(u: SimUnit, activeIdx: number, tx: number, tz: number): void {
    const eco = u.economy;
    if (!eco || !u.alive || u.modifiers.hasFlag('stasis')) return;
    const activeSlots = eco.getActiveSlotIndices();
    const slotIdx = activeSlots[activeIdx];
    const entry = slotIdx !== undefined ? eco.slots[slotIdx] : undefined;
    if (!entry?.item.active || entry.cooldownRemaining > 0) return;
    executeAbilityPrimitives(this.makeExecCtx(), u, entry.item.active, tx, tz);
    entry.cooldownRemaining =
      entry.item.active.cooldownSec * computeCooldownScale(u.stats.cooldownHaste);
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
        if (!hero.alive || this.travelPhase === 'flying' || hero.dashState || hero.knockbackState)
          continue;
        this.cancelPendingOrChannel();
        hero.attackTargetId = null;
        hero.attackStructureId = null;
        hero.attackMoveTarget = null;
        hero.castState = null;
        if (hero.attackPhase === 'backswing') {
          hero.attackPhase = 'idle';
          hero.attackTimer = 0;
        }
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : hero.x;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : hero.z;
        setUnitPathTo(this.map, hero, tx, tz);
      } else if (cmd.kind === 'stop') {
        if (this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        clearUnitPath(hero);
        hero.attackTargetId = null;
        hero.attackStructureId = null;
        hero.attackMoveTarget = null;
        hero.attackPhase = 'idle';
        hero.castState = null;
      } else if (cmd.kind === 'attackUnit') {
        if (!hero.alive || this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        const tid = typeof cmd.payload.targetId === 'number' ? cmd.payload.targetId : -1;
        const target = this.unitsById.get(tid);
        if (target && target.alive && target.team !== hero.team) {
          hero.attackTargetId = target.id;
          hero.attackStructureId = null;
          hero.attackMoveTarget = null;
        }
      } else if (cmd.kind === 'attackStructure') {
        if (!hero.alive || this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        const sid = typeof cmd.payload.structureId === 'string' ? cmd.payload.structureId : '';
        const st = this.structures.getState(sid);
        if (st && st.alive && st.def.team !== hero.team && st.vulnerable) {
          hero.attackTargetId = null;
          hero.attackStructureId = sid;
          hero.attackMoveTarget = null;
        }
      } else if (cmd.kind === 'attackMove') {
        if (!hero.alive || this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : hero.x;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : hero.z;
        const nearClick = this.findNearestEnemyToPoint(hero.team, tx, tz, 4.8);
        if (nearClick) {
          hero.attackTargetId = nearClick.id;
          hero.attackStructureId = null;
          hero.attackMoveTarget = null;
        } else {
          let nearStructId: string | null = null;
          let nearStructDist = 5.0;
          for (const st of this.structures.getAllStates()) {
            if (!st.alive || !st.vulnerable || st.def.team === hero.team) continue;
            const sd = Math.hypot(st.def.x - tx, st.def.z - tz) - st.def.radius;
            if (sd <= nearStructDist) {
              nearStructDist = sd;
              nearStructId = st.def.id;
            }
          }
          if (nearStructId) {
            hero.attackTargetId = null;
            hero.attackStructureId = nearStructId;
            hero.attackMoveTarget = null;
          } else {
            hero.attackMoveTarget = { x: tx, z: tz };
            hero.attackStructureId = null;
            hero.attackTargetId =
              this.findNearestEnemy(hero, hero.stats.attackRange + 8)?.id ?? null;
            if (!hero.attackTargetId) setUnitPathTo(this.map, hero, tx, tz);
          }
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
        hero.dashState = null;
        hero.knockbackState = null;
        hero.castState = null;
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
        clearUnitPath(hero);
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
        hero.attackTargetId = null;
        hero.attackStructureId = null;
        hero.attackMoveTarget = null;
        hero.castState = null;
        if (Math.hypot(hero.x - gate.x, hero.z - gate.z) <= gate.interactRadius) {
          this.startGateChannel(gate);
        } else {
          this.pendingGateId = gate.id;
          setUnitPathTo(this.map, hero, gate.x, gate.z);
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
      victim.castState = null;
      victim.dashState = null;
      victim.knockbackState = null;
      clearUnitPath(victim);
      if (this.matchLoop && killer && killer.team !== victim.team && killer.economy) {
        killer.economy.gold += 300;
        if (killer.economy.addXp(180)) this.emitLevelUp(killer);
      }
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

  private tickCombatActions(dt: number): void {
    const execCtx = this.makeExecCtx();
    for (let i = 0; i < this.units.length; i++) {
      const hero = this.units[i];
      if (!hero || !hero.isHero || !hero.alive) continue;

      if (hero.castState) {
        hero.castState.remainingSec -= dt;
        if (hero.castState.remainingSec <= 0) {
          const cs = hero.castState;
          hero.castState = null;
          executeAbilityPrimitives(execCtx, hero, cs.ability, cs.targetX, cs.targetZ);
          hero.abilityCooldowns.set(
            cs.ability.slot,
            cs.ability.cooldownSec * computeCooldownScale(hero.stats.cooldownHaste),
          );
        }
        continue;
      }

      if (hero.attackPhase === 'windup') {
        hero.attackTimer -= dt;
        if (hero.attackTimer <= 0) {
          const target =
            hero.attackTargetId !== null ? this.unitsById.get(hero.attackTargetId) : undefined;
          if (target && target.alive && !hero.attackFired) {
            hero.attackFired = true;
            this.fireUnitAttack(hero, target);
          } else if (hero.attackStructureId && !hero.attackFired) {
            hero.attackFired = true;
            this.hitStructure(hero, hero.attackStructureId, hero.stats.attackDamage);
          }
          hero.attackPhase = 'backswing';
          hero.attackTimer = hero.archetype.attackBackswingSec;
        }
        continue;
      }

      if (hero.attackPhase === 'backswing') {
        hero.attackTimer -= dt;
        if (hero.attackTimer <= 0) hero.attackPhase = 'idle';
        else continue;
      }

      if (
        hero.attackMoveTarget &&
        hero.attackTargetId === null &&
        hero.attackStructureId === null
      ) {
        const near = this.findNearestEnemy(hero, hero.stats.attackRange + 8);
        if (near) {
          hero.attackTargetId = near.id;
        } else {
          for (const st of this.structures.getAllStates()) {
            if (!st.alive || !st.vulnerable || st.def.team === hero.team) continue;
            if (
              Math.hypot(st.def.x - hero.x, st.def.z - hero.z) <=
              hero.stats.attackRange + st.def.radius + 5
            ) {
              hero.attackStructureId = st.def.id;
              break;
            }
          }
        }
      }

      const cannotAttack =
        hero.modifiers.hasFlag('stun') ||
        hero.modifiers.hasFlag('disarm') ||
        hero.modifiers.hasFlag('airborne') ||
        hero.modifiers.hasFlag('stasis');

      if (hero.attackStructureId) {
        const st = this.structures.getState(hero.attackStructureId);
        if (!st || !st.alive || !st.vulnerable) {
          hero.attackStructureId = null;
          continue;
        }
        if (
          Math.hypot(st.def.x - hero.x, st.def.z - hero.z) <=
          hero.stats.attackRange + st.def.radius
        ) {
          clearUnitPath(hero);
          hero.yaw = Math.atan2(st.def.x - hero.x, st.def.z - hero.z);
          if (hero.attackCooldown <= 0 && !cannotAttack) {
            hero.attackPhase = 'windup';
            hero.attackTimer = hero.archetype.attackWindupSec;
            hero.attackFired = false;
            hero.attackCooldown = 1 / Math.max(0.25, hero.stats.attackSpeed);
          }
        } else if (hero.waypoints.length === 0) {
          setUnitPathTo(this.map, hero, st.def.x, st.def.z);
        }
        continue;
      }

      if (hero.attackTargetId !== null) {
        const target = this.unitsById.get(hero.attackTargetId);
        if (!target || !target.alive || target.team === hero.team) {
          hero.attackTargetId = null;
          if (hero.attackMoveTarget)
            setUnitPathTo(this.map, hero, hero.attackMoveTarget.x, hero.attackMoveTarget.z);
          continue;
        }
        if (
          Math.hypot(target.x - hero.x, target.z - hero.z) <=
          hero.stats.attackRange + target.radius
        ) {
          clearUnitPath(hero);
          hero.yaw = Math.atan2(target.x - hero.x, target.z - hero.z);
          if (hero.attackCooldown <= 0 && !cannotAttack) {
            hero.attackPhase = 'windup';
            hero.attackTimer = hero.archetype.attackWindupSec;
            hero.attackFired = false;
            hero.attackCooldown = 1 / Math.max(0.25, hero.stats.attackSpeed);
          }
        } else if (hero.waypoints.length === 0) {
          setUnitPathTo(this.map, hero, target.x, target.z);
        }
      }
    }
  }

  private fireUnitAttack(source: SimUnit, target: SimUnit): void {
    if (source.isHero) {
      applyCombatExposureReveal(source, this.map, (tid, def, sid) =>
        this.applyModifierToUnit(tid, def, sid),
      );
    }
    const shieldMult =
      this.matchLoop && source.economy ? source.economy.getBonusVsShieldMultiplier() : 1.0;
    if (source.stats.attackRange > 3.5 && source.archetype.projectileSpeed > 0) {
      this.spawnProjectile({
        sourceId: source.id,
        team: source.team,
        abilityId: 'auto_attack',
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

  private findNearestEnemyToPoint(
    team: TeamId,
    px: number,
    pz: number,
    maxRadius: number,
  ): SimUnit | null {
    let best: SimUnit | null = null;
    let bestScore = maxRadius;
    for (const u of this.units) {
      if (!u.alive || u.team === team) continue;
      const d = Math.hypot(u.x - px, u.z - pz);
      if (d > maxRadius) continue;
      const score = u.isHero ? d - 0.6 : d;
      if (score < bestScore) {
        bestScore = score;
        best = u;
      }
    }
    return best;
  }

  private findNearestEnemy(source: SimUnit, maxRange: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestDist = maxRange;
    for (const u of this.units) {
      if (!u.alive || u.team === source.team) continue;
      const d = Math.hypot(u.x - source.x, u.z - source.z);
      if (d <= bestDist) {
        bestDist = d;
        best = u;
      }
    }
    return best;
  }

  private checkPlayerGateArrival(hero: SimUnit): void {
    if (!this.pendingGateId) return;
    const gate = this.map.blueprint.fastTravelGates.find((g) => g.id === this.pendingGateId);
    if (gate && Math.hypot(hero.x - gate.x, hero.z - gate.z) <= gate.interactRadius + 0.25) {
      this.pendingGateId = null;
      clearUnitPath(hero);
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
    this.observerScratch.length = 0;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u || !u.alive || u.team !== this.activeTeam) continue;
      this.observerScratch.push({
        x: u.x,
        z: u.z,
        radius: u.isHero ? HERO_VISION_RADIUS : 11.0,
        eyeHeight: u.isHero ? 1.2 : 0.9,
        targetHeight: 0.35,
        maxElevationGain: VISION_MAX_ELEVATION_GAIN,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      });
    }
    for (const st of this.structures.getAllStates()) {
      if (st.def.team !== this.activeTeam || !st.alive) continue;
      this.observerScratch.push({
        x: st.def.x,
        z: st.def.z,
        radius: st.def.visionRadius,
        eyeHeight: 2.2,
        targetHeight: 0.35,
        maxElevationGain: VISION_MAX_ELEVATION_GAIN,
        elevationBlend: 0.25,
        tacticalDownhill: true,
      });
    }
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
      projectiles: this.projectiles,
      delayedAoes: this.delayedAoes,
      zones: this.zones,
    });
  }

  public getSnapshot(): SimWorldSnapshot {
    const hero = this.getPlayer();
    const inShopZone = this.isHeroInShopZone(hero);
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
      projectiles: this.projectiles,
      delayedAoes: this.delayedAoes,
      zones: this.zones,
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
