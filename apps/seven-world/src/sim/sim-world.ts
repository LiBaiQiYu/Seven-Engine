import { SeededRandom } from '@ure/math';
import type { ViewshedObserver } from '@ure/terrain';
import {
  type AbilityDef,
  type AbilitySlot,
  type ModifierDef,
  TEST_DUMMY_ARCHETYPE,
  TEST_SANDBOX_ABILITIES,
  TEST_VANGUARD_ARCHETYPE,
  WALL_SLAM_STUN_DEBUFF,
} from '../data/combat-defs';
import { ARAM_3V3_MODE, type GameModeConfig, type SimCommand, type TeamId } from '../data/game-mode';
import { MINION_ARCHETYPES, TIDAL_BLESSING_BUFF, type MinionKind } from '../data/items-defs';
import type { FastTravelDestDef, FastTravelGateDef } from '../data/map-blueprint';
import { type CombatEvent, resolveDamage } from './combat-resolver';
import { EconomySystem } from './economy-system';
import {
  HERO_VISION_RADIUS,
  type HeroTravelPhase,
  type M0GateState,
  SIM_DT,
  SIM_HZ,
  VISION_MAX_ELEVATION_GAIN,
} from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import { MINION_BOUNTY_GOLD, MINION_BOUNTY_XP, MinionWaveSystem } from './minion-wave-system';
import { ObjectiveSystem } from './objective-system';
import { Fnv1aHasher, distToSegmentSq, resolveDashEndpoint, wrapAngle } from './sim-geometry';
import type {
  AbilitySlotSnapshot,
  M2StructureState,
  MatchState,
  SimDelayedAoe,
  SimDelayedAoeSnapshot,
  SimProjectile,
  SimProjectileSnapshot,
  SimUnit,
  SimUnitSnapshot,
  SimWorldSnapshot,
} from './sim-types';
import { StructureSystem } from './structure-system';
import {
  ModifierContainer,
  computeCooldownScale,
  computeEffectiveStats,
} from './stats-and-modifiers';

export { SIM_DT, SIM_HZ };
export type {
  AbilitySlotSnapshot,
  M2StructureState,
  MatchState,
  SimDelayedAoeSnapshot,
  SimProjectileSnapshot,
  SimUnitSnapshot,
  SimWorldSnapshot,
};

export interface SimWorldOptions {
  readonly matchLoop?: boolean | undefined;
  readonly mode?: GameModeConfig | undefined;
}

const PLAYER_UNIT_ID = 1;
const DUMMY_RESPAWN_SEC = 4.0;
const OVERLOAD_STRUCT_AMP = 1.35;
const DUMMY_ANCHORS: readonly { id: number; x: number; z: number; autoShield: number }[] = [
  { id: 101, x: -18, z: -2.8, autoShield: 0 },
  { id: 102, x: -6, z: 0.5, autoShield: 0 },
  { id: 103, x: -28, z: 3.5, autoShield: 220 },
];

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

/** 30Hz deterministic Seven World M1/M2 simulation kernel (zero DOM / zero renderer deps). */
export class SimWorld {
  public readonly map: CompiledMap;
  public readonly rng: SeededRandom;
  public readonly mode: GameModeConfig;
  public readonly matchLoop: boolean;
  public readonly structures: StructureSystem;
  public readonly minions: MinionWaveSystem;
  public readonly objectives: ObjectiveSystem;
  public readonly economy: EconomySystem;

  private tickCount = 0;
  private simTimeSec = 0;
  private activeTeam: TeamId = 'blue';
  private matchState: MatchState = 'playing';
  private minionsEnabled = true;
  private readonly initialSeed: number;
  private readonly commandQueue: SimCommand[] = [];
  private readonly observerScratch: ViewshedObserver[] = [];
  private readonly units: SimUnit[] = [];
  private readonly unitsById = new Map<number, SimUnit>();
  private readonly abilitiesBySlot = new Map<AbilitySlot, AbilityDef>();
  private readonly abilityCooldowns = new Map<AbilitySlot, number>();
  private readonly projectiles: SimProjectile[] = [];
  private readonly delayedAoes: SimDelayedAoe[] = [];
  private readonly pendingEvents: CombatEvent[] = [];
  private nextProjectileId = 1;
  private nextAoeId = 1;
  private nextMinionId = 1000;
  private visionVersion = 1;
  private visionDirty = true;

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
    this.structures = new StructureSystem(map);
    this.minions = new MinionWaveSystem(map);
    this.objectives = new ObjectiveSystem(map.blueprint.objectiveAnchors);
    this.economy = new EconomySystem(this.mode);

    for (const ab of TEST_SANDBOX_ABILITIES) {
      this.abilitiesBySlot.set(ab.slot, ab);
      this.abilityCooldowns.set(ab.slot, 0);
    }

