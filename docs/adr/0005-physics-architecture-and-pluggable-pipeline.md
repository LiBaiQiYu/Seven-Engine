# ADR-0005: 自研低耦合物理引擎 `@ure/physics` 架构与可插拔管线契约

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001 §12](../architecture/URE-TD-001.md), [ADR-0003](./0003-ai-native-low-coupling-and-responsive-architecture.md), [ADR-0004](./0004-m1-rendering-and-subsystem-boundaries.md)

## Context

URE-TD-001 §12 决定采用自研内置物理系统，且用户明确要求物理模块必须尽可能低耦合、具备长期升级维护与替换任意内部子阶段的扩展性，并面向高性能与 AI 高速迭代打造。

## Decision

### 1. 严格单向依赖边界（物理与视觉彻底分离）

- `@ure/physics` 仅允许依赖 `['@ure/math', '@ure/core']`，**零第三方运行时依赖**。
- 严禁依赖 `@ure/scene`、`@ure/renderer-*`、`@ure/geometry`、`@ure/camera`、`@ure/input` 或任何 DOM/WebGL API。
- `Physics <-> Scene`（或未来 `Physics <-> ECS`）变换同步必须由外部独立 Adapter 承担；`RigidBody` 保留 `previousPosition`/`previousRotation` 与 `getInterpolatedTransform(alpha)` 供渲染层按任意帧率平滑插值。

### 2. 五段可插拔物理管线与服务令牌倒置

外部系统仅通过 `PHYSICS_TOKEN` 与窄契约 `IPhysicsWorld` 交互。`PhysicsWorld` 内部采用构造注入式可替换管线：

| 管线阶段   | 稳定契约接口        | 首期内置实现                                                                                         | 未来可平滑升级方向                             |
| ---------- | ------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 粗阶段检测 | `IBroadPhase`       | `SweepAndPruneBroadPhase`、`SpatialHashBroadPhase`                                                   | Dynamic BVH / 空间八叉树 / Worker              |
| 精阶段碰撞 | `INarrowPhase`      | `DefaultNarrowPhase`（Sphere / Box / Capsule / Plane 全配对，配合 `ObjectPool<ContactPoint>` 零 GC） | Convex Hull (GJK/EPA)、Triangle Mesh、Compound |
| 碰撞求解器 | `ICollisionSolver`  | `SequentialImpulseSolver`（含角冲量、库仑摩擦、恢复系数与 Baumgarte 位置稳定，可配置迭代次数）       | XPBD / Warm-Start Split Impulse / WASM SIMD    |
| 通用力场   | `ForceField`        | `GravityField`、`RadialField`（吸引/排斥）、`VortexField`、`WindField`                               | 自定义业务力场插件                             |
| 约束系统   | `PhysicsConstraint` | `DistanceConstraint`                                                                                 | Hinge / BallSocket / Fixed / Slider 关节       |

### 3. 性能与可观测性内建

- 固定步长由 `Engine` 累加器驱动 `PhysicsModule.fixedUpdate(fixedDt)`；
- 接触点与候选对复用池化容器，热路径减少临时对象分配；
- 内置 `PhysicsStepStats`（各阶段 CPU 耗时、碰撞对/接触点计数）与后端无关 `PhysicsDebugSnapshot`（供未来 Debug 渲染层绘制碰撞体、AABB、接触点与法线）。

## Consequences

### Positive

- 任何子阶段（如将 SAP 升级为 Dynamic BVH，或将 SI 求解器替换为 XPBD/Worker）均可独立演进并通过同一套黑盒契约测试验证。
- `@ure/physics` 100% 无头确定性运行，Vitest 毫秒级回归测试与性能微基准保障 AI 高速迭代安全。

### Trade-offs & Risks

- 首期聚焦稳定可靠的刚体基础能力（Sphere/Box/Capsule/Plane），暂不包含连续碰撞检测（CCD）、复杂凹网格碰撞与复合碰撞体。
- **缓解措施**：所有碰撞体形状采用判别联合体与分派表设计，后续新增 `convex-hull` / `triangle-mesh` / `compound` 无需破坏既有契约。
