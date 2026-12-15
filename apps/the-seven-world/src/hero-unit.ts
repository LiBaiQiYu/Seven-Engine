import { createCapsuleGeometry, createSphereGeometry } from '@ure/geometry';
import {
  type AbilityCastRequest,
  type AbilitySlotConfig,
  MOBA_ACTIONS,
  type TargetableEntity,
  type UnitCommandDispatcher,
  evaluateUnitOrder,
} from '@ure/input';
import { type ColorLike, DEG_TO_RAD, type Vec3Like, Vector3, clamp } from '@ure/math';
import { NavPathfinder, type NavPoint2D } from '@ure/nav';
import { type IParticleSystem, ParticleEmitter } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  type TextureHandle,
  createStylizedMaterialParams,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { type UnitInstanceRecord, instantiateUnitAsset, loadBuildingGlb } from './glb-loader';
import type { SevenWorldTerrainSystem } from './map-terrain';
import type { SevenWorldWaterSystem } from './map-water';
import type { MinionWaveSystem } from './minion-waves';
import { type SevenWorldSceneConfig, pointInPolygonXZ } from './scene-schema';
import type { HeroOverlayInfo, TacticalFeedbackRenderer } from './tactical-feedback';

export interface HeroAbilityRuntime {
  readonly slot: AbilitySlotConfig;
  readonly name: string;
  readonly icon: string;
  readonly cooldownMax: number;
  readonly manaCost: number;
  cooldownRemaining: number;
}

interface ActiveProjectile {
  readonly node: SceneNode;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  readonly speed: number;
  readonly damage: number;
  readonly targetId: string | null;
  readonly color: ColorLike;
  age: number;
  readonly maxAge: number;
}

interface MutableTarget {
  readonly id: string;
  readonly label: string;
  x: number;
  y: number;
  z: number;
  readonly radius: number;
  readonly team: string;
  readonly kind: 'hero' | 'unit' | 'structure' | 'interactable';
  alive: boolean;
  hp: number;
  readonly maxHp: number;
  respawnTimer: number;
  readonly node: SceneNode | null;
}

const DEFAULT_HERO_ABILITIES: readonly {
  readonly slot: AbilitySlotConfig;
  readonly name: string;
  readonly icon: string;
  readonly cooldownMax: number;
  readonly manaCost: number;
}[] = [
  {
    slot: {
      slotId: 'q',
      actionId: MOBA_ACTIONS.abilitySlot1,
      abilityId: 'arcane-bolt',
      targetType: 'point-target',
      range: 19,
      radius: 1.5,
    },
    name: '星穹光矢',
    icon: '✦',
    cooldownMax: 3.5,
    manaCost: 45,
  },
  {
    slot: {
      slotId: 'w',
      actionId: MOBA_ACTIONS.abilitySlot2,
      abilityId: 'void-nova',
      targetType: 'no-target',
      range: 7.5,
      radius: 7.5,
    },
    name: '虚空新星',
    icon: '◎',
    cooldownMax: 6.0,
    manaCost: 65,
  },
  {
    slot: {
      slotId: 'e',
      actionId: MOBA_ACTIONS.abilitySlot3,
      abilityId: 'aegis-shield',
      targetType: 'unit-target',
      allowSelfCast: true,
      range: 14,
      radius: 2.2,
    },
    name: '星盾守护',
    icon: '◈',
    cooldownMax: 8.0,
    manaCost: 55,
  },
  {
    slot: {
      slotId: 'r',
      actionId: MOBA_ACTIONS.abilityUltimate,
      abilityId: 'astral-tempest',
      targetType: 'point-target',
      range: 22,
      radius: 5.8,
    },
    name: '七界星陨',
    icon: '✧',
    cooldownMax: 14.0,
    manaCost: 110,
  },
  {
    slot: {
      slotId: 'd',
      actionId: MOBA_ACTIONS.abilitySlot4,
      abilityId: 'flash',
      targetType: 'point-target',
      range: 11.5,
      radius: 1.5,
    },
    name: '闪现',
    icon: '⚡',
    cooldownMax: 10.0,
    manaCost: 0,
  },
  {
    slot: {
      slotId: 'f',
      actionId: MOBA_ACTIONS.abilitySlot5,
      abilityId: 'haste',
      targetType: 'self',
      allowSelfCast: true,
    },
    name: '疾跑',
    icon: '»',
    cooldownMax: 10.0,
    manaCost: 0,
  },
];

const HERO_ASSET_PATH = 'models/UNIT_cosmic_elemental.glb';
const HERO_VISUAL_SCALE = 1.65;
const CAST_ANIM_DURATION = 0.42;
/** Authored halo normal in local `halo` node space: +Z tilted back 8 deg around +X. */
const HALO_SPIN_AXIS = new Vector3(0, Math.sin(8 * DEG_TO_RAD), Math.cos(8 * DEG_TO_RAD));

