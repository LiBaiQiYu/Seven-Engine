import { createSphereGeometry } from '@ure/geometry';
import type { TargetableEntity } from '@ure/input';
import { type ColorLike, Vector3, clamp } from '@ure/math';
import { type IParticleSystem, ParticleEmitter } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type TextureHandle,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import {
  type LoadedBuildingAsset,
  type UnitInstanceRecord,
  instantiateUnitAsset,
  loadBuildingGlb,
} from './glb-loader';
import type { SevenWorldTerrainSystem } from './map-terrain';
import type { SevenWorldSceneConfig } from './scene-schema';
import type { TacticalFeedbackRenderer } from './tactical-feedback';

export type MinionRole = 'minion_melee' | 'minion_ranged' | 'siege';

interface MinionRoleStats {
  readonly asset: string;
  readonly label: string;
  readonly maxHp: number;
  readonly speed: number;
  readonly attackRange: number;
  readonly aggroRange: number;
  readonly damage: number;
  readonly attackInterval: number;
  readonly radius: number;
  readonly hpBarHeight: number;
  readonly goldReward: number;
  readonly visualScale: number;
}

const ROLE_STATS: Readonly<Record<MinionRole, MinionRoleStats>> = {
  minion_melee: {
    asset: 'models/UNIT_minion_melee.glb',
    label: '近战兵',
    maxHp: 460,
    speed: 4.8,
    attackRange: 2.4,
    aggroRange: 13.0,
    damage: 28,
    attackInterval: 1.15,
    radius: 0.72,
    hpBarHeight: 2.15,
    goldReward: 21,
    visualScale: 1.24,
  },
  minion_ranged: {
    asset: 'models/UNIT_minion_ranged.glb',
    label: '远程法师兵',
    maxHp: 310,
    speed: 4.7,
    attackRange: 8.6,
    aggroRange: 14.5,
    damage: 34,
    attackInterval: 1.35,
    radius: 0.7,
    hpBarHeight: 2.35,
    goldReward: 17,
    visualScale: 1.22,
  },
  siege: {
    asset: 'models/UNIT_siege.glb',
    label: '攻城投石车',
    maxHp: 960,
    speed: 4.1,
    attackRange: 12.2,
    aggroRange: 16.5,
    damage: 64,
    attackInterval: 2.1,
    radius: 2.1,
    hpBarHeight: 3.05,
    goldReward: 60,
    visualScale: 1.0,
  },
};

interface ActiveMinion {
  readonly id: string;
  readonly role: MinionRole;
  readonly team: 'blue' | 'red';
  readonly stats: MinionRoleStats;
  readonly record: UnitInstanceRecord;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  alive: boolean;
  attackCooldown: number;
  attackAnimTimer: number;
  walkPhase: number;
  wheelAngle: number;
  readonly laneZOffset: number;
}

interface MinionProjectile {
  readonly node: SceneNode;
  readonly team: 'blue' | 'red';
  readonly targetId: string;
  readonly damage: number;
  readonly isSiege: boolean;
  x: number;
  y: number;
  z: number;
  startY: number;
  readonly speed: number;
  progress: number;
  totalDist: number;
}

export class MinionWaveSystem {
  public readonly auditWarnings: number;

  private readonly scene: Scene;
  private readonly renderer: ForwardRenderer;
  private readonly terrainSys: SevenWorldTerrainSystem;
  private readonly config: SevenWorldSceneConfig;
  private readonly materials: Map<string, Material>;
  private readonly assets: ReadonlyMap<MinionRole, LoadedBuildingAsset>;
  private readonly minions: ActiveMinion[] = [];
  private readonly projectiles: MinionProjectile[] = [];
  private readonly impactEmitter: ParticleEmitter;

  private nextMinionSeq = 0;
  private nextProjSeq = 0;
  private waveTimer = 0;
  private simTime = 0;

  private constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    particles: IParticleSystem,
    terrainSys: SevenWorldTerrainSystem,
    config: SevenWorldSceneConfig,
    materials: Map<string, Material>,
    assets: ReadonlyMap<MinionRole, LoadedBuildingAsset>,
    auditWarnings: number,
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.terrainSys = terrainSys;
    this.config = config;
    this.materials = materials;
    this.assets = assets;
    this.auditWarnings = auditWarnings;

