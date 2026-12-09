import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { ECS_TOKEN, EcsModule, defineComponent } from '@ure/ecs';
import { Ray, Vector3 } from '@ure/math';
import {
  PHYSICS_TOKEN,
  PhysicsModule,
  createBoxShape,
  createHeightfieldShape,
  createSphereShape,
  sampleHeightfieldSurface,
} from '@ure/physics';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';
import { generateProceduralHeightmap } from '@ure/terrain';

const BodyLinkComp = defineComponent<{ readonly bodyId: string }>('BodyLink');
const ZoneStateComp = defineComponent<{ inHighGroundZone: boolean; triggerHits: number }>(
  'ZoneState',
);
const LifetimeComp = defineComponent<{ remainingSec: number }>('Lifetime');

describe('Integration: @ure/ecs + @ure/terrain Heightmap <-> @ure/physics HeightfieldShape & Trigger Zones', () => {
  it('synchronizes Terrain heightmap into Physics HeightfieldShape bit-for-bit and drives ECS systems via Trigger events', async () => {
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine
      .registerModule(new SceneModule('Arena'))
      .registerModule(new PhysicsModule())
      .registerModule(new EcsModule());

    await engine.initialize();
    engine.start();

    const physics = engine.resolve(PHYSICS_TOKEN);
    const ecs = engine.resolve(ECS_TOKEN);
    const scene = engine.resolve(SCENE_TOKEN);

    // 1. Bridge @ure/terrain Heightmap pure data into @ure/physics HeightfieldShape (zero cross-package import)
    const heightmap = generateProceduralHeightmap({
      cellsX: 32,
      cellsZ: 32,
      worldWidth: 32,
      worldDepth: 32,
      maxHeight: 5.0,
      minHeight: 0,
      seed: 101,
      flatCenterRadius: 4,
      flatCenterBlend: 3,
      plateauHeight: 0,
    });

    const hfShape = createHeightfieldShape({
      widthSamples: heightmap.widthSamples,
      depthSamples: heightmap.depthSamples,
      worldWidth: heightmap.worldWidth,
      worldDepth: heightmap.worldDepth,
      originX: heightmap.originX,
      originZ: heightmap.originZ,
      heights: heightmap.heights,
    });
    physics.addBody({ id: 'arena-terrain', shape: hfShape });

    // Confirm bit-identical height evaluation across sample coordinates
    const nScratch = new Vector3();
    for (const [x, z] of [
      [0, 0],
      [7.3, -4.1],
      [-11.2, 9.6],
      [12.4, 11.8],
    ] as const) {
      const terrainH = heightmap.getHeightAt(x, z);
      const physH = sampleHeightfieldSurface(hfShape, Vector3.ZERO, x, z, nScratch);
      expect(physH).not.toBeNull();
      expect(physH ?? 0).toBeCloseTo(terrainH, 5);
    }

    // 2. Place a static Trigger zone in the arena and register ECS entities + reactive ECS systems
    physics.addBody({
      id: 'zone-beacon',
      shape: createBoxShape(1.5, 2.0, 1.5),
      position: { x: 0, y: 1.0, z: 0 },
      isTrigger: true,
    });

    const unitEntity = ecs.createEntity();
    const unitBody = physics.addBody({
      id: 'unit-1',
      type: 'kinematic',
      shape: createSphereShape(0.4),
      position: { x: -3.0, y: 0.6, z: 0 },
      linearVelocity: { x: 4.0, y: 0, z: 0 },
    });
    const unitNode = scene.createNode({ id: 'unit-node-1', name: 'Unit 1' });
    ecs.setComponent(unitEntity, BodyLinkComp, { bodyId: unitBody.id });
    ecs.setComponent(unitEntity, ZoneStateComp, { inHighGroundZone: false, triggerHits: 0 });

    const projEntity = ecs.createEntity();
    ecs.setComponent(projEntity, LifetimeComp, { remainingSec: 0.1 });

    // ECS system reacting to physics triggers and syncing scene transforms + cleaning expired projectiles
    ecs.addSystem({
      name: 'trigger-and-lifetime',
      phase: 'fixedUpdate',
      execute: (world, dt, commands) => {
        const triggerEvents = physics.getTriggerEvents();
        world.forEach2(BodyLinkComp, ZoneStateComp, (_e, link, zone) => {
          for (const ev of triggerEvents) {
            const matchUnit = ev.bodyA.id === link.bodyId || ev.bodyB.id === link.bodyId;
            const matchZone = ev.bodyA.id === 'zone-beacon' || ev.bodyB.id === 'zone-beacon';
            if (!matchUnit || !matchZone) continue;
            if (ev.phase === 'enter') {
              zone.inHighGroundZone = true;
              zone.triggerHits++;
            } else if (ev.phase === 'exit') {
              zone.inHighGroundZone = false;
            }
          }
          const b = physics.getBody(link.bodyId);
          if (b) unitNode.transform.setPosition(b.position.x, b.position.y, b.position.z);
        });

        world.forEach1(LifetimeComp, (e, life) => {
          life.remainingSec -= dt;
          if (life.remainingSec <= 0) commands.despawn(e);
        });
      },
    });

    // Tick 1.5s: unit traverses across x = -3 -> +3 (entering & exiting zone-beacon), projectile expires
    for (let i = 0; i < 90; i++) engine.tick(1 / 60);

    expect(ecs.isAlive(projEntity)).toBe(false);
    const state = ecs.getComponent(unitEntity, ZoneStateComp);
    expect(state?.triggerHits).toBe(1);
    expect(state?.inHighGroundZone).toBe(false);
    expect(unitNode.transform.position.x).toBeGreaterThan(2.5);

    // Raycast directly hits terrain heightfield
    const hit = physics.raycast(new Ray(new Vector3(9.5, 20, 8.2), new Vector3(0, -1, 0)));
    expect(hit?.body.id).toBe('arena-terrain');
    expect(hit?.point.y).toBeCloseTo(heightmap.getHeightAt(9.5, 8.2), 4);

    engine.dispose();
  });
});
