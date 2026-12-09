# `@ure/ecs` 与 `@ure/physics` 高度场/触发器 API 参考

对应架构决策：[ADR-0012](../adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)

---

## 1. `@ure/ecs` — 稀疏集数据驱动运行时

```ts
import { ECS_TOKEN, EcsModule, EcsWorld, defineComponent } from '@ure/ecs';

const Position = defineComponent<{ x: number; y: number; z: number }>('Position');
const Velocity = defineComponent<{ vx: number; vy: number; vz: number }>('Velocity');
const TransientGpu = defineComponent<{ handle: object }>('TransientGpu', { serializable: false });

engine.registerModule(new EcsModule());
const ecs = engine.resolve(ECS_TOKEN);

const entity = ecs.createEntity();
ecs.setComponent(entity, Position, { x: 0, y: 0, z: 0 });
ecs.setComponent(entity, Velocity, { vx: 5, vy: 0, vz: 0 });

ecs.addSystem({
  name: 'movement',
  phase: 'fixedUpdate',
  priority: 0,
  execute: (world, dt, commands) => {
    world.forEach2(Position, Velocity, (e, p, v) => {
      p.x += v.vx * dt;
      if (p.x > 50) commands.despawn(e); // 安全延迟销毁
    });
  },
});

const snapshot = ecs.serialize(); // 联机/回放/存档确定性快照
```

- **代际实体句柄**：`EntityId` 打包 20-bit 索引 + 11-bit 代际计数，零对象分配，杜绝悬空引用。
- **零 GC 查询**：`forEach1`..`forEach4` 与 `queryEntities(defs, outBuffer)` 自动选择最小组件池驱动遍历。
- **`CommandBuffer`**：支持 `spawn`、`despawn`、`setComponent`、`removeComponent`，在每个系统结束后统一冲刷。

---

## 2. `@ure/physics` — 地形高度场碰撞体 (`HeightfieldShape`)

```ts
import { createHeightfieldShape, sampleHeightfieldSurface } from '@ure/physics';

// 纯数据对接 @ure/terrain Heightmap，保持 @ure/physics 零 @ure/terrain 耦合
const hf = createHeightfieldShape({
  widthSamples: heightmap.widthSamples,
  depthSamples: heightmap.depthSamples,
  worldWidth: heightmap.worldWidth,
  worldDepth: heightmap.worldDepth,
  originX: heightmap.originX,
  originZ: heightmap.originZ,
  heights: heightmap.heights,
});

physics.addBody({ id: 'arena-terrain', shape: hf }); // 自动默认 static
```

- 支持 `Sphere` / `Box` / `Capsule` 对地形高度场的真实斜坡碰撞与滚落。
- `physics.raycast(ray)` 内置 2D DDA + Möller–Trumbore 精确高度场射线检测，可直接用于地形选点与**高低地视线遮挡（High-Ground LOS）**判断。

---

## 3. `@ure/physics` — 碰撞与触发器生命周期事件 (`enter` / `stay` / `exit`)

```ts
physics.addBody({
  id: 'highground-sensor',
  shape: createBoxShape(2, 1.5, 2),
  position: { x: 0, y: 1, z: 0 },
  isTrigger: true, // 自动默认 static，不产生阻挡冲量
});

// 订阅式（低频回调）
const off = physics.onTrigger((ev) => {
  if (ev.phase === 'enter') { /* 进入感应区 */ }
});

// 拉取式（适合在 ECS fixedUpdate System 中同步热路径遍历）
for (const ev of physics.getTriggerEvents()) { ... }
for (const ev of physics.getCollisionEvents()) { ... }
```
