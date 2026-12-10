# ADR-0013: 动画状态机、地形通视场（Viewshed）、动态纹理增量更新与世界空间投影遮罩

- **Status:** Accepted
- **Date:** 2026-12-10
- **Related Docs:** [URE-TD-001](../architecture/URE-TD-001.md) (§8.3, §9.5–§9.6, §11.2, §13.3, §24), [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md), [ADR-0007](./0007-animation-architecture-and-skinning-pipeline.md), [ADR-0008](./0008-terrain-and-sky-environment-architecture.md), [ADR-0012](./0012-ecs-architecture-heightfield-collider-and-collision-events.md)

---

## Context

在完成 M0–M7 全栈底座与 `@ure/ecs` + `@ure/physics` `HeightfieldCollider`（ADR-0012）后，引擎已具备构建完整可玩 3D 实时交互垂直切片的条件。为了支持俯视角动作/策略/MOBA 场景（地形高地差、斜坡攀爬、高地视线遮挡、动态视野范围、角色移动动作自动切换）且严格遵守 `URE-TD-001 §24`（「引擎核心只提供通用能力，绝不将英雄、阵营、战争迷雾业务规则写入核心包」），我们需要补齐四项高度通用、零业务耦合的底层引擎能力：

1. **通用动画状态机（`@ure/animation`）**：`URE-TD-001 §13.3` 明确规划了 `AnimationStateMachine`，用于基于参数（`float` / `bool` / `trigger`）驱动 `AnimationPlayer.crossFadeTo`，替代业务层手写切换状态。
2. **俯视角战术相机控制器（`@ure/camera`）**：在既有 `Orbit` / `Fly` / `Follow` / `Orthographic` 之外补充 `TopDownCameraController`，支持地图边界约束平移、平滑变焦与可解除的目标跟随锁。
3. **地形三维通视与视域场计算（`@ure/terrain`）**：基于 `Heightmap` 的纯计算几何通视检测 `checkHeightmapLineOfSight` 与零 GC 网格视域求解器 `HeightmapViewshedSolver`（支持海拔高差阈值、中间山体/高地悬崖遮挡、可选外部障碍物高度回调与柔和边缘衰减），通用于 AI 视野、潜行检测、GIS 视域分析、RTS/MOBA 高地视野遮蔽。
4. **GPU 纹理原地子更新与世界空间平面调制遮罩（`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`）**：
   - 在 `IRenderBackend` / `ForwardRenderer` 上新增 `updateTexture(handle, data)`，通过 WebGL2 `gl.texSubImage2D` 与 WebGPU `device.queue.writeTexture` 实现零显存重分配的逐帧动态纹理流式更新，并在 `RendererResourceTracker` 中同步最新像素引用，保障 `webglcontextrestored` 后自动重建最新内容。
   - 在 `RenderEnvironment` 上新增通用的 `worldOverlay: WorldOverlayConfig`（默认 `enabled: false`，关闭时零开销），在片段着色器中按世界 `XZ` 坐标双线性采样一张动态 `RGBA8` 遮罩贴图：
     - `R` 通道：通用光照/可见度调制系数（`0..1`），结合 `minBrightness`、`desaturation` 与 `unseenTint` 实现平滑的云影、暗部遮罩或上层应用写入的迷雾亮度衰减。
     - `G` 通道：通用地面高亮指示强度（`0..1`），叠加 `highlightColor` 实现零额外 Draw Call 的范围圈、目标脉冲或地形热力高亮。
     - `B` 通道：通用辅助强调色强度（`0..1`），叠加 `accentColor` 用于等高线、区域边界或战术范围预览。

---

## Decision

1. **零业务侵入分层**：
   - 上述四项能力全部以通用数学/空间/图形抽象落入对应既有包（`@ure/animation`、`@ure/camera`、`@ure/terrain`、`@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu`），不新增任何包间依赖，保持 `tools/check-architecture.mjs` DAG 白名单不变。
   - 任何具体游戏规则（如“探索记忆迷雾 vs 实时视野”、“高地侦查守卫”、“敌方单位在未照亮区域隐藏”、“右键点击斜坡寻路与技能投射物”）全部严格隔离在应用层示例 `apps/examples/elevation-arena` 中实现。
2. **热路径零分配**：
   - `AnimationStateMachine` 在 `update(dt)` 热路径复用内部参数表与状态数组，不产生临时对象。
   - `HeightmapViewshedSolver` 预分配固定大小的 `Float32Array` 视域缓冲，支持直接复写与双线性查询。
   - `updateTexture` 复用既有 GPU 纹理对象与 CPU `Uint8Array` 像素缓冲，逐帧仅执行一次 `texSubImage2D` / `writeTexture` 上传（如 `64×64 RGBA8 = 16 KB`）。
3. **跨后端一致契约**：
   - `IRenderBackend.updateTexture` 在 `WebGL2Backend`、`WebGPUBackend` 与 `MockRenderBackend` 中同步实现，维持后端可插拔替换性。

---

## Consequences

### Positive

- 引擎核心首次打通 **ECS + 地形高度场碰撞 + 地形高地通视场 + 动画状态机 + 俯视角相机 + 世界空间动态遮罩渲染** 的完整可玩闭环，且零第三方依赖、零业务耦合。
- `apps/examples/elevation-arena` 可作为 URE 首个真正可交互的 3D 垂直切片（使用真实 `pixel-character.glb` 骨骼模型），验证并展示真实高地差、斜坡攀爬、高地投影与动态视野遮蔽效果。

### Trade-offs & Follow-ups

- 当前 `HeightmapViewshedSolver` 为 CPU 同步求值（`64×64` 网格单帧 `< 0.5ms`）；若未来出现 `256×256` 超大地图与数十个并发观测者，可无缝迁移至 `@ure/core` `WorkerComputePool` 后台线程计算，API 契约无需变更。
- `worldOverlay` 当前采用单张世界 `XZ` 平面贴图采样（纹理单元 `TEXTURE6`），默认关闭；未来若支持 3D 体积迷雾或多层地形，可在 `WorldOverlayConfig` 上扩展投影矩阵或高度分片。
