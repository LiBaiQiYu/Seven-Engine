# `@ure/physics`

Universal Realtime Engine 自研内置、极低耦合、可插拔刚体物理引擎（遵守 [URE-TD-001 §12](../../docs/architecture/URE-TD-001.md) 与 [ADR-0005](../../docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 零第三方运行时依赖，禁止引用 Scene、Renderer、Geometry 或 DOM。

## 可插拔管线架构

- **核心契约与令牌**：`IPhysicsWorld`、`PHYSICS_TOKEN`、`IBroadPhase`、`INarrowPhase`、`ICollisionSolver`、`ForceField`、`PhysicsConstraint`
- **碰撞体**：`SphereShape`、`BoxShape`（3D 旋转 OBB）、`CapsuleShape`、`PlaneShape`
- **粗阶段实现**：`SweepAndPruneBroadPhase`（默认）、`SpatialHashBroadPhase`（可互换）
- **精阶段与求解器**：`DefaultNarrowPhase`（`ObjectPool<ContactPoint>` 零 GC）、`SequentialImpulseSolver`（可配置迭代次数、摩擦、弹性、角冲量、位置稳定）
- **力场、约束与查询**：`GravityField`、`RadialField`、`VortexField`、`WindField`、`DistanceConstraint`、全形状精确 `raycast`/`raycastAll`、耗时统计与调试快照。