export class SevenWorldHeroController {
  public readonly heroId = 'hero-blue-1';
  public readonly heroName = '虚无之仕';
  public readonly position = new Vector3(-24, 0, 0);
  public readonly abilities: HeroAbilityRuntime[];

  public hp = 1200;
  public readonly maxHp = 1200;
  public mana = 600;
  public readonly maxMana = 600;
  public readonly level = 6;
  public inBrush = false;
  public orderLabel = '待命';
  public auditWarnings = 0;

  private readonly scene: Scene;
  private readonly renderer: ForwardRenderer;
  private readonly terrainSys: SevenWorldTerrainSystem;
  private readonly waterSys: SevenWorldWaterSystem | null;
  private readonly config: SevenWorldSceneConfig;
  private readonly materials: Map<string, Material>;
  private readonly pathfinder: NavPathfinder;
  private readonly rootNode: SceneNode;
  private readonly fxEmitter: ParticleEmitter;
  private readonly projectiles: ActiveProjectile[] = [];
  private readonly targets: MutableTarget[] = [];

  private unitRecord: UnitInstanceRecord | null = null;
  private heroMaterials: Material[] = [];
  private minionWaves: MinionWaveSystem | null = null;

  private waypoints: NavPoint2D[] = [];
  private lastPathDestX = Number.NaN;
  private lastPathDestZ = Number.NaN;
  private facingYaw = Math.PI * 0.5;
  private attackCooldown = 0;
  private shieldRemaining = 0;
  private hasteRemaining = 0;
  private recallElapsed = -1;
  private rippleAccum = 0;
  private projCounter = 0;
  private simTime = 0;
  private walkPhase = 0;
  private moveBlend = 0;
  private castAnimTimer = 0;
  private haloAngle = 0;
  private starsAngle = 0;

  private readonly baseMoveSpeed = 10.2;
  private readonly attackRange = 11.5;
  private readonly acquisitionRange = 16.5;

  public constructor(
    scene: Scene,
    renderer: ForwardRenderer,
    particles: IParticleSystem,
    terrainSys: SevenWorldTerrainSystem,
    waterSys: SevenWorldWaterSystem | null,
    config: SevenWorldSceneConfig,
    materials: Map<string, Material>,
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.terrainSys = terrainSys;
    this.waterSys = waterSys;
    this.config = config;
    this.materials = materials;
    this.pathfinder = new NavPathfinder(terrainSys.navGrid);
    this.abilities = DEFAULT_HERO_ABILITIES.map((a) => ({ ...a, cooldownRemaining: 0 }));

    this.position.set(-24, terrainSys.sampleGroundY(-24, 0), 0);
    this.rootNode = scene.createNode({ id: 'sw-hero-root', name: 'HeroRoot' });
    this.rootNode.transform.setPosition(this.position.x, this.position.y, this.position.z);
    this.rootNode.transform.rotation.fromAxisAngle(Vector3.UP, this.facingYaw);

    this.fxEmitter = new ParticleEmitter({
      id: 'sw:hero-fx',
      maxParticles: 160,
      emissionRate: 0,
      minLifetime: 0.25,
      maxLifetime: 0.62,
      minSpeed: 2.0,
      maxSpeed: 6.5,
      velocityDirection: { x: 0, y: 1, z: 0 },
      velocitySpread: 1.4,
      acceleration: { x: 0, y: -6.0, z: 0 },
      drag: 1.2,
      minSize: 0.22,
      maxSize: 0.45,
      shape: { kind: 'sphere', radius: 0.6 },
      blendMode: 'additive',
      shadingMode: 'spark',
      colorOverLifetime: [
        { time: 0, color: { r: 0.65, g: 0.94, b: 1.0, a: 1 } },
        { time: 0.5, color: { r: 0.35, g: 0.68, b: 1.0, a: 0.8 } },
        { time: 1, color: { r: 0.22, g: 0.35, b: 0.95, a: 0 } },
      ],
    });
    particles.addEmitter(this.fxEmitter);

    this.initTargetableEntities();
  }

  public setMinionWaves(waves: MinionWaveSystem): void {
    this.minionWaves = waves;
  }

  public getAbilitySlots(): readonly AbilitySlotConfig[] {
    return this.abilities.map((a) => a.slot);
  }

  public getActiveWaypoints(): readonly NavPoint2D[] {
    return this.waypoints;
  }

  public getTargetableEntities(): readonly TargetableEntity[] {
    const out: TargetableEntity[] = [
      {
        id: this.heroId,
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        radius: 0.9,
        team: 'blue',
        kind: 'hero',
        alive: true,
        hp: this.hp,
        maxHp: this.maxHp,
      },
    ];
    for (const t of this.targets) {
      out.push({
        id: t.id,
        x: t.x,
        y: t.y,
        z: t.z,
        radius: t.radius,
        team: t.team,
        kind: t.kind,
        alive: t.alive,
        hp: t.hp,
        maxHp: t.maxHp,
      });
    }
    this.minionWaves?.appendTargetables(out);
    return out;
  }

