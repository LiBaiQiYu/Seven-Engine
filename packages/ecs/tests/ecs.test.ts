import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  ECS_TOKEN,
  EcsModule,
  EcsWorld,
  defineComponent,
  entityGeneration,
  entityIndex,
} from '@ure/ecs';

const PosComp = defineComponent<{ x: number; y: number; z: number }>('Position');
const VelComp = defineComponent<{ vx: number; vy: number; vz: number }>('Velocity');
const HealthComp = defineComponent<{ hp: number; maxHp: number }>('Health');
const TagComp = defineComponent<{ kind: string }>('Tag');
const TransientComp = defineComponent<{ handle: object }>('TransientHandle', {
  serializable: false,
});

describe('@ure/ecs Sparse-Set World, Queries, CommandBuffer & Serialization', () => {
  it('enforces generational EntityId ABA safety and O(1) swap-and-pop component storage', () => {
    const world = new EcsWorld();
    const e0 = world.createEntity();
    const e1 = world.createEntity();
    const e2 = world.createEntity();

    expect(world.entityCount).toBe(3);
    expect(entityIndex(e0)).toBe(0);
    expect(entityGeneration(e0)).toBe(0);

    world.setComponent(e0, PosComp, { x: 1, y: 0, z: 0 });
    world.setComponent(e1, PosComp, { x: 2, y: 0, z: 0 });
    world.setComponent(e2, PosComp, { x: 3, y: 0, z: 0 });

    // Destroy middle entity e1 -> triggers swap-and-pop in PosComp store
    expect(world.destroyEntity(e1)).toBe(true);
    expect(world.isAlive(e1)).toBe(false);
    expect(world.getComponent(e1, PosComp)).toBeUndefined();
    expect(world.getComponent(e2, PosComp)?.x).toBe(3);

    // Next allocation reuses slot 1 with generation 1; stale handle e1 remains dead
    const e3 = world.createEntity();
    expect(entityIndex(e3)).toBe(1);
    expect(entityGeneration(e3)).toBe(1);
    expect(world.isAlive(e3)).toBe(true);
    expect(world.isAlive(e1)).toBe(false);

    world.setComponent(e3, PosComp, { x: 99, y: 0, z: 0 });
    expect(world.getComponent(e1, PosComp)).toBeUndefined();
    expect(world.getComponent(e3, PosComp)?.x).toBe(99);
  });

  it('executes zero-GC multi-component queries (1..4) and deferred CommandBuffer mutations safely', () => {
    const world = new EcsWorld();
    const entities = [];
    for (let i = 0; i < 10; i++) {
      const e = world.createEntity();
      entities.push(e);
      world.setComponent(e, PosComp, { x: i, y: 0, z: 0 });
      if (i % 2 === 0) world.setComponent(e, VelComp, { vx: 2, vy: 0, vz: 0 });
      if (i % 4 === 0) world.setComponent(e, HealthComp, { hp: 10, maxHp: 100 });
      if (i === 0) world.setComponent(e, TagComp, { kind: 'leader' });
    }

    const q2: number[] = [];
    world.forEach2(PosComp, VelComp, (e, pos, vel) => {
      pos.x += vel.vx;
      q2.push(entityIndex(e));
    });
    expect(q2.sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8]);

    let q4Count = 0;
    world.forEach4(PosComp, VelComp, HealthComp, TagComp, (_e, _p, _v, _h, tag) => {
      expect(tag.kind).toBe('leader');
      q4Count++;
    });
    expect(q4Count).toBe(1);

    // Dual-phase priority system + CommandBuffer despawn & spawn mid-iteration
    const executionOrder: string[] = [];
    world
      .addSystem({
        name: 'damage-late',
        phase: 'fixedUpdate',
        priority: 10,
        execute: (w, _dt, cmd) => {
          executionOrder.push('damage-late');
          w.forEach1(HealthComp, (e, h) => {
            if (h.hp <= 0) {
              cmd.despawn(e);
              cmd.spawn((spawned, target) => {
                target.setComponent(spawned, TagComp, { kind: 'loot' });
              });
            }
          });
        },
      })
      .addSystem({
        name: 'tick-early',
        phase: 'fixedUpdate',
        priority: -5,
        execute: (w) => {
          executionOrder.push('tick-early');
          w.forEach1(HealthComp, (_e, h) => {
            h.hp -= 10; // brings all 3 health entities (0, 4, 8) to 0
          });
        },
      });

    world.fixedUpdate(1 / 60);
    expect(executionOrder).toEqual(['tick-early', 'damage-late']);

    // 3 health entities despawned and replaced with 3 'loot' entities
    const lootEntities = world.queryEntities([TagComp]);
    expect(lootEntities).toHaveLength(3);
    for (const le of lootEntities) {
      expect(world.getComponent(le, TagComp)?.kind).toBe('loot');
    }
  });

  it('round-trips world state via serialize/deserialize while skipping non-serializable components', () => {
    const worldA = new EcsWorld();
    const e0 = worldA.createEntity();
    const e1 = worldA.createEntity();
    worldA.destroyEntity(e0);
    const e2 = worldA.createEntity(); // slot 0, gen 1

    worldA.setComponent(e1, PosComp, { x: 5, y: 1, z: -3 });
    worldA.setComponent(e1, TransientComp, { handle: { gpu: 123 } });
    worldA.setComponent(e2, PosComp, { x: -2, y: 4, z: 8 });
    worldA.setComponent(e2, HealthComp, { hp: 75, maxHp: 100 });

    const snap = worldA.serialize();
    expect(snap.components['TransientHandle']).toBeUndefined();

    const worldB = new EcsWorld();
    worldB.registerComponent(PosComp);
    worldB.registerComponent(HealthComp);
    worldB.registerComponent(TransientComp);
    worldB.deserialize(snap);

    expect(worldB.entityCount).toBe(2);
    expect(worldB.isAlive(e0)).toBe(false);
    expect(worldB.isAlive(e1)).toBe(true);
    expect(worldB.isAlive(e2)).toBe(true);
    expect(worldB.getComponent(e1, PosComp)).toEqual({ x: 5, y: 1, z: -3 });
    expect(worldB.getComponent(e1, TransientComp)).toBeUndefined();
    expect(worldB.getComponent(e2, HealthComp)).toEqual({ hp: 75, maxHp: 100 });
  });

  it('integrates EcsModule cleanly with Engine via ECS_TOKEN across fixedUpdate & update', async () => {
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new EcsModule());
    await engine.initialize();
    engine.start();

    const ecs = engine.resolve(ECS_TOKEN);
    const unit = ecs.createEntity();
    ecs.setComponent(unit, PosComp, { x: 0, y: 0, z: 0 });
    ecs.setComponent(unit, VelComp, { vx: 6, vy: 0, vz: 0 });
    ecs.addSystem({
      name: 'move',
      phase: 'fixedUpdate',
      execute: (w, dt) => {
        w.forEach2(PosComp, VelComp, (_e, p, v) => {
          p.x += v.vx * dt;
        });
      },
    });

    engine.tick(1 / 60);
    expect(ecs.getComponent(unit, PosComp)?.x).toBeCloseTo(0.1, 5);

    engine.dispose();
    expect(ecs.entityCount).toBe(0);
  });
});
