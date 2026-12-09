# `@ure/physics` API 参考

> 规范依据：[URE-TD-001 §12](../architecture/URE-TD-001.md)、[ADR-0005](../adr/0005-physics-architecture-and-pluggable-pipeline.md)  
> 导出入口：`packages/physics/src/index.ts`

---

## 1. 零耦合边界与可替换设计

- 仅依赖 `['@ure/math', '@ure/core']`，**完全不引用 Scene、Renderer、Geometry、Camera 或 DOM**。
- 外部系统通过 `PHYSICS_TOKEN` 解析 `IPhysicsWorld` 契约；内部五段管线全部接口化并支持构造注入替换：
  - `IBroadPhase`：`SweepAndPruneBroadPhase`（默认）、`SpatialHashBroadPhase`（可互换，后续可扩展 `DynamicBvhBroadPhase`）
  - `INarrowPhase`：`DefaultNarrowPhase`（`ObjectPool<ContactPoint>` 零 GC 复用）
  - `ICollisionSolver`：`SequentialImpulseSolver`（Erin Catto Projected Gauss-Seidel 累计法向/双切向库仑摩擦冲量 + 单流形最深接触位置稳定，后续可替换为 XPBD/WASM）
  - `ForceField`：`GravityField`、`RadialField`（吸引/排斥）、`VortexField`、`WindField`
  - `PhysicsConstraint`：`DistanceConstraint`

---

## 2. 碰撞体与刚体

- **形状工厂**：`createSphereShape(radius)`、`createBoxShape(hx, hy, hz)`、`createCapsuleShape(radius, halfHeight)`、`createPlaneShape(normal, constant)`。
- **`RigidBody`**：
  - 区分 `'static' | 'dynamic' | 'kinematic'` 与 `isTrigger`、`collisionGroup`/`collisionMask`；
  - 自动计算实体解析局部转动惯量与实时世界逆惯量张量 `R * I_inv * R^T`；
  - 提供 `applyForce`、`applyForceAtPoint`、`applyTorque`、`applyImpulse`、`applyImpulseAtPoint`、`wakeUp`；
  - 自动保存 `previousPosition`/`previousRotation`，通过 `getInterpolatedTransform(alpha, outPos, outRot)` 供渲染层按任意帧率平滑插值。

---

## 3. 射线检测、性能统计与调试快照

- `world.raycast(ray, options?)` / `world.raycastAll(ray, options?)`：支持 `Plane`、`Sphere`、3D 旋转 `Box` 与旋转 `Capsule` 精确解析求交，返回 `body`、`distance`、`point`、`normal`。
- `world.getStats()`：采集 `bodyCount`、`dynamicBodyCount`、`sleepingBodyCount`、`broadPhasePairs`、`contactCount` 以及 `broadPhaseTimeMs` / `narrowPhaseTimeMs` / `solverTimeMs` / `totalStepTimeMs`。
- `world.getDebugSnapshot()`：导出后端无关的刚体姿态、世界 `AABB`、接触点与法线供调试可视化层消费。
