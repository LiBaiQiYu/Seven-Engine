# ADR-0110: 公共管线预热 API 与 WebGPU 异步管线编译

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联缺口**: `GAP-R02`（见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)）
- **关联 ADR**: [ADR-0011](./0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)、[ADR-0090](./0090-standalone-graphics-entry.md)、[ADR-0107](./0107-feather-material-and-custom-vertex-streams.md)

## 背景

在 WebGPU 后端下，`MeshPipelines`、`ShadowPass`、`BillboardPass`、`SkyPass` 与 `PostPass` 默认在首次绘制时同步调用 `device.createRenderPipeline()`。当应用在运行时首次从线稿模式切换到全彩模式，或动态物体（如蜂鸟示例的 `wingBlur`、`seeds`、`insects`、`ambient`、`branch.glb`）首次可见时，主线程会触发数秒级或数帧级的着色器与管线编译卡顿。

此前蜂鸟示例只能在开场线稿快照下方盲跑 8 帧 `revealWarmup`，并以零缩放 `warmupMatrix` 强制提交隐藏对象，且 `?drawing` 模式下首次按 `W` 切换仍会卡顿。这一缺口属于通用渲染器基础设施问题，不应由各示例各自修补。

## 决策

1. **在 `@ure/renderer-core` 定义后端无关的预热契约（`packages/renderer-core/src/prewarm.ts`）**：
   - 新增结构化信号接口 `PrewarmAbortSignal`（兼容 DOM `AbortSignal` 与无头测试对象，不引入 DOM 依赖）。
   - 新增 `PrewarmSceneInput`、`PrewarmResult`、`BackendPrewarmPlan`、`BackendPrewarmMeshEntry`、`BackendPrewarmBillboardEntry`。
   - `IRenderBackend` 新增可选方法 `prewarmPipelines?(plan: BackendPrewarmPlan): Promise<PrewarmResult>`。
   - `ForwardRenderer` 新增 `prewarm(input?: PrewarmSceneInput): Promise<PrewarmResult>`，`GraphicsSession` 新增薄封装 `prewarm(input?: PrewarmSceneInput): Promise<PrewarmResult>`。
   - 预热计划与 `ForwardRenderer.renderFrame()` 共用同一套 HDR、MRT、MSAA、阴影与天空目标判定规则；调用方传入的 `items` 无论当前是否可见都会被纳入预热。
   - 当渲染器/会话已释放、上下文已丢失或 `signal.aborted` 为真时，返回 `{ cancelled: true }`，绝不抛出未处理拒绝。
   - 不支持 `prewarmPipelines` 的自定义后端会安全返回零编译结果（`asyncSupported: false`）。

2. **在 `@ure/renderer-webgpu` 实现并发异步预热（`packages/renderer-webgpu/src/pipeline-prewarm.ts`）**：
   - 在 `GpuDeviceLike` 中补充可选的 `createRenderPipelineAsync?` 声明。
   - 从 `MeshPipelines`、`ShadowPass`、`BillboardPass`、`SkyPass` 与 `PostPass` 中抽出共享的管线描述符与缓存键构建逻辑，确保异步预热与同步 `draw()` 共享完全一致的缓存表与键值（零漂移）。
   - 并发调用 `device.createRenderPipelineAsync()`（若环境缺失则自动回退到同步 `createRenderPipeline()`），并对同一批次内重复管线键及飞行中任务进行去重。
   - 若 `plan.includePostProcess` 为真，提前初始化 `PostPass` 并按 `PostProcessConfig` 预编译对应阶段（Bloom / DoF / FXAA / Composite）。
   - 在每个异步任务落盘缓存前复查 `disposed`、`isContextLost`、设备实例身份及 `AbortSignal`，确保设备丢失/恢复或取消后绝不污染新设备缓存。

3. **在 `@ure/renderer-webgl2` 保持双后端契约对齐**：
   - `WebGL2Backend` 在 `initialize()` 与上下文恢复阶段已急切编译全部内置 GLSL 程序，因此实现 `prewarmPipelines()` 只读校验并报告 `{ compiledPipelines: 0, cachedPipelines, asyncSupported: false, cancelled }`。

4. **保持模块文件行数与依赖边界不变**：
   - 遵循 `tools/check-architecture.mjs` 的 450 行硬上限与单向 DAG；预热逻辑集中放在独立文件 `prewarm.ts` 与 `pipeline-prewarm.ts`，对既有接近上限的文件仅做极简委托。

5. **在 `apps/examples/feather-bird` 落地接入**：
   - 新增 `stage.prewarmColorScene(signal?)`，在开场线稿动画期间及 `branch.glb` 加载完成后后台异步预热全部全彩管线（含隐藏动态对象、阴影与后处理）。
   - `?drawing` 模式下也在后台预热，消除首次按 `W` 切换至全彩时的卡顿。

## 后果

- **正面**：WebGPU 应用可在加载或开场过渡期间于后台线程并发编译管线，并在首次绘制时直接命中缓存；消除盲目零缩放绘制与长时间黑屏/卡顿 hack。
- **代价与约束**：`createRenderPipelineAsync` 仍受底层浏览器/驱动支持限制（无此 API 时回退同步）；预热范围取决于调用方提交的材质/网格/环境清单，动态新增的新材质变体仍需按需编译或再次调用 `prewarm()`。

## 验证标准

1. `@ure/renderer-core` 契约测试覆盖：目标参数解析（HDR/MRT/MSAA/阴影/天空/隐藏对象）、无方法后端回退、`disposed` / 上下文丢失 / `AbortSignal` 取消、`GraphicsSession.prewarm()` 委托。
2. `@ure/renderer-webgpu` 契约测试覆盖：并发 `createRenderPipelineAsync` 调用、预热后真实 `ForwardRenderer.renderFrame()` 触发 0 次额外同步 `createRenderPipeline`（缓存键 100% 一致）、二次预热全命中缓存、重复项去重、缺失异步 API 时的同步回退、取消及设备丢失/恢复隔离。
3. `pnpm.cmd check:arch`、`pnpm.cmd check:graphics`、TypeScript 检查、ESLint、Prettier（改动文件）、全量 Vitest 与 `feather-bird` 构建通过；双后端浏览器冒烟验证无控制台/WebGPU 验证错误。
