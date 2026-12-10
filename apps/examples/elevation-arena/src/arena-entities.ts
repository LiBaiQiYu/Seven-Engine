import type { IAudioSource, IAudioSystem } from '@ure/audio';
import { DebugDrawBuffer } from '@ure/debug';
import { type EcsWorld, type EntityId, defineComponent } from '@ure/ecs';
import { createBoxGeometry, createCylinderGeometry, createSphereGeometry } from '@ure/geometry';
import { type Vec3Like, Vector3, clamp } from '@ure/math';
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
} from '@ure/renderer-core';
import type { Scene, SceneNode } from '@ure/scene';
import { checkHeightmapLineOfSight } from '@ure/terrain';
import type { ArenaMapData } from './arena-map';
import type { BlackHolePullSample } from './black-hole-ability';
import type { ArenaVisionSystem, MinimapUnitMarker, WardVisionEntry } from './vision-system';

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
  visible: boolean;
  readonly node: SceneNode;
}

interface OrbData {
  readonly body: RigidBody;
  readonly node: SceneNode;
  ttl: number;
}

interface WardEntityData {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly node: SceneNode;
  readonly light: PointLightData;
}

const EnemyComp = defineComponent<EnemyPatrolData>('arena.enemy');
const OrbComp = defineComponent<OrbData>('arena.orb');
const WardComp = defineComponent<WardEntityData>('arena.ward');

const COLOR_LOS_CLEAR = { r: 0.22, g: 0.96, b: 0.48, a: 1 };
const COLOR_LOS_BLOCKED = { r: 1.0, g: 0.28, b: 0.28, a: 1 };
const COLOR_LOS_HIT = { r: 1.0, g: 0.72, b: 0.18, a: 1 };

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
  private readonly wardEntries: WardVisionEntry[] = [];
  private orbCounter = 0;
  private wardCounter = 0;
  private onBannerMessage: ((msg: string) => void) | null = null;
  private onOrbImpact: ((x: number, z: number) => void) | null = null;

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

    this.materials.set(
      'mat:arena-enemy-armor',
      new Material({
        id: 'mat:arena-enemy-armor',
        shadingModel: 'pbr',
        baseColor: { r: 0.85, g: 0.16, b: 0.24, a: 1 },
        emissiveColor: { r: 0.24, g: 0.03, b: 0.06, a: 1 },
        metallic: 0.42,
        roughness: 0.38,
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
        baseColor: { r: 1.0, g: 0.82, b: 0.28, a: 1 },
        emissiveColor: { r: 0.85, g: 0.62, b: 0.14, a: 1 },
        metallic: 0.55,
        roughness: 0.28,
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
    if (this.renderer.environment.pointLights.length < 4) {
      this.renderer.environment.pointLights.push(light);
    }

    const e = this.world.createEntity();
    this.world.setComponent(e, WardComp, {
      x,
      y,
      z,
      radius: 9.8,
      node: root,
      light,
    });

    this.spawnBurst(x, y + 1.0, z, 28);
    this.sfxChime.stop();
    this.sfxChime.play();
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
    this.world.setComponent(e, OrbComp, { body, node, ttl: 4.5 });
    this.spawnBurst(startX, startY, startZ, 22);
    this.sfxImpact.stop();
    this.sfxImpact.play();
  }

  public update(
    deltaTime: number,
    heroPos: Vector3,
    vision: ArenaVisionSystem,
    debugEnabled: boolean,
    sampleGravityPull?: (x: number, z: number) => BlackHolePullSample | null,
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
    let visibleEnemies = 0;
    let totalEnemies = 0;
    const arenaLimit = this.map.worldSize * 0.5 - 1.4;
    this.world.forEach1(EnemyComp, (_entity, enemy) => {
      totalEnemies++;
      const pull = sampleGravityPull?.(enemy.x, enemy.z) ?? null;
      if (!pull?.immobilized) {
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
      }
      enemy.y = this.map.heightmap.getHeightAt(enemy.x, enemy.z);

      enemy.visible = vision.isPointVisible(enemy.x, enemy.z, 0.28);
      enemy.node.setVisible(enemy.visible);
      const liftY = pull?.immobilized
        ? 0.34 + Math.sin(this.simTime * 11 + enemy.x) * 0.08
        : Math.abs(Math.sin(this.simTime * 5)) * 0.08;
      enemy.node.transform.setPosition(enemy.x, enemy.y + liftY, enemy.z);
      if (enemy.visible) {
        visibleEnemies++;
        this.visibleEnemyPositions.push({ x: enemy.x, y: enemy.y, z: enemy.z });
      }
      this.enemyMarkers.push({ x: enemy.x, z: enemy.z, visible: enemy.visible });
    });

    const expiredOrbs: EntityId[] = [];
    this.world.forEach1(OrbComp, (entity, orb) => {
      orb.ttl -= dt;
      orb.node.transform.setPosition(orb.body.position.x, orb.body.position.y, orb.body.position.z);
      if (orb.ttl <= 0) {
        this.scene.destroyNode(orb.node);
        this.physics.removeBody(orb.body.id);
        expiredOrbs.push(entity);
      }
    });
    for (const e of expiredOrbs) this.world.destroyEntity(e);

    this.wardEntries.length = 0;
    this.world.forEach1(WardComp, (_entity, ward) => {
      const bob = Math.sin(this.simTime * 3.8 + ward.x) * 0.08;
      ward.node.transform.setPosition(ward.x, ward.y + bob, ward.z);
      this.wardEntries.push({ x: ward.x, z: ward.z, radius: ward.radius });
    });

    this.debugLines.clear();
    if (debugEnabled) {
      const eyeY = heroPos.y + 0.9;
      this.world.forEach1(EnemyComp, (_entity, enemy) => {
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
    }

    return { visibleEnemies, totalEnemies, wardCount: this.wardEntries.length };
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

  private spawnBurst(x: number, y: number, z: number, count: number): void {
    const emitter = this.particles.getEmitter('arena:burst');
    if (!emitter) return;
    emitter.position.set(x, y, z);
    emitter.burst(count);
  }
}