  public getEnemyMarkers(): readonly {
    readonly x: number;
    readonly z: number;
    readonly alive: boolean;
  }[] {
    return this.targets
      .filter((t) => t.team === 'red' && t.kind === 'unit')
      .map((t) => ({ x: t.x, z: t.z, alive: t.alive }));
  }

  public getOverlayInfo(): HeroOverlayInfo {
    const tags: string[] = [];
    if (this.inBrush) tags.push('草丛隐蔽');
    if (this.shieldRemaining > 0) tags.push('星盾');
    if (this.hasteRemaining > 0) tags.push('疾跑');
    if (tags.length === 0 && this.orderLabel !== '待命') tags.push(this.orderLabel);
    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      hp: this.hp,
      maxHp: this.maxHp,
      mana: this.mana,
      maxMana: this.maxMana,
      level: this.level,
      statusTag: tags.join(' · '),
      recallProgress: this.recallElapsed >= 0 ? clamp(this.recallElapsed / 2.0, 0, 1) : 0,
      shieldRemaining: this.shieldRemaining,
    };
  }

  public async loadHeroModel(
    signal: AbortSignal,
    sharedTextureCache?: Map<string, TextureHandle>,
    assetPath: string = HERO_ASSET_PATH,
  ): Promise<boolean> {
    try {
      const loaded = await loadBuildingGlb(signal, assetPath, this.renderer, sharedTextureCache);
      signal.throwIfAborted();
      this.auditWarnings = loaded.auditWarnings;

      // Preserve the cosmic elemental's fixed palette (nebula / crystal / emerald / soft gold).
      const record = instantiateUnitAsset(
        'hero-void-envoy',
        loaded,
        'neutral',
        [],
        this.config.meta.teamColors,
        this.scene,
        this.materials,
      );
      this.scene.root.removeChild(record.rootNode);
      this.rootNode.addChild(record.rootNode);
      record.rootNode.transform.setScale(HERO_VISUAL_SCALE, HERO_VISUAL_SCALE, HERO_VISUAL_SCALE);
      record.rootNode.transform.markDirty();
      this.unitRecord = record;

      const matSet = new Set<Material>();
      record.rootNode.traverse((node) => {
        if (!node.renderable) return;
        const mat = this.materials.get(node.renderable.materialId);
        if (!mat || matSet.has(mat)) return;
        matSet.add(mat);
        const isGold = mat.name.toLowerCase().includes('gold');
        mat.stylized = createStylizedMaterialParams({
          gradientStrength: 0.18,
          gradientMinY: 0,
          gradientMaxY: 1.55,
          gradientBottomColor: { r: 0.78, g: 0.82, b: 0.92, a: 1 },
          gradientTopColor: { r: 1.12, g: 1.14, b: 1.18, a: 1 },
          rimColor: isGold
            ? { r: 1.0, g: 0.86, b: 0.52, a: 1 }
            : { r: 0.38, g: 0.86, b: 1.0, a: 1 },
          rimIntensity: 0.48,
          rimPower: 2.9,
          rimSkyBias: 0.65,
        });
      });
      this.heroMaterials = [...matSet];

      return true;
    } catch {
      signal.throwIfAborted();
      const cap = createCapsuleGeometry({ radius: 0.55, length: 1.1, id: 'sw:hero-fallback' });
      const handle = this.renderer.uploadMesh(cap);
      const mat = new Material({
        id: 'mat:sw-hero-fallback',
        shadingModel: 'pbr',
        baseColor: { r: 0.25, g: 0.65, b: 0.98, a: 1 },
        roughness: 0.45,
      });
      this.materials.set(mat.id, mat);
      this.heroMaterials = [mat];
      const fallbackNode = this.scene.createNode(
        {
          id: 'sw-hero-fallback-node',
          renderable: {
            meshId: handle.id,
            materialId: mat.id,
            localBounds: cap.bounds,
            castShadow: true,
          },
        },
        this.rootNode,
      );
      fallbackNode.transform.setPosition(0, 1.1, 0);
      return false;
    }
  }

  public executeAbilityCast(
    req: AbilityCastRequest,
    feedback: TacticalFeedbackRenderer,
  ): string | null {
    const entry = this.abilities.find((a) => a.slot.abilityId === req.abilityId);
    if (!entry) return null;
    if (entry.cooldownRemaining > 0.05) {
      return `⏳ ${entry.name} 冷却中 (${entry.cooldownRemaining.toFixed(1)}s)`;
    }
    if (this.mana < entry.manaCost) {
      return `💧 法力不足，无法释放 ${entry.name}`;
    }

    this.mana = Math.max(0, this.mana - entry.manaCost);
    entry.cooldownRemaining = entry.cooldownMax;
    this.recallElapsed = -1;
    this.castAnimTimer = CAST_ANIM_DURATION;

    const dest = req.targetPosition ?? this.position;
    const dx = dest.x - this.position.x;
    const dz = dest.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.2 && !req.selfCast) {
      this.facingYaw = Math.atan2(dx, dz);
    }

    if (req.abilityId === 'arcane-bolt') {
      const dirX = dist > 1e-3 ? dx / dist : Math.sin(this.facingYaw);
      const dirZ = dist > 1e-3 ? dz / dist : Math.cos(this.facingYaw);
      this.spawnProjectile(
        this.position.x + dirX * 1.1,
        this.position.y + 1.5,
        this.position.z + dirZ * 1.1,
        dirX * 32,
        dirZ * 32,
        165,
        null,
        { r: 0.25, g: 0.88, b: 1.0, a: 1 },
        0.75,
      );
      return `✦ 释放 [${entry.name}] (${req.castMode})`;
    }

    if (req.abilityId === 'void-nova') {
      feedback.spawnImpactRing(
        this.position.x,
        this.position.y,
        this.position.z,
        7.5,
        { r: 0.42, g: 0.72, b: 1.0, a: 1 },
        0.65,
      );
      this.fxEmitter.position.set(this.position.x, this.position.y + 1.0, this.position.z);
      this.fxEmitter.burst(28);
      const hits = this.applyAreaDamage(
        this.position.x,
        this.position.z,
        7.8,
        140,
        feedback,
        '#7dd3fc',
      );
      return `◎ 释放 [${entry.name}]，命中 ${hits} 个敌方目标`;
    }

    if (req.abilityId === 'aegis-shield') {
      this.shieldRemaining = 4.0;
      this.hp = Math.min(this.maxHp, this.hp + 120);
      feedback.spawnFloatingText(
        this.position.x,
        this.position.y + 2.4,
        this.position.z,
        '+120 星盾守护',
        '#4ade80',
        true,
      );
      this.fxEmitter.position.set(this.position.x, this.position.y + 1.2, this.position.z);
      this.fxEmitter.burst(18);
      return `◈ 释放 [${entry.name}]${req.selfCast ? '（自我施法）' : ''}`;
    }

    if (req.abilityId === 'astral-tempest') {
      const clamped = Math.min(dist, entry.slot.range ?? 22);
      const tx = this.position.x + (dist > 1e-3 ? (dx / dist) * clamped : 0);
      const tz = this.position.z + (dist > 1e-3 ? (dz / dist) * clamped : 0);
      const ty = this.terrainSys.sampleGroundY(tx, tz);
      feedback.spawnImpactRing(tx, ty, tz, 5.8, { r: 0.78, g: 0.42, b: 1.0, a: 1 }, 0.9);
      this.fxEmitter.position.set(tx, ty + 1.4, tz);
      this.fxEmitter.burst(42);
      const hits = this.applyAreaDamage(tx, tz, 6.0, 320, feedback, '#e879f9');
      return `✧ 释放终极技 [${entry.name}]，命中 ${hits} 个敌方目标！`;
    }

    if (req.abilityId === 'flash') {
      const clamped = Math.min(dist, entry.slot.range ?? 11.5);
      const rawX = clamp(
        this.position.x + (dist > 1e-3 ? (dx / dist) * clamped : Math.sin(this.facingYaw) * 8),
        -114,
        114,
      );
      const rawZ = clamp(
        this.position.z + (dist > 1e-3 ? (dz / dist) * clamped : Math.cos(this.facingYaw) * 8),
        -17.5,
        17.5,
      );
      const safePt = this.terrainSys.findNearestWalkablePoint(rawX, rawZ, 24);
      const tx = safePt ? safePt.x : this.position.x;
      const tz = safePt ? safePt.z : this.position.z;
      const ty = this.terrainSys.sampleGroundY(tx, tz);
      this.fxEmitter.position.set(this.position.x, this.position.y + 1.1, this.position.z);
      this.fxEmitter.burst(18);
      this.position.set(tx, ty, tz);
      this.waypoints = [];
      feedback.spawnImpactRing(tx, ty, tz, 2.2, { r: 1.0, g: 0.85, b: 0.3, a: 1 }, 0.45);
      this.fxEmitter.position.set(tx, ty + 1.1, tz);
      this.fxEmitter.burst(18);
      return `⚡ 闪现位移至 (${tx.toFixed(1)}, ${tz.toFixed(1)})`;
    }

    if (req.abilityId === 'haste') {
      this.hasteRemaining = 4.0;
      feedback.spawnFloatingText(
        this.position.x,
        this.position.y + 2.3,
        this.position.z,
        '» 移速 +45%',
        '#fde047',
        false,
      );
      return `» 激活 [${entry.name}]`;
    }
    return null;
  }

  public useItemSlot(slotIndex: number, feedback: TacticalFeedbackRenderer): string {
    this.hp = Math.min(this.maxHp, this.hp + 90);
    this.mana = Math.min(this.maxMana, this.mana + 80);
    feedback.spawnFloatingText(
      this.position.x,
      this.position.y + 2.4,
      this.position.z,
      `物品栏 #${slotIndex} +90HP/+80MP`,
      '#93c5fd',
      false,
    );
    return `🧪 使用物品栏 #${slotIndex}（恢复生命与法力）`;
  }

  public update(
    dt: number,
    dispatcher: UnitCommandDispatcher,
    feedback: TacticalFeedbackRenderer,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.simTime += safeDt;

    this.mana = Math.min(this.maxMana, this.mana + 18 * safeDt);
    this.hp = Math.min(this.maxHp, this.hp + 8 * safeDt);
    this.attackCooldown = Math.max(0, this.attackCooldown - safeDt);
    this.shieldRemaining = Math.max(0, this.shieldRemaining - safeDt);
    this.hasteRemaining = Math.max(0, this.hasteRemaining - safeDt);

    for (const ab of this.abilities) {
      if (ab.cooldownRemaining > 0)
        ab.cooldownRemaining = Math.max(0, ab.cooldownRemaining - safeDt);
    }

    // Update target dummies & respawns
    for (const t of this.targets) {
      if (!t.alive) {
        t.respawnTimer -= safeDt;
        if (t.respawnTimer <= 0) {
          t.alive = true;
          t.hp = t.maxHp;
          t.node?.setVisible(true);
        }
      } else if (t.node && t.kind === 'unit') {
        const bob = Math.sin(this.simTime * 2.6 + t.x) * 0.12;
        t.node.transform.setPosition(t.x, t.y + 1.15 + bob, t.z);
        t.node.transform.rotation.fromAxisAngle(Vector3.UP, this.simTime * 0.9);
      }
    }

    const orderState = dispatcher.getOrCreateState(this.heroId);
    const evalAction = evaluateUnitOrder(orderState, {
      unitPos: this.position,
      controlledTeam: 'blue',
      attackRange: this.attackRange,
      acquisitionRange: this.acquisitionRange,
      candidates: this.getTargetableEntities(),
      arrivalThreshold: 0.65,
    });

    let moving = false;
    if (evalAction.kind === 'recall') {
      this.orderLabel = '回城中';
      this.waypoints = [];
      this.recallElapsed = this.recallElapsed < 0 ? 0 : this.recallElapsed + safeDt;
      if (this.recallElapsed >= 2.0) {
        const sp = this.config.spawns.blue[0] ?? [-110, 3.2, 0];
        this.position.set(sp[0], this.terrainSys.sampleGroundY(sp[0], sp[2]), sp[2]);
        this.hp = this.maxHp;
        this.mana = this.maxMana;
        this.recallElapsed = -1;
        dispatcher.completeActiveCommand(this.heroId);
        feedback.spawnImpactRing(
          this.position.x,
          this.position.y,
          this.position.z,
          3.2,
          { r: 0.35, g: 0.82, b: 1.0, a: 1 },
          0.7,
        );
        feedback.spawnFloatingText(
          this.position.x,
          this.position.y + 2.5,
          this.position.z,
          '泉水补满!',
          '#38bdf8',
          true,
        );
      }
    } else {
      this.recallElapsed = -1;
      if (evalAction.kind === 'move-to') {
        this.orderLabel = orderState.active?.type === 'attack-move' ? '攻击移动' : '移动中';
        moving = this.moveAlongPath(evalAction.target, safeDt);
      } else if (evalAction.kind === 'chase-and-attack') {
        const target = this.getTargetableEntities().find(
          (t) => t.id === evalAction.targetId && t.alive,
        );
        if (target) {
          if (evalAction.inRange) {
            this.orderLabel = '攻击中';
            this.waypoints = [];
            this.tryBasicAttack(target);
          } else {
            this.orderLabel = '追击目标';
            moving = this.moveAlongPath({ x: target.x, y: target.y, z: target.z }, safeDt);
          }
        }
      } else if (evalAction.kind === 'attack-in-place') {
        this.orderLabel = '原地警戒';
        this.waypoints = [];
        const target = this.getTargetableEntities().find(
          (t) => t.id === evalAction.targetId && t.alive,
        );
        if (target) this.tryBasicAttack(target);
      } else if (evalAction.kind === 'follow') {
        const ally = this.getTargetableEntities().find(
          (t) => t.id === evalAction.targetId && t.alive,
        );
        if (ally) {
          this.orderLabel = '跟随友军';
          const dist = Math.hypot(ally.x - this.position.x, ally.z - this.position.z);
          if (dist > 2.4) {
            moving = this.moveAlongPath({ x: ally.x, y: ally.y, z: ally.z }, safeDt);
          } else {
            this.waypoints = [];
          }
        } else {
          dispatcher.completeActiveCommand(this.heroId);
          this.orderLabel = '待命';
          this.waypoints = [];
        }
      } else if (orderState.active?.type === 'hold-position') {
        this.orderLabel = '原地保持';
        this.waypoints = [];
      } else {
        this.orderLabel = '待命';
        this.waypoints = [];
      }
    }

    // Detect brush stealth & river ford wading ripples
    this.inBrush = this.config.brush.some((b) =>
      pointInPolygonXZ(this.position.x, this.position.z, b.polygon),
    );
    const targetRim = this.inBrush ? 1.25 : this.shieldRemaining > 0 ? 1.45 : 0.48;
    for (const mat of this.heroMaterials) {
      if (mat.stylized) {
        mat.stylized = { ...mat.stylized, rimIntensity: targetRim };
      }
    }

    const riverY = this.terrainSys.riverWater?.y ?? -1.0;
    if (moving && this.position.y < riverY + 0.15 && this.waterSys?.rippleField) {
      this.rippleAccum += safeDt;
      if (this.rippleAccum >= 0.14) {
        this.rippleAccum = 0;
        this.waterSys.rippleField.applyBodyInteraction({
          x: this.position.x,
          z: this.position.z,
          radius: 1.05,
          submergedVolume: 1.15,
          vy: -1.7,
          energy: 0.72,
        });
      }
    }

    // Update projectiles
    this.updateProjectiles(safeDt, feedback);

    // Sync transform & articulated cosmic elemental animation (limbs, halo, orbiting stars)
    this.rootNode.transform.setPosition(this.position.x, this.position.y, this.position.z);
    this.rootNode.transform.rotation.fromAxisAngle(Vector3.UP, this.facingYaw);
    this.rootNode.transform.markDirty();
    this.updateArticulatedPose(safeDt, moving);
  }

  private updateArticulatedPose(dt: number, moving: boolean): void {
    this.castAnimTimer = Math.max(0, this.castAnimTimer - dt);
    const targetBlend = moving ? 1 : 0;
    this.moveBlend += (targetBlend - this.moveBlend) * (1 - Math.exp(-dt * 12));
    if (moving) {
      const strideSpeed = this.hasteRemaining > 0 ? 12.2 : 8.6;
      this.walkPhase += dt * strideSpeed;
    }

    const haloSpeed =
      this.castAnimTimer > 0
        ? 4.4
        : this.recallElapsed >= 0 || this.shieldRemaining > 0
          ? 2.5
          : 1.05;
    const starsSpeed = this.castAnimTimer > 0 || this.recallElapsed >= 0 ? 2.6 : 0.85;
    this.haloAngle += dt * haloSpeed;
    this.starsAngle += dt * starsSpeed;

    const record = this.unitRecord;
    if (!record) return;
    const nodes = record.namedNodes;
    const rest = record.restPositions;

    const stride = Math.sin(this.walkPhase) * 0.52 * this.moveBlend;
    const castArc =
      this.castAnimTimer > 0 ? Math.sin((this.castAnimTimer / CAST_ANIM_DURATION) * Math.PI) : 0;

    const legL = nodes.get('leg_l');
    if (legL) {
      legL.transform.rotation.fromAxisAngle(Vector3.RIGHT, stride);
      legL.transform.markDirty();
    }
    const legR = nodes.get('leg_r');
    if (legR) {
      legR.transform.rotation.fromAxisAngle(Vector3.RIGHT, -stride);
      legR.transform.markDirty();
    }
    const armL = nodes.get('arm_l');
    if (armL) {
      const leftPitch = -stride * 0.58 - castArc * 0.45 + Math.sin(this.simTime * 2.2) * 0.04;
      armL.transform.rotation.fromAxisAngle(Vector3.RIGHT, leftPitch);
      armL.transform.markDirty();
    }
    const armR = nodes.get('arm_r');
    if (armR) {
      const rightPitch =
        castArc > 0 ? -castArc * 1.25 : stride * 0.58 + Math.sin(this.simTime * 2.2 + 0.6) * 0.05;
      armR.transform.rotation.fromAxisAngle(Vector3.RIGHT, rightPitch);
      armR.transform.markDirty();
    }
    const body = nodes.get('body');
    if (body) {
      const rPos = rest.get('body');
      if (rPos) {
        const idleFloat = Math.sin(this.simTime * 2.4) * 0.022 * (1 - this.moveBlend);
        const walkBob = Math.abs(Math.sin(this.walkPhase)) * 0.052 * this.moveBlend;
        body.transform.setPosition(rPos[0], rPos[1] + idleFloat + walkBob, rPos[2]);
      }
      body.transform.rotation.fromAxisAngle(Vector3.RIGHT, this.moveBlend * 0.07 + castArc * 0.1);
      body.transform.markDirty();
    }
    const head = nodes.get('head');
    if (head) {
      head.transform.rotation.fromAxisAngle(
        Vector3.UP,
        Math.sin(this.simTime * 1.5) * 0.07 * (1 - this.moveBlend),
      );
      head.transform.markDirty();
    }
    const halo = nodes.get('halo');
    if (halo) {
      halo.transform.rotation.fromAxisAngle(HALO_SPIN_AXIS, this.haloAngle);
      halo.transform.markDirty();
    }
    const stars = nodes.get('stars');
    if (stars) {
      const rPos = rest.get('stars');
      if (rPos) {
        const hover = Math.sin(this.simTime * 2.1) * 0.035;
        stars.transform.setPosition(rPos[0], rPos[1] + hover, rPos[2]);
      }
      stars.transform.rotation.fromAxisAngle(Vector3.UP, this.starsAngle);
      stars.transform.markDirty();
    }
  }

  public appendBillboards(out: InstancedBillboardBatch[]): void {
    if (this.fxEmitter.activeCount > 0) {
      out.push({
        id: 'sw:hero-fx-batch',
        instanceData: this.fxEmitter.getActiveInstanceSlice(),
        instanceCount: this.fxEmitter.activeCount,
        velocityData: this.fxEmitter.getActiveVelocitySlice(),
        blendMode: 'additive',
        shadingMode: 'spark',
        stretchFactor: 0.18,
        time: this.simTime,
        softFadeDistance: 0.3,
      });
    }
  }

  private initTargetableEntities(): void {
    // Red team structures from scene.json (towers, crystals, nexus); enemy units come from MinionWaveSystem
    for (const bld of this.config.placements) {
      if (bld.team !== 'red') continue;
      if (
        bld.role !== 'tower' &&
        bld.role !== 'tower_outer' &&
        bld.role !== 'tower_base' &&
        bld.role !== 'crystal' &&
        bld.role !== 'nexus'
      ) {
        continue;
      }
      const r = bld.footprint && bld.footprint.type === 'circle' ? bld.footprint.r : 2.6;
      const maxHp = bld.role === 'nexus' ? 3200 : bld.role === 'crystal' ? 1800 : 1400;
      this.targets.push({
        id: bld.id,
        label: bld.id,
        x: bld.pos[0],
        y: bld.pos[1],
        z: bld.pos[2],
        radius: r,
        team: 'red',
        kind: 'structure',
        alive: true,
        hp: maxHp,
        maxHp,
        respawnTimer: 0,
        node: null,
      });
    }
  }

  private moveAlongPath(dest: Vec3Like, dt: number): boolean {
    if (
      Math.hypot(dest.x - this.lastPathDestX, dest.z - this.lastPathDestZ) > 0.75 ||
      this.waypoints.length === 0
    ) {
      this.lastPathDestX = dest.x;
      this.lastPathDestZ = dest.z;
      const result = this.pathfinder.findPath(this.position.x, this.position.z, dest.x, dest.z, {
        snapBlockedEndpoints: true,
        maxSnapCells: 36,
      });
      if (result.found && result.waypoints.length > 0) {
        this.waypoints = [...result.waypoints];
      } else {
        this.waypoints = [];
        return false;
      }
    }

    const wp = this.waypoints[0];
    if (!wp) return false;
    const dx = wp.x - this.position.x;
    const dz = wp.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.35) {
      this.waypoints.shift();
      return this.waypoints.length > 0;
    }

    const speed = this.baseMoveSpeed * (this.hasteRemaining > 0 ? 1.45 : 1.0);
    const step = Math.min(dist, speed * dt);
    const nx = clamp(this.position.x + (dx / dist) * step, -116, 116);
    const nz = clamp(this.position.z + (dz / dist) * step, -17.6, 17.6);
    if (this.terrainSys.isWalkableAt(nx, nz)) {
      this.position.x = nx;
      this.position.z = nz;
    } else if (this.terrainSys.isWalkableAt(nx, this.position.z)) {
      this.position.x = nx;
    } else if (this.terrainSys.isWalkableAt(this.position.x, nz)) {
      this.position.z = nz;
    } else {
      this.waypoints = [];
      return false;
    }
    this.position.y = this.terrainSys.sampleGroundY(this.position.x, this.position.z);
    this.facingYaw = Math.atan2(dx, dz);
    return true;
  }

  private tryBasicAttack(target: TargetableEntity): void {
    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1e-3) this.facingYaw = Math.atan2(dx, dz);
    if (this.attackCooldown > 0) return;

    this.attackCooldown = 0.85;
    this.castAnimTimer = CAST_ANIM_DURATION;
    const dirX = dist > 1e-3 ? dx / dist : Math.sin(this.facingYaw);
    const dirZ = dist > 1e-3 ? dz / dist : Math.cos(this.facingYaw);
    this.spawnProjectile(
      this.position.x + dirX * 0.9,
      this.position.y + 1.5,
      this.position.z + dirZ * 0.9,
      dirX * 26,
      dirZ * 26,
      95,
      target.id,
      { r: 0.42, g: 0.9, b: 1.0, a: 1 },
      0.9,
    );
  }

  private spawnProjectile(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    damage: number,
    targetId: string | null,
    color: ColorLike,
    maxAge: number,
  ): void {
    const meshId = 'sw:proj-orb';
    if (!this.renderer.getMeshHandle(meshId)) {
      this.renderer.uploadMesh(
        createSphereGeometry({ radius: 0.34, widthSegments: 10, heightSegments: 8, id: meshId }),
      );
    }
    const matId = 'mat:sw-proj-orb';
    if (!this.materials.has(matId)) {
      this.materials.set(
        matId,
        new Material({
          id: matId,
          shadingModel: 'unlit',
          baseColor: color,
          emissiveColor: color,
          castShadow: false,
          receiveShadow: false,
        }),
      );
    }
    const handle = this.renderer.getMeshHandle(meshId);
    if (!handle) return;
    const node = this.scene.createNode({
      id: `sw-proj-${++this.projCounter}`,
      renderable: { meshId: handle.id, materialId: matId, castShadow: false, receiveShadow: false },
    });
    node.transform.setPosition(x, y, z);
    this.projectiles.push({
      node,
      x,
      y,
      z,
      vx,
      vz,
      speed: Math.hypot(vx, vz),
      damage,
      targetId,
      color,
      age: 0,
      maxAge,
    });
  }

  private updateProjectiles(dt: number, feedback: TacticalFeedbackRenderer): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p) continue;
      p.age += dt;
      const allTargets = this.getTargetableEntities();
      if (p.targetId) {
        const tgt = allTargets.find((t) => t.id === p.targetId && t.alive);
        if (tgt) {
          const dx = tgt.x - p.x;
          const dz = tgt.z - p.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 1e-3) {
            p.vx = (dx / dist) * p.speed;
            p.vz = (dz / dist) * p.speed;
          }
        }
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y = this.terrainSys.sampleGroundY(p.x, p.z) + 1.35;
      p.node.transform.setPosition(p.x, p.y, p.z);
      p.node.transform.markDirty();

      let hitEntity: TargetableEntity | null = null;
      for (const t of allTargets) {
        if (!t.alive || t.team !== 'red') continue;
        if (Math.hypot(t.x - p.x, t.z - p.z) <= t.radius + 0.85) {
          hitEntity = t;
          break;
        }
      }

      if (hitEntity || p.age >= p.maxAge) {
        if (hitEntity) {
          const hitMinion = this.minionWaves?.applyDamage(
            hitEntity.id,
            p.damage,
            feedback,
            '#7dd3fc',
            true,
          );
          if (!hitMinion) {
            const struct = this.targets.find((s) => s.id === hitEntity.id && s.alive);
            if (struct) this.damageTarget(struct, p.damage, feedback, '#7dd3fc');
          }
          feedback.spawnImpactRing(hitEntity.x, hitEntity.y, hitEntity.z, 1.8, p.color, 0.35);
        }
        p.node.setVisible(false);
        this.scene.root.removeChild(p.node);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private applyAreaDamage(
    cx: number,
    cz: number,
    radius: number,
    damage: number,
    feedback: TacticalFeedbackRenderer,
    textColor: string,
  ): number {
    let count =
      this.minionWaves?.applyAreaDamage(
        cx,
        cz,
        radius,
        damage,
        'blue',
        feedback,
        textColor,
        true,
      ) ?? 0;
    for (const t of this.targets) {
      if (!t.alive || t.team !== 'red') continue;
      if (Math.hypot(t.x - cx, t.z - cz) <= radius + t.radius) {
        this.damageTarget(t, damage, feedback, textColor);
        count++;
      }
    }
    return count;
  }

  private damageTarget(
    target: MutableTarget,
    amount: number,
    feedback: TacticalFeedbackRenderer,
    color: string,
  ): void {
    target.hp = Math.max(0, target.hp - amount);
    feedback.spawnFloatingText(
      target.x,
      target.y + 2.4,
      target.z,
      `-${amount}`,
      color,
      amount >= 200,
    );
    if (target.hp <= 0) {
      target.alive = false;
      target.respawnTimer = 6.0;
      target.node?.setVisible(false);
      feedback.spawnFloatingText(target.x, target.y + 3.1, target.z, '已击破!', '#fde047', true);
    }
  }
}