    this.impactEmitter = new ParticleEmitter({
      id: 'sw:minion-impact-fx',
      maxParticles: 120,
      emissionRate: 0,
      minLifetime: 0.2,
      maxLifetime: 0.55,
      minSpeed: 1.8,
      maxSpeed: 5.2,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 1.35,
      acceleration: { x: 0, y: -7.5, z: 0 },
      drag: 1.3,
      minSize: 0.18,
      maxSize: 0.36,
      shape: { kind: 'sphere', radius: 0.45 },
      blendMode: 'additive',
      shadingMode: 'spark',
      colorOverLifetime: [
        { time: 0, color: { r: 1.0, g: 0.82, b: 0.42, a: 1 } },
        { time: 0.55, color: { r: 1.0, g: 0.44, b: 0.18, a: 0.8 } },
        { time: 1, color: { r: 0.55, g: 0.12, b: 0.08, a: 0 } },
      ],
    });
    particles.addEmitter(this.impactEmitter);

    this.spawnInitialClashWaves();
  }

  public static async create(
    signal: AbortSignal,
    scene: Scene,
    renderer: ForwardRenderer,
    particles: IParticleSystem,
    terrainSys: SevenWorldTerrainSystem,
    config: SevenWorldSceneConfig,
    materials: Map<string, Material>,
    sharedTextureCache: Map<string, TextureHandle>,
  ): Promise<MinionWaveSystem> {
    const roles: readonly MinionRole[] = ['minion_melee', 'minion_ranged', 'siege'];
    const map = new Map<MinionRole, LoadedBuildingAsset>();
    let warnings = 0;
    await Promise.all(
      roles.map(async (role) => {
        const loaded = await loadBuildingGlb(
          signal,
          ROLE_STATS[role].asset,
          renderer,
          sharedTextureCache,
        );
        map.set(role, loaded);
        warnings += loaded.auditWarnings;
      }),
    );
    signal.throwIfAborted();
    return new MinionWaveSystem(
      scene,
      renderer,
      particles,
      terrainSys,
      config,
      materials,
      map,
      warnings,
    );
  }

  public getActiveCount(): number {
    let n = 0;
    for (const m of this.minions) if (m.alive) n++;
    return n;
  }

  public appendTargetables(out: TargetableEntity[]): void {
    for (const m of this.minions) {
      if (!m.alive) continue;
      out.push({
        id: m.id,
        x: m.x,
        y: m.y,
        z: m.z,
        radius: m.stats.radius,
        team: m.team,
        kind: 'unit',
        alive: true,
        hp: m.hp,
        maxHp: m.stats.maxHp,
      });
    }
  }

  public getMinimapMarkers(): readonly {
    readonly x: number;
    readonly z: number;
    readonly team: 'blue' | 'red';
    readonly isSiege: boolean;
    readonly alive: boolean;
  }[] {
    return this.minions.map((m) => ({
      x: m.x,
      z: m.z,
      team: m.team,
      isSiege: m.role === 'siege',
      alive: m.alive,
    }));
  }

  public applyDamage(
    targetId: string,
    amount: number,
    feedback: TacticalFeedbackRenderer,
    color: string,
    byPlayer: boolean = true,
  ): boolean {
    const m = this.minions.find((u) => u.id === targetId && u.alive);
    if (!m) return false;
    m.hp = Math.max(0, m.hp - amount);
    feedback.spawnFloatingText(
      m.x,
      m.y + m.stats.hpBarHeight,
      m.z,
      `-${Math.round(amount)}`,
      color,
      amount >= 180,
    );
    if (m.hp <= 0) {
      this.killMinion(m, feedback, byPlayer);
    }
    return true;
  }

  public applyAreaDamage(
    cx: number,
    cz: number,
    radius: number,
    amount: number,
    hostileToTeam: 'blue' | 'red',
    feedback: TacticalFeedbackRenderer,
    color: string,
    byPlayer: boolean = true,
  ): number {
    let hits = 0;
    for (const m of this.minions) {
      if (!m.alive || m.team === hostileToTeam) continue;
      if (Math.hypot(m.x - cx, m.z - cz) <= radius + m.stats.radius) {
        this.applyDamage(m.id, amount, feedback, color, byPlayer);
        hits++;
      }
    }
    return hits;
  }

  public update(dt: number, heroPos: Vector3, feedback: TacticalFeedbackRenderer): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.simTime += safeDt;
    this.waveTimer += safeDt;

    // Reinforce waves automatically so the central lane stays lively like a real MOBA match
    const blueCount = this.minions.filter((m) => m.alive && m.team === 'blue').length;
    const redCount = this.minions.filter((m) => m.alive && m.team === 'red').length;
    if (this.waveTimer >= 22 || blueCount < 2 || redCount < 2) {
      this.waveTimer = 0;
      if (blueCount < 6) this.spawnWave('blue', -38);
      if (redCount < 6) this.spawnWave('red', 38);
    }

    for (const m of this.minions) {
      if (!m.alive) continue;
      m.attackCooldown = Math.max(0, m.attackCooldown - safeDt);
      m.attackAnimTimer = Math.max(0, m.attackAnimTimer - safeDt);

      // Acquire closest opposing minion (or Red minions can target player hero if close)
      const enemy = this.findNearestOpposingMinion(m);
      const distToHero = m.team === 'red' ? Math.hypot(heroPos.x - m.x, heroPos.z - m.z) : Infinity;

      let moving = false;
      if (enemy) {
        const dx = enemy.x - m.x;
        const dz = enemy.z - m.z;
        const dist = Math.hypot(dx, dz) - enemy.stats.radius;
        if (dist <= m.stats.attackRange) {
          m.yaw = Math.atan2(dx, dz);
          if (m.attackCooldown <= 0) {
            this.performAttack(m, enemy, feedback);
          }
        } else {
          moving = this.stepTowards(m, enemy.x, enemy.z, safeDt);
        }
      } else if (m.team === 'red' && distToHero <= m.stats.aggroRange * 0.7) {
        // Hold respectful distance & face hero when approaching alone
        const dx = heroPos.x - m.x;
        const dz = heroPos.z - m.z;
        m.yaw = Math.atan2(dx, dz);
        if (distToHero > m.stats.attackRange) {
          moving = this.stepTowards(m, heroPos.x, heroPos.z, safeDt);
        }
      } else {
        // March cleanly along the central bridge lane toward enemy base
        const dir = m.team === 'blue' ? 1 : -1;
        const goalX = dir * 92;
        const nearBridge = Math.abs(m.x) < 16;
        const goalZ = nearBridge ? clamp(m.laneZOffset, -2.5, 2.5) : m.laneZOffset;
        moving = this.stepTowards(m, goalX, goalZ, safeDt);
      }

      this.animateMinionJoints(m, moving, safeDt);
    }

    this.updateProjectiles(safeDt, feedback);
  }

  public appendBillboards(out: InstancedBillboardBatch[]): void {
    if (this.impactEmitter.activeCount > 0) {
      out.push({
        id: 'sw:minion-impact-batch',
        instanceData: this.impactEmitter.getActiveInstanceSlice(),
        instanceCount: this.impactEmitter.activeCount,
        velocityData: this.impactEmitter.getActiveVelocitySlice(),
        blendMode: 'additive',
        shadingMode: 'spark',
        stretchFactor: 0.22,
        time: this.simTime,
        softFadeDistance: 0.3,
      });
    }
  }

  private spawnInitialClashWaves(): void {
    // Immediate visible bridge clash featuring all 3 new unit types (Melee + Ranged + Siege Catapult)
    this.spawnUnit('blue', 'minion_melee', -10.5, -1.6);
    this.spawnUnit('blue', 'minion_melee', -10.0, 1.7);
    this.spawnUnit('blue', 'minion_ranged', -14.2, -1.9);
    this.spawnUnit('blue', 'minion_ranged', -14.0, 1.8);
    this.spawnUnit('blue', 'siege', -18.8, 0.0);

    this.spawnUnit('red', 'minion_melee', 10.5, -1.6);
    this.spawnUnit('red', 'minion_melee', 10.0, 1.7);
    this.spawnUnit('red', 'minion_ranged', 14.5, -1.8);
    this.spawnUnit('red', 'minion_ranged', 14.2, 1.9);
    this.spawnUnit('red', 'siege', 19.6, 0.0);
  }

  private spawnWave(team: 'blue' | 'red', baseX: number): void {
    const dir = team === 'blue' ? 1 : -1;
    this.spawnUnit(team, 'minion_melee', baseX + dir * 2.2, -1.5);
    this.spawnUnit(team, 'minion_melee', baseX + dir * 2.2, 1.5);
    this.spawnUnit(team, 'minion_ranged', baseX - dir * 1.4, -1.7);
    this.spawnUnit(team, 'minion_ranged', baseX - dir * 1.4, 1.7);
    const hasSiege = this.minions.some((m) => m.alive && m.team === team && m.role === 'siege');
    if (!hasSiege) {
      this.spawnUnit(team, 'siege', baseX - dir * 5.2, 0);
    }
  }

  private spawnUnit(team: 'blue' | 'red', role: MinionRole, x: number, z: number): void {
    const loaded = this.assets.get(role);
    if (!loaded) return;
    const stats = ROLE_STATS[role];
    const id = `${team}-${role === 'siege' ? 'siege' : role === 'minion_melee' ? 'melee' : 'ranged'}-${++this.nextMinionSeq}`;
    const record = instantiateUnitAsset(
      id,
      loaded,
      team,
      ['mat_team'],
      this.config.meta.teamColors,
      this.scene,
      this.materials,
    );
    const y = this.terrainSys.sampleGroundY(x, z);
    const yaw = team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5;
    record.rootNode.transform.setPosition(x, y, z);
    record.rootNode.transform.rotation.fromAxisAngle(Vector3.UP, yaw);
    record.rootNode.transform.setScale(stats.visualScale, stats.visualScale, stats.visualScale);
    record.rootNode.transform.markDirty();

    this.minions.push({
      id,
      role,
      team,
      stats,
      record,
      x,
      y,
      z,
      yaw,
      hp: stats.maxHp,
      alive: true,
      attackCooldown: 0.4 + (this.nextMinionSeq % 5) * 0.18,
      attackAnimTimer: 0,
      walkPhase: this.nextMinionSeq * 1.3,
      wheelAngle: 0,
      laneZOffset: z,
    });
  }

  private findNearestOpposingMinion(self: ActiveMinion): ActiveMinion | null {
    let best: ActiveMinion | null = null;
    let bestDist = self.stats.aggroRange;
    for (const other of this.minions) {
      if (!other.alive || other.team === self.team) continue;
      const d = Math.hypot(other.x - self.x, other.z - self.z);
      if (d < bestDist) {
        bestDist = d;
        best = other;
      }
    }
    return best;
  }

  private stepTowards(m: ActiveMinion, tx: number, tz: number, dt: number): boolean {
    let dx = tx - m.x;
    let dz = tz - m.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.25) return false;

    // Gentle local crowd separation so minions fan out around the Siege Catapult cleanly
    let sepX = 0;
    let sepZ = 0;
    for (const other of this.minions) {
      if (!other.alive || other === m) continue;
      const ox = m.x - other.x;
      const oz = m.z - other.z;
      const od = Math.hypot(ox, oz);
      const minSep = m.stats.radius + other.stats.radius + 0.45;
      if (od > 1e-3 && od < minSep) {
        const push = (minSep - od) / minSep;
        sepX += (ox / od) * push * 2.4;
        sepZ += (oz / od) * push * 2.4;
      }
    }

    dx = dx / dist + sepX;
    dz = dz / dist + sepZ;
    const len = Math.hypot(dx, dz) || 1;
    const step = m.stats.speed * dt;
    const nx = clamp(m.x + (dx / len) * step, -108, 108);
    const nz = clamp(m.z + (dz / len) * step, -13, 13);
    if (!this.terrainSys.isWalkableAt(nx, nz)) return false;

    m.x = nx;
    m.z = nz;
    m.y = this.terrainSys.sampleGroundY(nx, nz);
    m.yaw = Math.atan2(dx, dz);
    m.walkPhase += dt * (m.role === 'siege' ? 4.2 : 9.5);
    m.wheelAngle += step / 0.55;
    return true;
  }

  private performAttack(
    attacker: ActiveMinion,
    target: ActiveMinion,
    feedback: TacticalFeedbackRenderer,
  ): void {
    attacker.attackCooldown = attacker.stats.attackInterval;
    attacker.attackAnimTimer = attacker.role === 'siege' ? 0.62 : 0.38;

    if (attacker.role === 'minion_melee') {
      this.applyDamage(target.id, attacker.stats.damage, feedback, '#fde68a', false);
      return;
    }

    const isSiege = attacker.role === 'siege';
    const meshId = isSiege ? 'sw:siege-boulder' : 'sw:caster-orb';
    if (!this.renderer.getMeshHandle(meshId)) {
      this.renderer.uploadMesh(
        createSphereGeometry({
          radius: isSiege ? 0.42 : 0.24,
          widthSegments: 8,
          heightSegments: 6,
          id: meshId,
        }),
      );
    }
    const matId = isSiege ? 'mat:sw-siege-boulder' : `mat:sw-caster-${attacker.team}`;
    if (!this.materials.has(matId)) {
      const c: ColorLike = isSiege
        ? { r: 1.0, g: 0.56, b: 0.22, a: 1 }
        : attacker.team === 'blue'
          ? { r: 0.35, g: 0.85, b: 1.0, a: 1 }
          : { r: 1.0, g: 0.34, b: 0.42, a: 1 };
      this.materials.set(
        matId,
        new Material({
          id: matId,
          shadingModel: 'unlit',
          baseColor: c,
          emissiveColor: c,
          castShadow: false,
          receiveShadow: false,
        }),
      );
    }
    const handle = this.renderer.getMeshHandle(meshId);
    if (!handle) return;

    const sx = attacker.x + Math.sin(attacker.yaw) * (isSiege ? 1.0 : 0.6);
    const sy = attacker.y + (isSiege ? 2.1 : 1.55);
    const sz = attacker.z + Math.cos(attacker.yaw) * (isSiege ? 1.0 : 0.6);
    const node = this.scene.createNode({
      id: `sw-mproj-${++this.nextProjSeq}`,
      renderable: { meshId: handle.id, materialId: matId, castShadow: false, receiveShadow: false },
    });
    node.transform.setPosition(sx, sy, sz);

    this.projectiles.push({
      node,
      team: attacker.team,
      targetId: target.id,
      damage: attacker.stats.damage,
      isSiege,
      x: sx,
      y: sy,
      z: sz,
      startY: sy,
      speed: isSiege ? 17 : 20,
      progress: 0,
      totalDist: Math.max(1.5, Math.hypot(target.x - sx, target.z - sz)),
    });
  }

  private animateMinionJoints(m: ActiveMinion, moving: boolean, _dt: number): void {
    const nodes = m.record.namedNodes;
    const rest = m.record.restPositions;

    if (m.role === 'siege') {
      // Roll all 4 catapult wheels cleanly around local X axis
      for (const wName of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
        const wn = nodes.get(wName);
        if (wn) {
          wn.transform.rotation.fromAxisAngle(Vector3.RIGHT, m.wheelAngle);
          wn.transform.markDirty();
        }
      }
      // Catapult throwing arm launch & recoil arc
      const arm = nodes.get('arm');
      const proj = nodes.get('projectile');
      if (arm) {
        let pitch = 0;
        if (m.attackAnimTimer > 0) {
          const p = 1 - m.attackAnimTimer / 0.62;
          pitch = p < 0.35 ? (p / 0.35) * 0.95 : (1 - (p - 0.35) / 0.65) * 0.95;
        }
        arm.transform.rotation.fromAxisAngle(Vector3.RIGHT, pitch);
        arm.transform.markDirty();
      }
      if (proj) {
        proj.setVisible(m.attackAnimTimer < 0.25);
      }
    } else {
      // Articulated biped stride (leg_l, leg_r, arm_l, arm_r, body bob) + attack swing
      const stride = moving ? Math.sin(m.walkPhase) * 0.55 : 0;
      const legL = nodes.get('leg_l');
      const legR = nodes.get('leg_r');
      const armL = nodes.get('arm_l');
      const armR = nodes.get('arm_r');
      const body = nodes.get('body');

      if (legL) {
        legL.transform.rotation.fromAxisAngle(Vector3.RIGHT, stride);
        legL.transform.markDirty();
      }
      if (legR) {
        legR.transform.rotation.fromAxisAngle(Vector3.RIGHT, -stride);
        legR.transform.markDirty();
      }
      if (armL) {
        armL.transform.rotation.fromAxisAngle(Vector3.RIGHT, -stride * 0.65);
        armL.transform.markDirty();
      }
      if (armR) {
        const swing =
          m.attackAnimTimer > 0
            ? -Math.sin((m.attackAnimTimer / 0.38) * Math.PI) * 1.35
            : stride * 0.65;
        armR.transform.rotation.fromAxisAngle(Vector3.RIGHT, swing);
        armR.transform.markDirty();
      }
      if (body) {
        const rPos = rest.get('body');
        if (rPos) {
          const bob = moving ? Math.abs(Math.sin(m.walkPhase)) * 0.05 : 0;
          body.transform.setPosition(rPos[0], rPos[1] + bob, rPos[2]);
          body.transform.markDirty();
        }
      }
    }

    m.record.rootNode.transform.setPosition(m.x, m.y, m.z);
    m.record.rootNode.transform.rotation.fromAxisAngle(Vector3.UP, m.yaw);
    m.record.rootNode.transform.markDirty();
  }

  private updateProjectiles(dt: number, feedback: TacticalFeedbackRenderer): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p) continue;
      const tgt = this.minions.find((m) => m.id === p.targetId && m.alive);
      if (!tgt) {
        p.node.setVisible(false);
        this.scene.root.removeChild(p.node);
        this.projectiles.splice(i, 1);
        continue;
      }

      const dx = tgt.x - p.x;
      const dz = tgt.z - p.z;
      const dist = Math.hypot(dx, dz);
      const step = p.speed * dt;
      p.progress = clamp(p.progress + step / Math.max(0.8, p.totalDist), 0, 1);

      if (dist <= step + tgt.stats.radius) {
        this.applyDamage(
          tgt.id,
          p.damage,
          feedback,
          p.isSiege ? '#fb923c' : p.team === 'blue' ? '#7dd3fc' : '#fda4af',
          false,
        );
        if (p.isSiege) {
          feedback.spawnImpactRing(
            tgt.x,
            tgt.y,
            tgt.z,
            2.6,
            { r: 1.0, g: 0.52, b: 0.2, a: 1 },
            0.45,
          );
          this.impactEmitter.position.set(tgt.x, tgt.y + 0.9, tgt.z);
          this.impactEmitter.burst(14);
        }
        p.node.setVisible(false);
        this.scene.root.removeChild(p.node);
        this.projectiles.splice(i, 1);
        continue;
      }

      p.x += (dx / dist) * step;
      p.z += (dz / dist) * step;
      const arc = p.isSiege
        ? Math.sin(p.progress * Math.PI) * 3.4
        : Math.sin(p.progress * Math.PI) * 0.6;
      const baseY = p.startY + (tgt.y + 1.0 - p.startY) * p.progress;
      p.y = baseY + arc;
      p.node.transform.setPosition(p.x, p.y, p.z);
      p.node.transform.markDirty();
    }
  }

  private killMinion(m: ActiveMinion, feedback: TacticalFeedbackRenderer, byPlayer: boolean): void {
    m.alive = false;
    m.record.rootNode.setVisible(false);
    this.scene.root.removeChild(m.record.rootNode);
    this.impactEmitter.position.set(m.x, m.y + 0.9, m.z);
    this.impactEmitter.burst(m.role === 'siege' ? 24 : 10);
    if (byPlayer && m.team === 'red') {
      feedback.spawnFloatingText(
        m.x,
        m.y + m.stats.hpBarHeight + 0.5,
        m.z,
        `+${m.stats.goldReward}G`,
        '#fde047',
        m.role === 'siege',
      );
    }
  }
}
