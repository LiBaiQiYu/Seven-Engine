# `@ure/physics`

Universal Realtime Engine 自研内置、极低耦合、可插拔刚体物理引擎（遵守 [URE-TD-001 §12](../../docs/architecture/URE-TD-001.md) 与 [ADR-0005](../../docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)）。

## Kerr 三维盘与辐射

`new KerrTorus(0.8)` 接受 −0.998 到 0.998 的自旋。每次 `step()` 推进 0.025 GM/c³。每批步进后读取一次 `intensity`，结合 `volume` 获取同一时刻的散射源和三维盘。检查 `radiationResidual`、`recoveryFailures`、`magneticDivergence` 和质量能量边界收支。视图始终由实例持有。

单频偏振计算可复用 `new StokesRay()`。调用 `reset()`，写入远端入射 Stokes 向量，由远到近对各段调用 `torus.coefficients(ray, zone, nuObs/g)`，按需补充偏振系数，再调用 `ray.advance(ds, g)`。几何、量纲与近似见 [ADR-0079](../../docs/adr/0079-kerr-torus-and-transfer.md)。

## 黏性薄盘

`new ThinDisk()` 建立 24 × 64 等温极坐标网格。`step()` 推进 1/60 个动力学时间单位，`reset()` 原位初始化。调用者可读取 `density` 视图、`mass`、`supplied` 和 `accreted`，避免外部改写求解中的数组。单位、边界及模型限制见 [ADR-0078](../../docs/adr/0078-null-geodesics-and-viscous-disk.md)。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 零第三方运行时依赖，禁止引用 Scene、Renderer、Geometry 或 DOM。

## 可插拔管线架构

- **核心契约与令牌**：`IPhysicsWorld`、`PHYSICS_TOKEN`、`IBroadPhase`、`INarrowPhase`、`ICollisionSolver`、`ForceField`、`PhysicsConstraint`
- **碰撞体**：`SphereShape`、`BoxShape`（3D 旋转 OBB）、`CapsuleShape`、`PlaneShape`
- **粗阶段实现**：`SweepAndPruneBroadPhase`（默认）、`SpatialHashBroadPhase`（可互换）
- **精阶段与求解器**：`DefaultNarrowPhase`（`ObjectPool<ContactPoint>` 零 GC）、`SequentialImpulseSolver`（可配置迭代次数、摩擦、弹性、角冲量、位置稳定）
- **力场、约束与查询**：`GravityField`、`RadialField`、`VortexField`、`WindField`、`DistanceConstraint`、全形状精确 `raycast`/`raycastAll`、耗时统计与调试快照。

## 快速球体与静态盒

可在构造时传入 `new PhysicsWorld({ sphereBoxSweep: true })`，也可向 PhysicsModule 传入相同选项。默认关闭。启用后，单步位移大于自身半径的动态球在第一个静态实体盒接触处截停本步平移，由原求解器决定下一步速度。球体与盒体的双向碰撞掩码仍生效。

触发器保持离散检测，完全跨过时可能没有事件。移动盒、球心已在盒内和单步多次反弹不在保证范围。每个快速球会扫描世界刚体，成本计入 broadPhaseTimeMs。详见 [ADR-0072](../../docs/adr/0072-sphere-box-sweep.md)。

## 空间哈希缓存

显式选择 `new SpatialHashBroadPhase(cellSize)` 时，按已见过的格访问量和刚体数复用数值缓冲。`capacityBytes` 返回持有的类型数组字节数。场景卸载后如需保留广相实例，调用 `release()` 归还这些引用。下次检测会自动重建。调用方应复用输出数组，只读返回计数内的元素，场景退出时自行清空输出。详见 [ADR-0073](../../docs/adr/0073-spatial-hash-storage.md)。