    this.initEntities(initialTeam);
    this.updateVision();
  }

  private initEntities(team: TeamId): void {
    this.units.length = 0;
    this.unitsById.clear();
    this.projectiles.length = 0;
    this.delayedAoes.length = 0;
    this.pendingEvents.length = 0;
    this.nextProjectileId = 1;
    this.nextAoeId = 1;
    this.nextMinionId = 1000;
    this.cancelPendingOrChannel(false);

    const player = this.createPlayerUnit(team);
    this.units.push(player);
    this.unitsById.set(player.id, player);
    this.placeUnitAtTeamSpawn(player, team);

    if (!this.matchLoop) {
      const enemyTeam: TeamId = team === 'blue' ? 'red' : 'blue';
      for (const anchor of DUMMY_ANCHORS) {
        const dummy = this.createDummyUnit(anchor.id, enemyTeam, anchor.x, anchor.z, anchor.autoShield);
        this.units.push(dummy);
        this.unitsById.set(dummy.id, dummy);
      }
    }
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
    this.economy.reset();
    for (const ab of TEST_SANDBOX_ABILITIES) {
      this.abilityCooldowns.set(ab.slot, 0);
    }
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
    const res = target.modifiers.applyModifier(def, sourceId, target.stats.tenacity, this.simTimeSec);
    if (res.applied) {
      this.pendingEvents.push({
        kind: 'ccApplied',
        tick: this.tickCount,
        targetId: target.id,
        modifierId: def.id,
        label: def.label,
        durationSec: res.durationSec,
        drMultiplier: res.drMultiplier,
        x: target.x,
        y: target.y,
        z: target.z,
      });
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

  public isHeroInShopZone(): boolean {
    const hero = this.getPlayer();
    const shop = this.map.blueprint.shopZones.find((sz) => sz.team === this.activeTeam);
    return shop ? Math.hypot(hero.x - shop.x, hero.z - shop.z) <= shop.radius : false;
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
      // 2. Timers, economy, waves, objectives, and structures
      this.tickTimers(SIM_DT);
      if (this.matchLoop) {
        const hero = this.getPlayer();
        const leveled = this.economy.tick(SIM_DT, true);
        if (leveled) this.emitLevelUp(hero);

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

        const runeCap = this.objectives.tick(SIM_DT, this.rng, this.units);
        if (runeCap) {
          this.pendingEvents.push({
            kind: 'runeCaptured',
            tick: this.tickCount,
            team: runeCap.team,
            anchorId: runeCap.anchorId,
            x: runeCap.x,
            y: this.map.getHeightAt(runeCap.x, runeCap.z),
            z: runeCap.z,
          });
          if (runeCap.team === hero.team) {
            this.economy.gold += runeCap.gold;
            this.economy.openAirdropWindow();
            if (this.economy.addXp(runeCap.xp)) this.emitLevelUp(hero);
            this.applyModifierToUnit(hero.id, TIDAL_BLESSING_BUFF, hero.id);
          }
        }
      }

      // 3. Hero combat actions
      this.tickCombatActions(SIM_DT);

      // 4. Motion, dashes, knockbacks & Hexgate travel
      this.tickMotionAndTravel(SIM_DT);

      // 5. Projectiles & delayed AOEs
      this.tickProjectiles(SIM_DT);
      this.tickDelayedAoes(SIM_DT);

      // 6. Cleanup dead minions & recompute stats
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
          u.isPlayer && this.matchLoop
            ? this.economy.buildEffectiveBaseStats(u.archetype.baseStats)
            : u.archetype.baseStats;
        u.stats = computeEffectiveStats(base, u.modifiers.modifiers, riverFactor);
        if (u.hp > u.stats.maxHp) u.hp = u.stats.maxHp;

        // Fountain regen for player hero inside own spawn zone.
        if (u.isPlayer && u.alive && this.matchLoop) {
          const sp = this.map.blueprint.spawnZones.find((z) => z.team === u.team);
          if (sp && Math.hypot(u.x - sp.x, u.z - sp.z) <= sp.radius && u.hp < u.stats.maxHp) {
            u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.maxHp * 0.18 * SIM_DT);
          }
        }
      }
    }

    // 7. Vision update
    if (this.visionDirty) {
      this.updateVision();
    }

    this.tickCount++;
    this.simTimeSec = this.tickCount * SIM_DT;
    return this.getSnapshot();
  }

  private emitLevelUp(hero: SimUnit): void {
    hero.hp = Math.min(hero.hp + 92, this.economy.buildEffectiveBaseStats(hero.archetype.baseStats).maxHp);
    this.pendingEvents.push({
      kind: 'levelUp',
      tick: this.tickCount,
      unitId: hero.id,
      level: this.economy.level,
      x: hero.x,
      y: hero.y,
      z: hero.z,
    });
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
    if (!this.structures.isVulnerable(structureId)) return;
    const overloadAmp = this.simTimeSec >= this.mode.overloadStartSec ? OVERLOAD_STRUCT_AMP : 1.0;
    const res = this.structures.applyDamage(structureId, rawDamage, this.units, overloadAmp);
    if (res.destroyed) {
      const st = this.structures.getState(structureId);
      if (st) {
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
        if (attacker.team === this.activeTeam) {
          this.economy.gold += res.goldBounty;
          this.economy.openAirdropWindow();
        }
        if (res.isNexus) {
          this.matchState = st.def.team === 'red' ? 'blue-victory' : 'red-victory';
        }
      }
      this.visionDirty = true;
    }
  }

  private createPlayerUnit(team: TeamId): SimUnit {
    const arch = TEST_VANGUARD_ARCHETYPE;
    const base = this.matchLoop ? this.economy.buildEffectiveBaseStats(arch.baseStats) : arch.baseStats;
    return {
      id: PLAYER_UNIT_ID,
      archetype: arch,
      team,
      isPlayer: true,
      isDummy: false,
      isMinion: false,
      anchorX: 0,
      anchorZ: 0,
      autoShieldAmount: 0,
      autoShieldTimer: 0,
      alive: true,
      x: -137,
      y: 2.4,
      z: 0,
      prevX: -137,
      prevY: 2.4,
      prevZ: 0,
      yaw: Math.PI * 0.5,
      prevYaw: Math.PI * 0.5,
      radius: arch.radius,
      hp: base.maxHp,
      stats: { ...base },
      modifiers: new ModifierContainer(),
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

  private createDummyUnit(id: number, team: TeamId, x: number, z: number, autoShieldAmount: number): SimUnit {
    const arch = TEST_DUMMY_ARCHETYPE;
    const y = this.map.getHeightAt(x, z);
    const modifiers = new ModifierContainer();
    if (autoShieldAmount > 0) {
      modifiers.applyShield(`dummy_shield_${id}`, autoShieldAmount, 8.0);
    }
    return {
      id,
      archetype: arch,
      team,
      isPlayer: false,
      isDummy: true,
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
      yaw: -Math.PI * 0.5,
      prevYaw: -Math.PI * 0.5,
      radius: arch.radius,
      hp: arch.baseStats.maxHp,
      stats: { ...arch.baseStats },
      modifiers,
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

  private placeUnitAtTeamSpawn(u: SimUnit, team: TeamId): void {
    const sp = this.map.blueprint.spawnZones.find((z) => z.team === team);
    u.x = sp ? sp.x : team === 'blue' ? -137.0 : 137.0;
    u.z = sp ? sp.z : 0;
    u.y = this.map.getHeightAt(u.x, u.z);
    u.prevX = u.x;
    u.prevY = u.y;
    u.prevZ = u.z;
    u.yaw = team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5;
    u.prevYaw = u.yaw;
    this.clearPath(u);
    this.visionDirty = true;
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
      this.pendingEvents.push({ kind: 'respawn', tick: this.tickCount, unitId: u.id, x: u.x, y: u.y, z: u.z });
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
        this.economy.sellItem(slotIndex, this.economy.canShopNow(this.isHeroInShopZone(), hero.alive));
        continue;
      }
      if (cmd.kind === 'toggleWaveMode') {
        this.minionsEnabled = !this.minionsEnabled;
        continue;
      }
      if (cmd.kind === 'useItem') {
        const activeIdx = typeof cmd.payload.activeIndex === 'number' ? cmd.payload.activeIndex : 0;
        const activeSlots = this.economy.getActiveSlotIndices();
        const slotIdx = activeSlots[activeIdx];
        const entry = slotIdx !== undefined ? this.economy.slots[slotIdx] : undefined;
        if (!entry?.item.active || entry.cooldownRemaining > 0 || !hero.alive) continue;
        const tx = typeof cmd.payload.targetX === 'number' ? cmd.payload.targetX : hero.x + Math.sin(hero.yaw) * 6;
        const tz = typeof cmd.payload.targetZ === 'number' ? cmd.payload.targetZ : hero.z + Math.cos(hero.yaw) * 6;
        this.executeAbility(hero, entry.item.active, tx, tz);
        entry.cooldownRemaining = entry.item.active.cooldownSec * computeCooldownScale(hero.stats.cooldownHaste);
        continue;
      }
      if (cmd.kind === 'move') {
        if (!hero.alive || this.travelPhase === 'flying' || hero.dashState || hero.knockbackState) continue;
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
        this.setPathTo(hero, tx, tz);
      } else if (cmd.kind === 'stop') {
        if (this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        this.clearPath(hero);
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
        hero.attackMoveTarget = { x: tx, z: tz };
        hero.attackStructureId = null;
        hero.attackTargetId = this.findNearestEnemy(hero, hero.stats.attackRange + 8)?.id ?? null;
        if (!hero.attackTargetId) this.setPathTo(hero, tx, tz);
      } else if (cmd.kind === 'castAbility') {
        const slot = cmd.payload.slot as AbilitySlot | undefined;
        if (!slot) continue;
        const tx = typeof cmd.payload.targetX === 'number' ? cmd.payload.targetX : hero.x + Math.sin(hero.yaw) * 6;
        const tz = typeof cmd.payload.targetZ === 'number' ? cmd.payload.targetZ : hero.z + Math.cos(hero.yaw) * 6;
        const tid = typeof cmd.payload.targetId === 'number' ? cmd.payload.targetId : null;
        this.tryCastAbility(hero, slot, tx, tz, tid);
      } else if (cmd.kind === 'resetDummies') {
        this.resetAllDummies();
      } else if (cmd.kind === 'toggleStructure') {
        const id = typeof cmd.payload.id === 'string' ? cmd.payload.id : '';
        this.structures.toggleStructure(id);
        this.visionDirty = true;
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
        this.clearPath(hero);
        this.visionDirty = true;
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
        const dist = Math.hypot(hero.x - gate.x, hero.z - gate.z);
        if (dist <= gate.interactRadius) {
          this.startGateChannel(gate);
        } else {
          this.pendingGateId = gate.id;
          this.setPathTo(hero, gate.x, gate.z);
        }
      }
    }
  }

  private setPathTo(u: SimUnit, tx: number, tz: number): void {
    const res = this.map.pathfinder.findPath(u.x, u.z, tx, tz, {
      smooth: true,
      snapBlockedEndpoints: true,
      maxSnapCells: 20,
    });
    if (res.found && res.waypoints.length > 0) {
      u.waypoints = [...res.waypoints];
      u.waypointIndex = 0;
      const last = res.waypoints[res.waypoints.length - 1];
      u.targetX = last?.x ?? tx;
      u.targetZ = last?.z ?? tz;
    }
  }

  private clearPath(u: SimUnit): void {
    u.waypoints = [];
    u.waypointIndex = 0;
    u.targetX = null;
    u.targetZ = null;
  }

  private tryCastAbility(
    caster: SimUnit,
    slot: AbilitySlot,
    targetX: number,
    targetZ: number,
    targetId: number | null,
  ): void {
    const ability = this.abilitiesBySlot.get(slot);
    if (!ability || !caster.alive || this.travelPhase === 'flying') return;
    if ((this.abilityCooldowns.get(slot) ?? 0) > 0) return;

    const isStrongCleanse = ability.primitives.some((p) => p.kind === 'dispel' && p.tier === 'strong');
    if (
      !isStrongCleanse &&
      (caster.modifiers.hasFlag('stun') ||
        caster.modifiers.hasFlag('airborne') ||
        caster.modifiers.hasFlag('silence') ||
        caster.modifiers.hasFlag('stasis'))
    ) {
      return;
    }

    if (caster.attackPhase === 'backswing') {
      caster.attackPhase = 'idle';
      caster.attackTimer = 0;
    }
    this.cancelPendingOrChannel();

    const dx = targetX - caster.x;
    const dz = targetZ - caster.z;
    if (Math.hypot(dx, dz) > 1e-3) caster.yaw = Math.atan2(dx, dz);

    if (ability.castType === 'instant' || ability.windupSec <= 0) {
      this.executeAbility(caster, ability, targetX, targetZ);
      this.abilityCooldowns.set(slot, ability.cooldownSec * computeCooldownScale(caster.stats.cooldownHaste));
    } else {
      this.clearPath(caster);
      caster.attackTargetId = null;
      caster.attackStructureId = null;
      caster.castState = { ability, remainingSec: ability.windupSec, targetX, targetZ, targetId };
    }
  }

  private executeAbility(caster: SimUnit, ability: AbilityDef, targetX: number, targetZ: number): void {
    let dirX = targetX - caster.x;
    let dirZ = targetZ - caster.z;
    const dist = Math.hypot(dirX, dirZ);
    if (dist > 1e-4) {
      dirX /= dist;
      dirZ /= dist;
    } else {
      dirX = Math.sin(caster.yaw);
      dirZ = Math.cos(caster.yaw);
    }

    const shieldMult = this.matchLoop && caster.isPlayer ? this.economy.getBonusVsShieldMultiplier() : 1.0;

    for (const prim of ability.primitives) {
      if (prim.kind === 'projectile') {
        this.spawnProjectile({
          sourceId: caster.id,
          team: caster.team,
          abilityId: ability.id,
          isAutoAttack: false,
          x: caster.x + dirX * 0.6,
          z: caster.z + dirZ * 0.6,
          dirX,
          dirZ,
          speed: prim.speed,
          maxRange: prim.range,
          radius: prim.radius,
          heightLayer: prim.projectileHeight,
          damage: prim.damage,
          damageType: prim.damageType,
          onHitModifier: prim.onHitModifier,
          bonusVsShieldMultiplier: Math.max(prim.bonusVsShieldMultiplier ?? 1.0, shieldMult),
        });
      } else if (prim.kind === 'knockback') {
        const halfW = prim.width * 0.5;
        for (const u of this.units) {
          if (!u.alive || u.team === caster.team) continue;
          const rx = u.x - caster.x;
          const rz = u.z - caster.z;
          const projAlong = rx * dirX + rz * dirZ;
          const projPerp = Math.abs(rx * -dirZ + rz * dirX);
          if (projAlong >= -0.4 && projAlong <= prim.range + u.radius && projPerp <= halfW + u.radius) {
            const res = resolveDamage(
              {
                sourceUnitId: caster.id,
                targetUnitId: u.id,
                abilityOrItemId: ability.id,
                damageType: prim.damageType,
                rawAmount: prim.damage,
                sourceFlags: {
                  isAutoAttack: false,
                  isDot: false,
                  isDerivedAugment: false,
                  bonusVsShieldMultiplier: shieldMult,
                },
              },
              caster,
              u,
              this.rng,
              this.pendingEvents,
              { tick: this.tickCount },
            );
            if (res.killed) this.handleUnitKilled(caster, u);
            if (u.alive) {
              u.knockbackState = {
                sourceId: caster.id,
                abilityId: ability.id,
                dirX,
                dirZ,
                remainingDist: prim.pushDistance,
                speed: prim.pushSpeed,
                wallSlamDamage: prim.wallSlamDamage,
                wallSlamStunSec: prim.wallSlamStunSec,
              };
            }
          }
        }
      } else if (prim.kind === 'delayed-aoe') {
        const clamped = Math.min(dist, ability.range);
        const ax = ability.range > 0 ? caster.x + dirX * clamped : caster.x;
        const az = ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
        this.delayedAoes.push({
          id: this.nextAoeId++,
          sourceId: caster.id,
          team: caster.team,
          abilityId: ability.id,
          x: ax,
          y: this.map.getHeightAt(ax, az),
          z: az,
          radius: prim.radius,
          delaySec: prim.delaySec,
          remainingSec: prim.delaySec,
          damage: prim.damage,
          damageType: prim.damageType,
          onHitModifier: prim.onHitModifier,
        });
      } else if (prim.kind === 'dash') {
        const desired = dist > 0.5 ? Math.min(dist, prim.maxDistance) : prim.maxDistance;
        const end = resolveDashEndpoint(this.map, caster.x, caster.z, dirX, dirZ, desired, prim.canCrossCliff);
        if (end.dist > 0.2) {
          this.clearPath(caster);
          caster.dashState = {
            startX: caster.x,
            startZ: caster.z,
            targetX: end.x,
            targetZ: end.z,
            speed: prim.speed,
            elapsedSec: 0,
            durationSec: end.dist / prim.speed,
          };
          this.pendingEvents.push({
            kind: 'dash',
            tick: this.tickCount,
            unitId: caster.id,
            fromX: caster.x,
            fromZ: caster.z,
            toX: end.x,
            toZ: end.z,
          });
        }
      } else if (prim.kind === 'shield') {
        caster.modifiers.applyShield(prim.id, prim.amount, prim.durationSec);
        this.pendingEvents.push({
          kind: 'shield',
          tick: this.tickCount,
          targetId: caster.id,
          shieldId: prim.id,
          amount: prim.amount,
          x: caster.x,
          y: caster.y,
          z: caster.z,
        });
      } else if (prim.kind === 'heal') {
        const gained = Math.min(caster.stats.maxHp - caster.hp, prim.amount);
        caster.hp += gained;
        this.pendingEvents.push({
          kind: 'heal',
          tick: this.tickCount,
          targetId: caster.id,
          amount: Math.round(gained),
          x: caster.x,
          y: caster.y,
          z: caster.z,
        });
      } else if (prim.kind === 'dispel') {
        const removed = caster.modifiers.dispel(prim.tier);
        this.pendingEvents.push({
          kind: 'dispel',
          tick: this.tickCount,
          targetId: caster.id,
          tier: prim.tier,
          removedCount: removed.length,
          x: caster.x,
          y: caster.y,
          z: caster.z,
        });
      } else if (prim.kind === 'apply-self-modifier') {
        this.applyModifierToUnit(caster.id, prim.modifier, caster.id);
      }
    }
  }

  private handleUnitKilled(killer: SimUnit | null, victim: SimUnit): void {
    if (victim.isDummy) {
      victim.respawnTimer = DUMMY_RESPAWN_SEC;
      return;
    }
    if (victim.isPlayer) {
      victim.respawnTimer = Math.min(18, 4.5 + this.economy.level * 0.75);
      victim.attackTargetId = null;
      victim.attackStructureId = null;
      victim.castState = null;
      victim.dashState = null;
      victim.knockbackState = null;
      this.clearPath(victim);
      return;
    }
    if (victim.isMinion && this.matchLoop) {
      const hero = this.getPlayer();
      if (victim.team !== hero.team) {
        if (killer?.isPlayer) {
          this.economy.gold += MINION_BOUNTY_GOLD;
          if (this.economy.addXp(MINION_BOUNTY_XP)) this.emitLevelUp(hero);
        } else if (hero.alive && Math.hypot(hero.x - victim.x, hero.z - victim.z) <= this.mode.xpShareRadius) {
          this.economy.gold += MINION_BOUNTY_GOLD * this.mode.nonLastHitGoldRatio;
          if (this.economy.addXp(MINION_BOUNTY_XP * 0.8)) this.emitLevelUp(hero);
        }
      }
    }
  }

  private tickTimers(dt: number): void {
    for (const [slot, cd] of this.abilityCooldowns) {
      if (cd > 0) this.abilityCooldowns.set(slot, Math.max(0, cd - dt));
    }
    for (const u of this.units) {
      if (u.attackCooldown > 0) u.attackCooldown = Math.max(0, u.attackCooldown - dt);
      if (u.isPlayer && !u.alive) {
        u.respawnTimer -= dt;
        if (u.respawnTimer <= 0) {
          u.alive = true;
          u.modifiers.clearAll();
          this.placeUnitAtTeamSpawn(u, u.team);
          const base = this.matchLoop ? this.economy.buildEffectiveBaseStats(u.archetype.baseStats) : u.archetype.baseStats;
          u.hp = base.maxHp;
          this.pendingEvents.push({ kind: 'respawn', tick: this.tickCount, unitId: u.id, x: u.x, y: u.y, z: u.z });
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
            this.pendingEvents.push({ kind: 'respawn', tick: this.tickCount, unitId: u.id, x: u.x, y: u.y, z: u.z });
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
    const hero = this.getPlayer();
    if (!hero.alive) return;

    if (hero.castState) {
      hero.castState.remainingSec -= dt;
      if (hero.castState.remainingSec <= 0) {
        const cs = hero.castState;
        hero.castState = null;
        this.executeAbility(hero, cs.ability, cs.targetX, cs.targetZ);
        this.abilityCooldowns.set(cs.ability.slot, cs.ability.cooldownSec * computeCooldownScale(hero.stats.cooldownHaste));
      }
      return;
    }

    if (hero.attackPhase === 'windup') {
      hero.attackTimer -= dt;
      if (hero.attackTimer <= 0) {
        const target = hero.attackTargetId !== null ? this.unitsById.get(hero.attackTargetId) : undefined;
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
      return;
    }

    if (hero.attackPhase === 'backswing') {
      hero.attackTimer -= dt;
      if (hero.attackTimer <= 0) hero.attackPhase = 'idle';
      else return;
    }

    if (hero.attackMoveTarget && hero.attackTargetId === null && hero.attackStructureId === null) {
      const near = this.findNearestEnemy(hero, hero.stats.attackRange + 8);
      if (near) hero.attackTargetId = near.id;
    }

    if (hero.attackStructureId) {
      const st = this.structures.getState(hero.attackStructureId);
      if (!st || !st.alive || !st.vulnerable) {
        hero.attackStructureId = null;
        return;
      }
      const dist = Math.hypot(st.def.x - hero.x, st.def.z - hero.z);
      if (dist <= hero.stats.attackRange + st.def.radius) {
        this.clearPath(hero);
        hero.yaw = Math.atan2(st.def.x - hero.x, st.def.z - hero.z);
        if (hero.attackCooldown <= 0 && !hero.modifiers.hasFlag('stun') && !hero.modifiers.hasFlag('disarm')) {
          hero.attackPhase = 'windup';
          hero.attackTimer = hero.archetype.attackWindupSec;
          hero.attackFired = false;
          hero.attackCooldown = 1 / Math.max(0.25, hero.stats.attackSpeed);
        }
      } else if (hero.waypoints.length === 0) {
        this.setPathTo(hero, st.def.x, st.def.z);
      }
      return;
    }

    if (hero.attackTargetId !== null) {
      const target = this.unitsById.get(hero.attackTargetId);
      if (!target || !target.alive || target.team === hero.team) {
        hero.attackTargetId = null;
        if (hero.attackMoveTarget) this.setPathTo(hero, hero.attackMoveTarget.x, hero.attackMoveTarget.z);
        return;
      }
      const dist = Math.hypot(target.x - hero.x, target.z - hero.z);
      if (dist <= hero.stats.attackRange + target.radius) {
        this.clearPath(hero);
        hero.yaw = Math.atan2(target.x - hero.x, target.z - hero.z);
        if (
          hero.attackCooldown <= 0 &&
          !hero.modifiers.hasFlag('stun') &&
          !hero.modifiers.hasFlag('disarm') &&
          !hero.modifiers.hasFlag('airborne')
        ) {
          hero.attackPhase = 'windup';
          hero.attackTimer = hero.archetype.attackWindupSec;
          hero.attackFired = false;
          hero.attackCooldown = 1 / Math.max(0.25, hero.stats.attackSpeed);
        }
      } else if (hero.waypoints.length === 0) {
        this.setPathTo(hero, target.x, target.z);
      }
    }
  }

  private fireUnitAttack(source: SimUnit, target: SimUnit): void {
    const shieldMult = this.matchLoop && source.isPlayer ? this.economy.getBonusVsShieldMultiplier() : 1.0;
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
        { tick: this.tickCount },
      );
      if (source.isPlayer && target.isPlayer) {
        this.structures.notifyHeroAggro(source, target.team);
      }
      if (res.killed) this.handleUnitKilled(source, target);
    }
  }

  private tickMotionAndTravel(dt: number): void {
    for (let idx = 0; idx < this.units.length; idx++) {
      const u = this.units[idx];
      if (!u || !u.alive) continue;

      if (u.knockbackState) {
        const kb = u.knockbackState;
        const moveDist = Math.min(kb.remainingDist, kb.speed * dt);
        const subSteps = Math.max(1, Math.ceil(moveDist / 0.35));
        const stepDist = moveDist / subSteps;
        let hitWall = false;
        for (let i = 0; i < subSteps; i++) {
          const nx = u.x + kb.dirX * stepDist;
          const nz = u.z + kb.dirZ * stepDist;
          if (!this.map.isWalkable(nx, nz)) {
            hitWall = true;
            break;
          }
          u.x = nx;
          u.z = nz;
          u.y = this.map.getHeightAt(u.x, u.z);
          kb.remainingDist -= stepDist;
        }
        if (hitWall) {
          u.knockbackState = null;
          this.pendingEvents.push({
            kind: 'wallSlam',
            tick: this.tickCount,
            sourceId: kb.sourceId,
            targetId: u.id,
            x: u.x,
            y: u.y,
            z: u.z,
          });
          const src = this.unitsById.get(kb.sourceId) ?? null;
          const res = resolveDamage(
            {
              sourceUnitId: kb.sourceId,
              targetUnitId: u.id,
              abilityOrItemId: `${kb.abilityId}_wall_slam`,
              damageType: 'physical',
              rawAmount: kb.wallSlamDamage,
              sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: false },
            },
            src,
            u,
            this.rng,
            this.pendingEvents,
            { tick: this.tickCount },
          );
          if (u.alive) {
            this.applyModifierToUnit(u.id, { ...WALL_SLAM_STUN_DEBUFF, durationSec: kb.wallSlamStunSec }, kb.sourceId);
          } else if (res.killed) {
            this.handleUnitKilled(src, u);
          }
        } else if (kb.remainingDist <= 0.01) {
          u.knockbackState = null;
        }
        if (u.isPlayer) this.visionDirty = true;
        continue;
      }

      if (u.dashState) {
        const ds = u.dashState;
        ds.elapsedSec += dt;
        const t = ds.durationSec > 0 ? Math.min(1, ds.elapsedSec / ds.durationSec) : 1;
        u.x = ds.startX + (ds.targetX - ds.startX) * t;
        u.z = ds.startZ + (ds.targetZ - ds.startZ) * t;
        u.y = this.map.getHeightAt(u.x, u.z) + (t < 1 ? Math.sin(t * Math.PI) * 1.4 : 0);
        if (t >= 1) {
          u.dashState = null;
          u.y = this.map.getHeightAt(u.x, u.z);
        }
        if (u.isPlayer) this.visionDirty = true;
      }
    }

    const hero = this.getPlayer();
    if (!hero.alive) return;
    if (this.travelPhase === 'channeling' || this.travelPhase === 'flying') {
      this.integrateTravel(hero, dt);
      return;
    }
    if (
      hero.dashState ||
      hero.knockbackState ||
      hero.castState ||
      hero.modifiers.hasFlag('stun') ||
      hero.modifiers.hasFlag('root') ||
      hero.modifiers.hasFlag('airborne')
    ) {
      return;
    }

    let budget = hero.stats.moveSpeed * dt;
    while (budget > 1e-5 && hero.waypointIndex < hero.waypoints.length) {
      const wp = hero.waypoints[hero.waypointIndex];
      if (!wp) break;
      const dx = wp.x - hero.x;
      const dz = wp.z - hero.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 1e-4) {
        hero.waypointIndex++;
        continue;
      }
      hero.yaw = Math.atan2(dx, dz);
      if (dist <= budget) {
        if (this.map.isWalkable(wp.x, wp.z)) {
          hero.x = wp.x;
          hero.z = wp.z;
          this.visionDirty = true;
        }
        budget -= dist;
        hero.waypointIndex++;
      } else {
        const nx = hero.x + (dx / dist) * budget;
        const nz = hero.z + (dz / dist) * budget;
        if (this.map.isWalkable(nx, nz)) {
          hero.x = nx;
          hero.z = nz;
          this.visionDirty = true;
        } else {
          this.clearPath(hero);
        }
        budget = 0;
      }
    }
    if (hero.waypointIndex >= hero.waypoints.length && hero.waypoints.length > 0) this.clearPath(hero);
    hero.y = this.map.getHeightAt(hero.x, hero.z);

    if (this.pendingGateId) {
      const gate = this.map.blueprint.fastTravelGates.find((g) => g.id === this.pendingGateId);
      if (gate && Math.hypot(hero.x - gate.x, hero.z - gate.z) <= gate.interactRadius + 0.25) {
        this.pendingGateId = null;
        this.clearPath(hero);
        this.startGateChannel(gate);
      }
    }
  }

  private tickProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p) continue;
      p.prevX = p.x;
      p.prevZ = p.z;
      if (p.targetUnitId !== null) {
        const target = this.unitsById.get(p.targetUnitId);
        if (!target || !target.alive) {
          this.projectiles.splice(i, 1);
          continue;
        }
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const len = Math.hypot(dx, dz) || 1;
        p.dirX = dx / len;
        p.dirZ = dz / len;
      }
      const stepDist = p.speed * dt;
      p.x += p.dirX * stepDist;
      p.z += p.dirZ * stepDist;
      p.y = this.map.getHeightAt(p.x, p.z) + (p.heightLayer === 'air' ? 1.5 : 0.9);
      p.traveled += stepDist;

      if (p.heightLayer === 'ground' && !this.map.isWalkable(p.x, p.z)) {
        this.pendingEvents.push({
          kind: 'projectileHit',
          tick: this.tickCount,
          projectileId: p.id,
          abilityId: p.abilityId,
          targetId: null,
          hitWall: true,
          x: p.x,
          y: p.y,
          z: p.z,
        });
        this.projectiles.splice(i, 1);
        continue;
      }

      let hitTarget: SimUnit | null = null;
      for (let j = 0; j < this.units.length; j++) {
        const u = this.units[j];
        if (!u || !u.alive || u.team === p.team) continue;
        if (p.targetUnitId !== null && u.id !== p.targetUnitId) continue;
        const hitR = u.radius + p.radius;
        if (distToSegmentSq(u.x, u.z, p.prevX, p.prevZ, p.x, p.z) <= hitR * hitR) {
          hitTarget = u;
          break;
        }
      }
      if (hitTarget) {
        const src = p.sourceId > 0 ? (this.unitsById.get(p.sourceId) ?? null) : null;
        const res = resolveDamage(
          {
            sourceUnitId: p.sourceId,
            targetUnitId: hitTarget.id,
            abilityOrItemId: p.abilityId,
            damageType: p.damageType,
            rawAmount: p.damage,
            sourceFlags: {
              isAutoAttack: p.isAutoAttack,
              isDot: false,
              isDerivedAugment: false,
              bonusVsShieldMultiplier: p.bonusVsShieldMultiplier,
            },
          },
          src,
          hitTarget,
          this.rng,
          this.pendingEvents,
          { tick: this.tickCount },
        );
        if (!res.missed && hitTarget.alive && p.onHitModifier) {
          this.applyModifierToUnit(hitTarget.id, p.onHitModifier, p.sourceId);
        }
        if (res.killed) this.handleUnitKilled(src, hitTarget);
        this.pendingEvents.push({
          kind: 'projectileHit',
          tick: this.tickCount,
          projectileId: p.id,
          abilityId: p.abilityId,
          targetId: hitTarget.id,
          hitWall: false,
          x: hitTarget.x,
          y: hitTarget.y + 1.0,
          z: hitTarget.z,
        });
        this.projectiles.splice(i, 1);
        continue;
      }
      if (p.traveled >= p.maxRange) this.projectiles.splice(i, 1);
    }
  }

  private tickDelayedAoes(dt: number): void {
    for (let i = this.delayedAoes.length - 1; i >= 0; i--) {
      const aoe = this.delayedAoes[i];
      if (!aoe) continue;
      aoe.remainingSec -= dt;
      if (aoe.remainingSec <= 0) {
        this.pendingEvents.push({
          kind: 'aoeDetonate',
          tick: this.tickCount,
          abilityId: aoe.abilityId,
          radius: aoe.radius,
          x: aoe.x,
          y: aoe.y,
          z: aoe.z,
        });
        const src = this.unitsById.get(aoe.sourceId) ?? null;
        for (const u of this.units) {
          if (!u.alive || u.team === aoe.team) continue;
          if (Math.hypot(u.x - aoe.x, u.z - aoe.z) <= aoe.radius + u.radius) {
            const res = resolveDamage(
              {
                sourceUnitId: aoe.sourceId,
                targetUnitId: u.id,
                abilityOrItemId: aoe.abilityId,
                damageType: aoe.damageType,
                rawAmount: aoe.damage,
                sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: false },
              },
              src,
              u,
              this.rng,
              this.pendingEvents,
              { tick: this.tickCount },
            );
            if (u.alive && aoe.onHitModifier) this.applyModifierToUnit(u.id, aoe.onHitModifier, aoe.sourceId);
            if (res.killed) this.handleUnitKilled(src, u);
          }
        }
        this.delayedAoes.splice(i, 1);
      }
    }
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
    const hero = this.getPlayer();
    this.observerScratch.push({
      x: hero.x,
      z: hero.z,
      radius: HERO_VISION_RADIUS,
      eyeHeight: 1.2,
      targetHeight: 0.35,
      maxElevationGain: VISION_MAX_ELEVATION_GAIN,
      elevationBlend: 0.25,
      tacticalDownhill: true,
    });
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
    const h = new Fnv1aHasher();
    h.pushInt(this.tickCount);
    h.pushInt(this.rng.getState());
    h.pushFloat(this.economy.gold, 10);
    h.pushInt(this.economy.level);
    h.pushInt(this.minions.currentWaveCount);
    for (const u of this.units) {
      h.pushInt(u.id);
      h.pushInt(u.alive ? 1 : 0);
      h.pushFloat(u.x);
      h.pushFloat(u.y);
      h.pushFloat(u.z);
      h.pushFloat(u.hp, 10);
      h.pushFloat(u.modifiers.getShieldTotal(), 10);
      h.pushInt(u.modifiers.modifiers.length);
    }
    for (const st of this.structures.getAllStates()) {
      h.pushInt(st.alive ? 1 : 0);
      h.pushFloat(st.hp, 10);
    }
    for (const p of this.projectiles) {
      h.pushInt(p.id);
      h.pushFloat(p.x);
      h.pushFloat(p.z);
    }
    for (const a of this.delayedAoes) {
      h.pushInt(a.id);
      h.pushFloat(a.remainingSec);
    }
    return h.digest();
  }

  public getSnapshot(): SimWorldSnapshot {
    const hero = this.getPlayer();
    const sample = this.map.sampleAt(hero.x, hero.z);
    const brush = this.map.getBrushAt(hero.x, hero.z);
    const inShopZone = this.isHeroInShopZone();
    const structures: M2StructureState[] = this.structures.getAllStates().map((st) => ({
      def: st.def,
      alive: st.alive,
      vulnerable: st.vulnerable,
      hp: st.hp,
      maxHp: st.maxHp,
      targetUnitId: st.targetUnitId,
      backdoorActive: st.backdoorActive,
    }));
    const gates: M0GateState[] = this.map.blueprint.fastTravelGates.map((def) => {
      const activeDest = this.resolveGateDestination(def);
      return { def, activeDest, available: activeDest !== null };
    });
    const travelProgress =
      this.travelPhase === 'channeling' && this.travelGate
        ? Math.min(1, this.travelTimer / this.travelGate.channelSec)
        : this.travelPhase === 'flying' && this.travelGate
          ? Math.min(1, this.travelTimer / this.travelGate.flightSec)
          : 0;

    const unitSnaps: SimUnitSnapshot[] = this.units.map((u) => ({
      id: u.id,
      archetypeId: u.archetype.id,
      label: u.archetype.label,
      team: u.team,
      isPlayer: u.isPlayer,
      isDummy: u.isDummy,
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
      respawnRemaining: Math.max(0, u.respawnTimer),
    }));

    const projSnaps: SimProjectileSnapshot[] = this.projectiles.map((p) => ({
      id: p.id,
      sourceId: p.sourceId,
      team: p.team,
      abilityId: p.abilityId,
      x: p.x,
      y: p.y,
      z: p.z,
      prevX: p.prevX,
      prevZ: p.prevZ,
      radius: p.radius,
      heightLayer: p.heightLayer,
      isAutoAttack: p.isAutoAttack,
    }));

    const aoeSnaps: SimDelayedAoeSnapshot[] = this.delayedAoes.map((a) => ({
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

    const abilitySnaps: AbilitySlotSnapshot[] = TEST_SANDBOX_ABILITIES.map((ab) => ({
      slot: ab.slot,
      id: ab.id,
      label: ab.label,
      cooldownRemaining: this.abilityCooldowns.get(ab.slot) ?? 0,
      cooldownTotal: ab.cooldownSec * computeCooldownScale(hero.stats.cooldownHaste),
      range: ab.range,
      casting: hero.castState?.ability.slot === ab.slot,
    }));

    return {
      tick: this.tickCount,
      simTimeSec: this.simTimeSec,
      matchLoop: this.matchLoop,
      matchState: this.matchState,
      overloadActive: this.simTimeSec >= this.mode.overloadStartSec,
      gold: Math.floor(this.economy.gold),
      level: this.economy.level,
      xp: Math.floor(this.economy.xp),
      xpToNext: this.economy.getXpToNextLevel(),
      airdropRemainingSec: this.economy.airdropRemainingSec,
      canShopNow: this.economy.canShopNow(inShopZone, hero.alive),
      inventory: this.economy.getSnapshots(hero.stats.cooldownHaste),
      activeTeam: this.activeTeam,
      hero: {
        team: hero.team,
        x: hero.x,
        y: hero.y,
        z: hero.z,
        prevX: hero.prevX,
        prevY: hero.prevY,
        prevZ: hero.prevZ,
        yaw: hero.yaw,
        prevYaw: hero.prevYaw,
        speed: hero.stats.moveSpeed,
        moving: hero.waypointIndex < hero.waypoints.length || this.travelPhase === 'flying' || hero.dashState !== null,
        zone: sample.zone,
        brushId: brush?.id ?? null,
        brushLabel: brush?.label ?? null,
        waypoints: hero.waypoints,
        waypointIndex: hero.waypointIndex,
        targetX: hero.targetX,
        targetZ: hero.targetZ,
        travelPhase: this.travelPhase,
        travelProgress,
        travelDestLabel: this.travelDest?.label ?? null,
        inShopZone,
      },
      structures,
      gates,
      tidalRune: this.objectives.getSnapshot(),
      waveCount: this.minions.currentWaveCount,
      nextWaveSec: this.minions.getNextWaveRemaining(this.simTimeSec),
      minionsEnabled: this.minionsEnabled,
      visionVersion: this.visionVersion,
      navVersion: this.map.navGrid.version,
      units: unitSnaps,
      projectiles: projSnaps,
      delayedAoes: aoeSnaps,
      abilities: abilitySnaps,
      combatEvents: [...this.pendingEvents],
    };
  }
}

export { wrapAngle };
