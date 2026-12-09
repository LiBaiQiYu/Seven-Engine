# ADR-0012: 轻量稀疏集 ECS (`@ure/ecs`)、地形高度场碰撞体与碰撞/触发器生命周期事件架构

- **状态**: 已采纳 (Accepted)
- **日期**: 2026-12-09
- **关联文档**: [URE-TD-001 §7.1, §12.3, §20.3, §24](../architecture/URE-TD-001.md)、[ADR-0005](./0005-physics-architecture-and-pluggable-pipeline.md)、[ADR-0008](./0008-terrain-and-sky-environment-architecture.md)

---

## 1. 背景与动机

在完成 M0–M7 通用引擎闭环后，面向实际复杂实时游戏（如带高低地地形差、视野传感器、大量单位与弹道交互的 MOBA/ARPG/RTS）构建上层玩法时，引擎需要补齐两项通用基础设施——同时严守 `URE-TD-001 §24`，**不向引擎内核写入任何具体游戏的英雄/技能/战争迷雾业务规则**：

1. **数据驱动高频运行时 (`@ure/ecs`)**：替代零散的业务胶水对象管理，提供零 GC、缓存友好的高频实体/组件查询、安全延迟结构修改与状态快照序列化。
2. **`@ure/physics` 地形高度场碰撞体与事件生命周期**：
   - 支持任意高低地地形的刚体真实碰撞、斜坡滚落与射线遮挡查询（`HeightfieldShape`），且不耦合 `@ure/terrain`。
   - 支持固体碰撞（`Collision`）与非阻挡感应区（`Trigger`，如高地区域、视野传感器、弹道命中盒）的 `enter` / `stay` / `exit` 确定性生命周期事件。

---

## 2. 架构决策

### 2.1 `@ure/ecs`（依赖白名单：`[@ure/math, @ure/core]`）

- **代际实体句柄（Generational `EntityId`）**：以 20-bit 槽位索引 + 12-bit 代际计数打包为 SMI 整数（零对象分配），彻底防止单位/弹道频繁创建销毁导致的悬空引用复用（ABA 问题）。
- **稀疏集组件存储（Sparse-Set `ComponentStore<T>`）**：
  - `has / get / set / remove` 全部 `O(1)`，移除采用 Swap-and-Pop 保持密集数组连续，零空洞。
  - 查询（`world.query(...)`）自动以最小组件池作为驱动集合遍历，零临时对象分配。
- **延迟结构命令缓冲（`CommandBuffer`）**：在系统遍历中安全排入 `spawn / despawn / setComponent / removeComponent`，在阶段边界统一提交，杜绝遍历中修改集合引发的跳项或崩溃。
- **分阶段系统调度与序列化**：支持 `fixedUpdate` / `update` 双阶段按优先级执行，并实现 `Serializable<EcsWorldSnapshot>`（配合强类型可注册 `ComponentDef<T>`）。
- **与 Scene Graph 严格正交**：遵循 `URE-TD-001 §7.3`，不强制所有 `SceneNode` 绑定 `Entity`，也不强制所有 `Entity` 拥有 `SceneNode`，跨系统同步由独立应用 Adapter 或 ECS System 完成。

### 2.2 `@ure/physics` `HeightfieldShape`（零 `@ure/terrain` 耦合）

- 新增 `HeightfieldShape` (`kind: 'heightfield'`) 与 `createHeightfieldShape(options)`，仅接受纯数据 `Float32Array` 高度表与尺寸参数，保持 `@ure/physics` 严格零依赖 `@ure/terrain` / `@ure/geometry`。
- 高度采样与三角形对角线划分 `(0,0)-(0,1)-(1,1)` / `(0,0)-(1,1)-(1,0)` 与 `@ure/terrain` 的 `Heightmap` 逐位一致，确保视觉地形与物理碰撞零偏移。
- NarrowPhase 实现 `Sphere`、`Box`（8 角点 OBB 接触）、`Capsule`（下端球与中轴）对 `Heightfield` 的精确法线与穿透深度计算；Raycast 实现 2D 网格步进 + Möller–Trumbore 精确三角形相交检测（天然支撑地形选点与高低地视线遮挡检测）。

### 2.3 `@ure/physics` 碰撞与触发器生命周期事件（`enter` / `stay` / `exit`）

- 在 `BroadPhase` 允许 `kinematic` 与 `trigger` 配对且休眠刚体不错误脱离静态触发器；`SequentialImpulseSolver` 继续跳过 `isTrigger` 接触的冲量解算。
- 新增 `PhysicsEventTracker`，基于每帧当前活跃接触对与上一帧集合对比，生成零垃圾回收、确定性的 `PhysicsContactEvent`（`phase: 'enter' | 'stay' | 'exit'`、`isTrigger: boolean`、`bodyA`、`bodyB`、`point`、`normal`、`penetration`）。
- 同时提供**拉取模式**（`world.getCollisionEvents()` / `world.getTriggerEvents()`，适合 ECS System 同步热路径遍历）与**订阅模式**（`world.onCollision(...)` / `world.onTrigger(...)`）。

---

## 3. 依赖边界核验

| Package        | 允许内部依赖             | 禁止事项                                                       |
| -------------- | ------------------------ | -------------------------------------------------------------- |
| `@ure/ecs`     | `[@ure/math, @ure/core]` | 禁止依赖 Scene / Renderer / Physics / DOM 及任何游戏业务规则   |
| `@ure/physics` | `[@ure/math, @ure/core]` | 保持零 `@ure/terrain` 依赖，通过纯数据 `HeightfieldShape` 交互 |
