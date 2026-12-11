import type { IAudioSource, IAudioSystem } from '@ure/audio';
import { DebugDrawBuffer } from '@ure/debug';
import { type EcsWorld, type EntityId, defineComponent } from '@ure/ecs';
import { createBoxGeometry, createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { type Vec3Like, Vector3, clamp } from '@ure/math';
import type { NavigationSystem, RvoAgentInput } from '@ure/nav';
import type { ParticleSystem } from '@ure/particles';
import {
  type IPhysicsWorld,
  RigidBody,
  createHeightfieldShape,
  createSphereShape,
} from '@ure/physics';
import {
  type ForwardRenderer,
  Material,
  type PointLightData,
  createHologramParams,
  createPointLight,
  createProceduralPbrTextures,
  createStylizedMaterialParams,
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { checkHeightmapLineOfSight } from '@ure/terrain';
import type { ArenaMapData } from './arena-map';
import type { BlackHolePullSample } from './black-hole-ability';
import type { ArenaVisionSystem, MinimapUnitMarker, WardVisionEntry } from './vision-system';

export type CombatDamageKind = 'physical' | 'fire' | 'ice' | 'lightning' | 'void' | 'buff';

export interface CombatFeedbackEvent {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly text: string;
  readonly kind: CombatDamageKind;
  readonly critical?: boolean | undefined;
}

export interface EnemyHudSnapshot {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly trailHp: number;
  readonly visible: boolean;
  readonly trapped: boolean;
}

export interface WardHudSnapshot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly remaining: number;
  readonly maxDuration: number;
}

interface EnemyPatrolData {
  readonly name: string;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly speed: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  hp: number;
  readonly maxHp: number;
  trailHp: number;
  respawnTimer: number;
  trapped: boolean;
  visible: boolean;
  readonly node: SceneNode;
}

interface OrbData {
  readonly body: RigidBody;
  readonly node: SceneNode;
  ttl: number;
  hitOnce: boolean;
}

interface WardEntityData {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  remaining: number;
  readonly maxDuration: number;
  readonly node: SceneNode;
  readonly light: PointLightData;
}

const EnemyComp = defineComponent<EnemyPatrolData>('arena.enemy');
const OrbComp = defineComponent<OrbData>('arena.orb');
const WardComp = defineComponent<WardEntityData>('arena.ward');

const COLOR_LOS_CLEAR = { r: 0.22, g: 0.96, b: 0.48, a: 1 };
const COLOR_LOS_BLOCKED = { r: 1.0, g: 0.28, b: 0.28, a: 1 };
const COLOR_LOS_HIT = { r: 1.0, g: 0.72, b: 0.18, a: 1 };
const COLOR_NAV_PATH = { r: 0.24, g: 0.92, b: 1.0, a: 1 };

/**
 * ECS + Physics (`HeightfieldShape` + Trigger Rune + Bouncing Shock-Orbs) + High-Ground Enemy
 * visibility culling + Observer Wards for `apps/examples/elevation-arena`.
 */
export class ArenaEntityCoordinator {
  public readonly debugLines = new DebugDrawBuffer(512);
  public flyingBoostRemaining = 0;

  private readonly world: EcsWorld;
  private readonly scene: Scene;
  private readonly physics: IPhysicsWorld;
  private readonly renderer: ForwardRenderer;
  private readonly particles: ParticleSystem;
  private readonly map: ArenaMapData;
  private readonly materials: Map<string, Material>;

  private readonly runeNode: SceneNode;
  private readonly runeMat: Material;
  private readonly heroSensorBody: RigidBody;
  private readonly sfxChime: IAudioSource;
  private readonly sfxImpact: IAudioSource;
  private runeActive = true;
  private runeRespawnTimer = 0;
  private simTime = 0;

  private readonly enemyMarkers: MinimapUnitMarker[] = [];
  private readonly visibleEnemyPositions: Vec3Like[] = [];
  private readonly enemyHudSnapshots: EnemyHudSnapshot[] = [];
  private readonly wardHudSnapshots: WardHudSnapshot[] = [];
  private readonly wardEntries: WardVisionEntry[] = [];
  private readonly rvoAgentsScratch: RvoAgentInput[] = [];
  private readonly rvoOutScratch = new Float32Array(32);
  private orbCounter = 0;
  private wardCounter = 0;
  private onBannerMessage: ((msg: string) => void) | null = null;
  private onOrbImpact: ((x: number, z: number) => void) | null = null;
  private onCombatEvent: ((ev: CombatFeedbackEvent) => void) | null = null;

  public constructor(
    world: EcsWorld,
    scene: Scene,
    physics: IPhysicsWorld,
    renderer: ForwardRenderer,
    particles: ParticleSystem,
    audio: IAudioSystem,
    map: ArenaMapData,
    materials: Map<string, Material>,
    onBannerMessage?: (msg: string) => void,
    onOrbImpact?: (x: number, z: number) => void,
    onCombatEvent?: (ev: CombatFeedbackEvent) => void,
  ) {
    this.world = world;
    this.scene = scene;
    this.physics = physics;
    this.renderer = renderer;
    this.particles = particles;
    this.map = map;
    this.materials = materials;
    this.onBannerMessage = onBannerMessage ?? null;
    this.onOrbImpact = onOrbImpact ?? null;
    this.onCombatEvent = onCombatEvent ?? null;

    // 1. Exact Terrain HeightfieldCollider in @ure/physics (zero coupling to @ure/terrain)
    const hm = map.heightmap;
    const ground = new RigidBody({
      id: 'arena:terrain-heightfield',
      type: 'static',
      shape: createHeightfieldShape({
        widthSamples: hm.widthSamples,
        depthSamples: hm.depthSamples,
        worldWidth: hm.worldWidth,
        worldDepth: hm.worldDepth,
        heights: hm.heights,
        originX: hm.originX,
        originZ: hm.originZ,
      }),
      material: { friction: 0.45, restitution: 0.55 },
    });
    physics.addBody(ground);

    // 2. River Power Rune (Trigger Collider granting temporary Flying Vision Boost)
    const runeY = hm.getHeightAt(0, 0) + 0.55;
    const runeMesh = createSphereGeometry({
      radius: 0.42,
      widthSegments: 14,
      heightSegments: 10,
      id: 'arena:river-rune',
    });
    renderer.uploadMesh(runeMesh);
    const runeMat = new Material({
      id: 'mat:arena-rune',
      shadingModel: 'pbr',
      baseColor: { r: 0.28, g: 0.92, b: 1.0, a: 1 },
      emissiveColor: { r: 0.25, g: 0.85, b: 1.2, a: 1 },
      metallic: 0.25,
      roughness: 0.2,
      hologram: createHologramParams({
        strength: 0.82,
        color: { r: 0.24, g: 0.94, b: 1.0, a: 1 },
        scanlineDensity: 28,
        phase: 0,
      }),
    });
    this.runeMat = runeMat;
    materials.set(runeMat.id, runeMat);

    this.runeNode = scene.createNode({
      id: 'arena-river-rune',
      name: 'RiverPowerRune',
      renderable: {
        meshId: runeMesh.id,
        materialId: runeMat.id,
        localBounds: runeMesh.bounds,
        castShadow: false,
        receiveShadow: false,
      },
    });
    this.runeNode.transform.setPosition(0, runeY, 0);

    physics.addBody(
      new RigidBody({
        id: 'arena:river-rune-trigger',
        type: 'static',
        isTrigger: true,
        position: new Vector3(0, runeY, 0),
        shape: createSphereShape(1.1),
      }),
    );

    this.heroSensorBody = new RigidBody({
      id: 'arena:hero-sensor',
      type: 'kinematic',
      isTrigger: true,
      position: new Vector3(-1.4, 0.8, 1.4),
      shape: createSphereShape(0.65),
    });
    physics.addBody(this.heroSensorBody);

    this.sfxChime = audio.createSource({
      id: 'arena:sfx-chime',
      clipId: 'chime',
      volume: 0.35,
      spatial: true,
      loop: false,
    });
    this.sfxImpact = audio.createSource({
      id: 'arena:sfx-impact',
      clipId: 'impact',
      volume: 0.25,
      spatial: true,
      loop: false,
    });

    // Wire physics Trigger & Collision events via ECS fixedUpdate system
    world.addSystem({
      name: 'arena-physics-events',
      phase: 'fixedUpdate',
      priority: 10,
      execute: () => {
        for (const ev of physics.getTriggerEvents()) {
          if (ev.phase !== 'enter' || !this.runeActive) continue;
          const aId = ev.bodyA.id;
          const bId = ev.bodyB.id;
          const hitRune =
            (aId === 'arena:river-rune-trigger' && bId === 'arena:hero-sensor') ||
            (bId === 'arena:river-rune-trigger' && aId === 'arena:hero-sensor');
          if (hitRune) {
            this.runeActive = false;
            this.runeRespawnTimer = 10;
            this.runeNode.setVisible(false);
            this.flyingBoostRemaining = 5.5;
            this.spawnBurst(0, runeY + 0.3, 0, 48);
            this.sfxChime.stop();
            this.sfxChime.play();
            this.onCombatEvent?.({
              x: 0,
              y: runeY + 0.9,
              z: 0,
              text: '+高空视野 5.5s',
              kind: 'buff',
              critical: true,
            });
            this.onBannerMessage?.('✨ 拾取河道神符：获得 5.5 秒高空无遮挡视野！');
          }
        }

        for (const ev of physics.getCollisionEvents()) {
          if (ev.phase !== 'enter') continue;
          const a = ev.bodyA;
          const b = ev.bodyB;
          if (a.id.startsWith('orb:') || b.id.startsWith('orb:')) {
            const orb = a.id.startsWith('orb:') ? a : b;
            this.spawnBurst(orb.position.x, orb.position.y, orb.position.z, 18);
            this.onOrbImpact?.(orb.position.x, orb.position.z);
            this.sfxImpact.stop();
            this.sfxImpact.play();
          }
        }
      },
    });

    this.initSharedAssets();
    this.spawnInitialEnemies();
  }

  private initSharedAssets(): void {
    const enemyBody = createBoxGeometry({
      width: 0.72,
      height: 1.15,
      depth: 0.72,
      id: 'arena:enemy-body',
    });
    const enemyHead = createSphereGeometry({
      radius: 0.38,
      widthSegments: 12,
      heightSegments: 10,
      id: 'arena:enemy-head',
    });
    const orbMesh = createSphereGeometry({
      radius: 0.32,
      widthSegments: 12,
      heightSegments: 10,
      id: 'arena:shock-orb',
    });
    const wardStem = createCylinderGeometry({
      radiusTop: 0.14,
      radiusBottom: 0.22,
      height: 0.95,
      radialSegments: 8,
      id: 'arena:ward-stem',
    });
    const wardOrb = createSphereGeometry({
      radius: 0.28,
      widthSegments: 12,
      heightSegments: 10,
      id: 'arena:ward-eye',
    });
    this.renderer.uploadMesh(enemyBody);
    this.renderer.uploadMesh(enemyHead);
    this.renderer.uploadMesh(orbMesh);
    this.renderer.uploadMesh(wardStem);
    this.renderer.uploadMesh(wardOrb);

    const metalSet = createProceduralPbrTextures('arena:enemy-metal', 'forged-metal', 128);
    const metalAlbedo = this.renderer.uploadTexture(metalSet.albedo);
    const metalNormal = this.renderer.uploadTexture(metalSet.normal);
    const metalMr = this.renderer.uploadTexture(metalSet.metallicRoughness);

    const bronzeSet = createProceduralPbrTextures('arena:ward-bronze', 'oxidized-bronze', 128);
    const bronzeAlbedo = this.renderer.uploadTexture(bronzeSet.albedo);
    const bronzeNormal = this.renderer.uploadTexture(bronzeSet.normal);
    const bronzeMr = this.renderer.uploadTexture(bronzeSet.metallicRoughness);

    this.materials.set(
      'mat:arena-enemy-armor',
      new Material({
        id: 'mat:arena-enemy-armor',
        shadingModel: 'pbr',
        baseColor: { r: 0.68, g: 0.11, b: 0.14, a: 1 },
        baseColorTexture: metalAlbedo,
        normalTexture: metalNormal,
        normalScale: 1.25,
        metallicRoughnessTexture: metalMr,
        emissiveColor: { r: 0.1, g: 0.015, b: 0.02, a: 1 },
        metallic: 0.62,
        roughness: 0.42,
        stylized: createStylizedMaterialParams({
          triplanarScale: 1.2,
          gradientStrength: 0.62,
          gradientMinY: -0.58,
          gradientMaxY: 0.58,
          gradientBottomColor: { r: 0.54, g: 0.56, b: 0.64, a: 1 },
          gradientTopColor: { r: 1.15, g: 1.08, b: 1.02, a: 1 },
          rimColor: { r: 1.0, g: 0.3, b: 0.22, a: 1 },
          rimIntensity: 0.68,
          rimPower: 2.8,
          rimSkyBias: 0.58,
          highlightColor: { r: 1.0, g: 0.36, b: 0.18, a: 1 },
          highlightIntensity: 0,
        }),
      }),
    );
    this.materials.set(
      'mat:arena-enemy-visor',
      new Material({
        id: 'mat:arena-enemy-visor',
        shadingModel: 'pbr',
        baseColor: { r: 1.0, g: 0.65, b: 0.25, a: 1 },
        emissiveColor: { r: 0.95, g: 0.35, b: 0.12, a: 1 },
        metallic: 0.2,
        roughness: 0.25,
        stylized: createStylizedMaterialParams({
          rimColor: { r: 1.0, g: 0.45, b: 0.22, a: 1 },
          rimIntensity: 0.85,
          rimPower: 2.4,
          highlightColor: { r: 1.0, g: 0.42, b: 0.18, a: 1 },
          highlightIntensity: 0,
        }),
      }),
    );
    this.materials.set(
      'mat:arena-orb',
      new Material({
        id: 'mat:arena-orb',
        shadingModel: 'pbr',
        baseColor: { r: 0.32, g: 0.84, b: 1.0, a: 1 },
        emissiveColor: { r: 0.35, g: 0.92, b: 1.35, a: 1 },
        metallic: 0.15,
        roughness: 0.2,
      }),
    );
    this.materials.set(
      'mat:arena-ward-gold',
      new Material({
        id: 'mat:arena-ward-gold',
        shadingModel: 'pbr',
        baseColor: { r: 1.0, g: 0.88, b: 0.48, a: 1 },
        baseColorTexture: bronzeAlbedo,
        normalTexture: bronzeNormal,
        normalScale: 1.2,
        metallicRoughnessTexture: bronzeMr,
        emissiveColor: { r: 0.68, g: 0.48, b: 0.12, a: 1 },
        metallic: 0.72,
        roughness: 0.36,
        stylized: createStylizedMaterialParams({
          triplanarScale: 1.3,
          clearcoat: 0.4,
          clearcoatRoughness: 0.16,
          rimColor: { r: 1.0, g: 0.88, b: 0.42, a: 1 },
          rimIntensity: 0.62,
          rimPower: 2.8,
        }),
      }),
    );
  }

  private spawnInitialEnemies(): void {
    const patrols: readonly [string, number, number, number, number, number][] = [
      ['Dire High-Ground Scout', 7.4, -7.8, 10.6, -5.2, 0.42],
      ['Radiant High-Ground Sentinel', -7.2, 7.6, -10.5, 5.0, 0.38],
      ['River Stalker', 3.4, 3.4, 0.8, 1.1, 0.5],
    ];

    const bodyHandle = this.renderer.getMeshHandle('arena:enemy-body');
    const headHandle = this.renderer.getMeshHandle('arena:enemy-head');
    if (!bodyHandle || !headHandle) return;

    for (const [name, ax, az, bx, bz, speed] of patrols) {
      const root = this.scene.createNode({ id: `enemy:${name}`, name });
      const bodyNode = this.scene.createNode(
        {
          id: `enemy:${name}:body`,
          renderable: {
            meshId: bodyHandle.id,
            materialId: 'mat:arena-enemy-armor',
            castShadow: true,
            receiveShadow: true,
          },
        },
        root,
      );
      bodyNode.transform.setPosition(0, 0.6, 0);

      const headNode = this.scene.createNode(
        {
          id: `enemy:${name}:head`,
          renderable: {
            meshId: headHandle.id,
            materialId: 'mat:arena-enemy-visor',
            castShadow: true,
            receiveShadow: true,
          },
        },
        root,
      );
      headNode.transform.setPosition(0, 1.42, 0);

      const entity = this.world.createEntity();
      const y = this.map.heightmap.getHeightAt(ax, az);
      root.transform.setPosition(ax, y, az);
      this.world.setComponent(entity, EnemyComp, {
        name,
        ax,
        az,
        bx,
        bz,
        speed,
        phase: 0,
        x: ax,
        y,
        z: az,
        vx: 0,
        vz: 0,
        hp: 1000,
        maxHp: 1000,
        trailHp: 1000,
        respawnTimer: 0,
        trapped: false,
        visible: false,
        node: root,
      });
    }
  }

  public placeWard(x: number, z: number): void {
    const y = this.map.heightmap.getHeightAt(x, z);
    const id = ++this.wardCounter;
    const root = this.scene.createNode({ id: `ward-${id}`, name: `Ward-${id}` });
    root.transform.setPosition(x, y, z);

    const stem = this.scene.createNode(
      {
        id: `ward-${id}:stem`,
        renderable: {
          meshId: 'arena:ward-stem',
          materialId: 'mat:arena-ward-gold',
          castShadow: true,
          receiveShadow: true,
        },
      },
      root,
    );
    stem.transform.setPosition(0, 0.48, 0);

    const eye = this.scene.createNode(
      {
        id: `ward-${id}:eye`,
        renderable: {
          meshId: 'arena:ward-eye',
          materialId: 'mat:arena-ward-gold',
          castShadow: true,
          receiveShadow: false,
        },
      },
      root,
    );
    eye.transform.setPosition(0, 1.24, 0);

    const light = createPointLight(
      { x, y: y + 1.4, z },
      { r: 1.0, g: 0.84, b: 0.36, a: 1 },
      5.5,
      8.5,
      `ward-light-${id}`,
    );
    if (this.renderer.environment.pointLights.length < 32) {
      this.renderer.environment.pointLights.push(light);
    }

    const e = this.world.createEntity();
    this.world.setComponent(e, WardComp, {
      x,
      y,
      z,
      radius: 9.8,
      remaining: 90,
      maxDuration: 90,
      node: root,
      light,
    });

    this.spawnBurst(x, y + 1.0, z, 28);
    this.sfxChime.position.set(x, y + 1.0, z);
    this.sfxChime.stop();
    this.sfxChime.play();
    this.onCombatEvent?.({
      x,
      y: y + 1.5,
      z,
      text: '👁 守卫就位',
      kind: 'buff',
    });
    this.onBannerMessage?.(`👁 已在 ${this.map.classifyElevation(y)} 放置侦查守卫`);
  }

  public clearWards(): void {
    const toDestroy: EntityId[] = [];
    this.world.forEach1(WardComp, (entity, ward) => {
      this.scene.destroyNode(ward.node);
      const idx = this.renderer.environment.pointLights.indexOf(ward.light);
      if (idx >= 0) this.renderer.environment.pointLights.splice(idx, 1);
      toDestroy.push(entity);
    });
    for (const e of toDestroy) this.world.destroyEntity(e);
    this.onBannerMessage?.('已清除全部侦查守卫');
  }

  public castShockOrb(origin: Vector3, yaw: number): void {
    const id = `orb:${++this.orbCounter}`;
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const startX = origin.x + dirX * 0.9;
    const startY = origin.y + 1.35;
    const startZ = origin.z + dirZ * 0.9;

    const body = new RigidBody({
      id,
      type: 'dynamic',
      mass: 1.1,
      position: new Vector3(startX, startY, startZ),
      shape: createSphereShape(0.32),
      material: { friction: 0.3, restitution: 0.65 },
      linearDamping: 0.08,
    });
    body.linearVelocity.set(dirX * 11.5, 4.2, dirZ * 11.5);
    this.physics.addBody(body);

    const node = this.scene.createNode({
      id,
      name: id,
      renderable: {
        meshId: 'arena:shock-orb',
        materialId: 'mat:arena-orb',
        castShadow: true,
        receiveShadow: false,
      },
    });
    node.transform.setPosition(startX, startY, startZ);

    const e = this.world.createEntity();
    this.world.setComponent(e, OrbComp, { body, node, ttl: 4.5, hitOnce: false });
    this.spawnBurst(startX, startY, startZ, 22);
    this.sfxImpact.position.set(startX, startY, startZ);
    this.sfxImpact.stop();
    this.sfxImpact.play();
  }

  /** Apply tactical AoE/skill damage to alive enemies within `radius` and emit floating combat numbers. */
  public applyAreaDamage(
    cx: number,
    cz: number,
    radius: number,
    amount: number,
    kind: CombatDamageKind,
    statusTag?: string,
  ): number {
    let hitCount = 0;
    const rSq = radius * radius;
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      if (enemy.respawnTimer > 0) return;
      const dx = enemy.x - cx;
      const dz = enemy.z - cz;
      if (dx * dx + dz * dz > rSq) return;
      hitCount++;
      const dealt = Math.round(amount);
      enemy.hp = Math.max(0, enemy.hp - dealt);
      const killed = enemy.hp <= 0;
      if (killed) {
        enemy.respawnTimer = 6.0;
        enemy.node.setVisible(false);
        this.spawnBurst(enemy.x, enemy.y + 0.9, enemy.z, 34);
      }
      if (enemy.visible || killed) {
        const suffix = killed ? ' 击杀!' : statusTag ? ` ${statusTag}` : '';
        this.onCombatEvent?.({
          x: enemy.x,
          y: enemy.y + 1.95,
          z: enemy.z,
          text: `-${dealt}${suffix}`,
          kind,
          critical: killed || dealt >= 240,
        });
      }
    });
    return hitCount;
  }

  /** Compute RVO crowd-avoidance velocities for hero (index 0) and alive enemy units. */
  public solveCrowdRvo(
    nav: NavigationSystem,
    heroPos: Vec3Like,
    heroVel: { readonly x: number; readonly z: number },
    heroPrefVel: { readonly x: number; readonly z: number },
  ): { readonly vx: number; readonly vz: number } {
    this.rvoAgentsScratch.length = 0;
    this.rvoAgentsScratch.push({
      id: 'hero',
      x: heroPos.x,
      z: heroPos.z,
      vx: heroVel.x,
      vz: heroVel.z,
      prefVx: heroPrefVel.x,
      prefVz: heroPrefVel.z,
      radius: 0.56,
      maxSpeed: 5.4,
    });
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      if (enemy.respawnTimer > 0) return;
      this.rvoAgentsScratch.push({
        id: enemy.name,
        x: enemy.x,
        z: enemy.z,
        vx: enemy.vx,
        vz: enemy.vz,
        prefVx: enemy.vx,
        prefVz: enemy.vz,
        radius: 0.54,
        maxSpeed: 3.6,
      });
    });
    nav.crowdSolver.computeVelocities(this.rvoAgentsScratch, this.rvoOutScratch);
    return {
      vx: this.rvoOutScratch[0] ?? heroPrefVel.x,
      vz: this.rvoOutScratch[1] ?? heroPrefVel.z,
    };
  }

  public update(
    deltaTime: number,
    heroPos: Vector3,
    vision: ArenaVisionSystem,
    debugEnabled: boolean,
    sampleGravityPull?: (x: number, z: number) => BlackHolePullSample | null,
    heroPath?: readonly { readonly x: number; readonly z: number }[],
  ): {
    readonly visibleEnemies: number;
    readonly totalEnemies: number;
    readonly wardCount: number;
  } {
    const dt = Math.min(0.05, Math.max(0, deltaTime));
    this.simTime += dt;

    if (this.flyingBoostRemaining > 0) {
      this.flyingBoostRemaining = Math.max(0, this.flyingBoostRemaining - dt);
    }

    this.heroSensorBody.position.set(heroPos.x, heroPos.y + 0.65, heroPos.z);
    if (!this.runeActive) {
      this.runeRespawnTimer -= dt;
      if (this.runeRespawnTimer <= 0) {
        this.runeActive = true;
        this.runeNode.setVisible(true);
      }
    } else {
      const baseY = this.map.heightmap.getHeightAt(0, 0) + 0.58;
      this.runeNode.transform.setPosition(0, baseY + Math.sin(this.simTime * 3.2) * 0.14, 0);
      if (this.runeMat.hologram) {
        this.runeMat.hologram.phase = this.simTime;
      }
    }

    this.enemyMarkers.length = 0;
    this.visibleEnemyPositions.length = 0;
    this.enemyHudSnapshots.length = 0;
    let visibleEnemies = 0;
    let totalEnemies = 0;
    const arenaLimit = this.map.worldSize * 0.5 - 1.4;
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      totalEnemies++;
      if (enemy.respawnTimer > 0) {
        enemy.respawnTimer -= dt;
        enemy.visible = false;
        enemy.node.setVisible(false);
        if (enemy.respawnTimer <= 0) {
          enemy.hp = enemy.maxHp;
          enemy.trailHp = enemy.maxHp;
          enemy.x = enemy.ax;
          enemy.z = enemy.az;
          enemy.phase = 0;
          enemy.trapped = false;
        }
        return;
      }

      const prevX = enemy.x;
      const prevZ = enemy.z;
      const pull = sampleGravityPull?.(enemy.x, enemy.z) ?? null;
      enemy.trapped = Boolean(pull?.immobilized);
      if (!enemy.trapped) {
        // Steer naturally toward patrol waypoint so gravitational pull genuinely displaces enemies
        enemy.phase += dt * enemy.speed;
        const t = 0.5 - 0.5 * Math.cos(enemy.phase);
        const targetX = enemy.ax + (enemy.bx - enemy.ax) * t;
        const targetZ = enemy.az + (enemy.bz - enemy.az) * t;
        const dx = targetX - enemy.x;
        const dz = targetZ - enemy.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.02) {
          const step = Math.min(dist, 3.6 * dt);
          enemy.x += (dx / dist) * step;
          enemy.z += (dz / dist) * step;
        }
      }
      if (pull) {
        enemy.x = clamp(enemy.x + pull.pullX * dt, -arenaLimit, arenaLimit);
        enemy.z = clamp(enemy.z + pull.pullZ * dt, -arenaLimit, arenaLimit);
        if (enemy.trapped) {
          // Gentle continuous gravity crush DoT inside the Black Hole bind core
          enemy.hp = Math.max(1, enemy.hp - 55 * dt);
        }
      }
      enemy.vx = dt > 1e-4 ? (enemy.x - prevX) / dt : 0;
      enemy.vz = dt > 1e-4 ? (enemy.z - prevZ) / dt : 0;
      enemy.y = this.map.heightmap.getHeightAt(enemy.x, enemy.z);

      // Slow regen out of combat + smooth white delayed-damage trailing HP bar
      if (!enemy.trapped && enemy.hp < enemy.maxHp) {
        enemy.hp = Math.min(enemy.maxHp, enemy.hp + 12 * dt);
      }
      if (enemy.trailHp > enemy.hp) {
        enemy.trailHp = Math.max(enemy.hp, enemy.trailHp - 280 * dt);
      } else {
        enemy.trailHp = enemy.hp;
      }

      enemy.visible = vision.isPointVisible(enemy.x, enemy.z, 0.28);
      enemy.node.setVisible(enemy.visible);
      const liftY = enemy.trapped
        ? 0.34 + Math.sin(this.simTime * 11 + enemy.x) * 0.08
        : Math.abs(Math.sin(this.simTime * 5)) * 0.08;
      enemy.node.transform.setPosition(enemy.x, enemy.y + liftY, enemy.z);
      if (enemy.visible) {
        visibleEnemies++;
        this.visibleEnemyPositions.push({ x: enemy.x, y: enemy.y, z: enemy.z });
      }
      this.enemyHudSnapshots.push({
        name: enemy.name,
        x: enemy.x,
        y: enemy.y + liftY,
        z: enemy.z,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        trailHp: enemy.trailHp,
        visible: enemy.visible,
        trapped: enemy.trapped,
      });
      this.enemyMarkers.push({ x: enemy.x, z: enemy.z, visible: enemy.visible });
    });

    const expiredOrbs: EntityId[] = [];
    this.world.forEach1(OrbComp, (entity, orb) => {
      orb.ttl -= dt;
      const ox = orb.body.position.x;
      const oy = orb.body.position.y;
      const oz = orb.body.position.z;
      orb.node.transform.setPosition(ox, oy, oz);
      if (!orb.hitOnce) {
        const hits = this.applyAreaDamage(ox, oz, 1.35, 165, 'physical');
        if (hits > 0) {
          orb.hitOnce = true;
          this.spawnBurst(ox, oy, oz, 22);
          this.onOrbImpact?.(ox, oz);
        }
      }
      if (orb.ttl <= 0) {
        this.scene.destroyNode(orb.node);
        this.physics.removeBody(orb.body.id);
        expiredOrbs.push(entity);
      }
    });
    for (const e of expiredOrbs) this.world.destroyEntity(e);

    this.wardEntries.length = 0;
    this.wardHudSnapshots.length = 0;
    const expiredWards: EntityId[] = [];
    this.world.forEach1(WardComp, (entity, ward) => {
      ward.remaining -= dt;
      if (ward.remaining <= 0) {
        this.scene.destroyNode(ward.node);
        const idx = this.renderer.environment.pointLights.indexOf(ward.light);
        if (idx >= 0) this.renderer.environment.pointLights.splice(idx, 1);
        expiredWards.push(entity);
        return;
      }
      const bob = Math.sin(this.simTime * 3.8 + ward.x) * 0.08;
      ward.node.transform.setPosition(ward.x, ward.y + bob, ward.z);
      this.wardEntries.push({ x: ward.x, z: ward.z, radius: ward.radius });
      this.wardHudSnapshots.push({
        x: ward.x,
        y: ward.y + bob,
        z: ward.z,
        remaining: ward.remaining,
        maxDuration: ward.maxDuration,
      });
    });
    for (const e of expiredWards) this.world.destroyEntity(e);

    this.debugLines.clear();
    if (debugEnabled) {
      const eyeY = heroPos.y + 0.9;
      this.world.forEach1(EnemyComp, (_entity, enemy) => {
        if (enemy.respawnTimer > 0) return;
        const tgtY = enemy.y + 0.85;
        const los = checkHeightmapLineOfSight(
          this.map.heightmap,
          heroPos.x,
          eyeY,
          heroPos.z,
          enemy.x,
          tgtY,
          enemy.z,
          { extraHeightAt: this.map.extraHeightAt },
        );
        if (los.visible) {
          this.debugLines.drawLine(
            { x: heroPos.x, y: eyeY, z: heroPos.z },
            { x: enemy.x, y: tgtY, z: enemy.z },
            COLOR_LOS_CLEAR,
          );
        } else {
          const hitX = heroPos.x + (enemy.x - heroPos.x) * los.occluderT;
          const hitY = eyeY + (tgtY - eyeY) * los.occluderT;
          const hitZ = heroPos.z + (enemy.z - heroPos.z) * los.occluderT;
          this.debugLines.drawLine(
            { x: heroPos.x, y: eyeY, z: heroPos.z },
            { x: hitX, y: hitY, z: hitZ },
            COLOR_LOS_BLOCKED,
          );
          this.debugLines.drawLine(
            { x: hitX, y: hitY - 0.5, z: hitZ },
            { x: hitX, y: hitY + 0.9, z: hitZ },
            COLOR_LOS_HIT,
          );
        }
      });

      // Draw live @ure/nav smoothed A* path polyline when Debug mode is enabled
      if (heroPath && heroPath.length > 0) {
        let px = heroPos.x;
        let pz = heroPos.z;
        let py = heroPos.y + 0.22;
        for (let i = 0; i < heroPath.length; i++) {
          const wp = heroPath[i];
          if (!wp) continue;
          const wy = this.map.heightmap.getHeightAt(wp.x, wp.z) + 0.22;
          this.debugLines.drawLine(
            { x: px, y: py, z: pz },
            { x: wp.x, y: wy, z: wp.z },
            COLOR_NAV_PATH,
          );
          px = wp.x;
          py = wy;
          pz = wp.z;
        }
      }
    }

    return { visibleEnemies, totalEnemies, wardCount: this.wardEntries.length };
  }

  public getEnemyHudSnapshots(): readonly EnemyHudSnapshot[] {
    return this.enemyHudSnapshots;
  }

  public getWardHudSnapshots(): readonly WardHudSnapshot[] {
    return this.wardHudSnapshots;
  }

  public get isRuneActive(): boolean {
    return this.runeActive;
  }

  public getVisibleEnemyPositions(): readonly Vec3Like[] {
    return this.visibleEnemyPositions;
  }

  public getWardEntries(): readonly WardVisionEntry[] {
    return this.wardEntries;
  }

  public getEnemyMarkers(): readonly MinimapUnitMarker[] {
    return this.enemyMarkers;
  }

  public findVisibleEnemyAt(
    worldX: number,
    worldZ: number,
    pickRadius: number = 1.35,
  ): {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null {
    let best: {
      readonly name: string;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    } | null = null;
    let bestDist = pickRadius;
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      if (!enemy.visible) return;
      const d = Math.hypot(enemy.x - worldX, enemy.z - worldZ);
      if (d <= bestDist) {
        bestDist = d;
        best = { name: enemy.name, x: enemy.x, y: enemy.y, z: enemy.z };
      }
    });
    return best;
  }

  public getVisibleEnemyByName(name: string | null): {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null {
    if (!name) return null;
    let found: {
      readonly name: string;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    } | null = null;
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      if (enemy.visible && enemy.name === name) {
        found = { name: enemy.name, x: enemy.x, y: enemy.y, z: enemy.z };
      }
    });
    return found;
  }

  /** Update interactive crimson Fresnel hover highlight on enemy units near the ray hit point. */
  public updateHoverHighlight(
    worldX: number | null,
    worldZ: number | null,
  ): {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null {
    const hovered =
      worldX !== null && worldZ !== null ? this.findVisibleEnemyAt(worldX, worldZ, 1.3) : null;
    const armor = this.materials.get('mat:arena-enemy-armor')?.stylized;
    const visor = this.materials.get('mat:arena-enemy-visor')?.stylized;
    if (armor) armor.highlightIntensity = hovered ? 1.55 : 0;
    if (visor) visor.highlightIntensity = hovered ? 1.35 : 0;
    return hovered;
  }

  private spawnBurst(x: number, y: number, z: number, count: number): void {
    const emitter = this.particles.getEmitter('arena:burst');
    if (!emitter) return;
    emitter.position.set(x, y, z);
    emitter.burst(count);
  }
}
