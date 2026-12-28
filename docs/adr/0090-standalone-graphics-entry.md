# ADR-0090 · Seven Graphics 独立图形入口（创建、绘制、恢复与释放）

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** `@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 与独立图形示例（`apps/examples/studio-compare`）
- **关联** [ADR-0004](0004-m1-rendering-and-subsystem-boundaries.md)、[ADR-0011](0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)、[ADR-0066](0066-webgpu-playground-and-device-recovery.md)、[ADR-0067](0067-webgpu-world-and-app-recovery.md)、[ADR-0074](0074-disposal-during-initialization.md)、[ADR-0081](0081-graphics-contracts.md)

## Context

现有应用渲染一条静物或对照场景时，存在两条不对称路径：

1. 通过完整 `Engine` + `WebGL2BackendModule`/`exampleBackend` + `RendererModule` 启动（如原 `studio-compare` 调频收音机），强制携带固定步长循环、`EventBus`、`Logger`、`ModuleManager` 等非图形运行时。
2. 绕过 `Engine` 手工拼装 `CapabilityRegistry`、`WebGL2Backend` / `openWebGpuSession`、`ForwardRenderer` 与 `computeViewportMetrics`（如原 `lab-views.ts`），导致尺寸同步、画质切换、上下文/设备丢失恢复、初始化取消和销毁顺序在调用方反复手写且容易遗漏恢复路径。

同时，按 [P0 边界](../graphics/P0-boundaries.md) 与 [ADR-0081](0081-graphics-contracts.md)，在 P6 轻量化完成前不预建新包，必须沿用现有单向依赖 DAG：`@ure/renderer-core` 零 DOM/GPU 平台引用，`@ure/renderer-webgl2` 与 `@ure/renderer-webgpu` 彼此独立。

## Decision

在既有三个渲染包中提炼轻量的独立图形会话契约，不破坏任何现有 `Engine` 模块或后端接口：

1. **`@ure/renderer-core`（平台无关会话编排）**
   - 新增 `GraphicsBackendAdapter`、`GraphicsBackendCandidate`、`GraphicsSession` 与 `createGraphicsSession(options)`。
   - `GraphicsSession` 独立持有 `CapabilityRegistry`、`ViewportMetrics`、`QualityProfile`、`ForwardRenderer` 与后端适配器，暴露统一的 **创建、资源管理、尺寸/画质同步、绘制（含 `renderValidated`）、恢复（`recover` + 状态机 `ready | lost | recovering | failed | disposed`）与幂等释放（`dispose`）**。
   - 支持单后端直连或有序候选列表（`backends`）：按序尝试并记录完整 `attempts` 与 `fallbackUsed`，不隐瞒回退事实；支持 `AbortSignal` 取消异步初始化并立即销毁迟到设备（沿用 ADR-0074）。
   - 运行期上下文/设备丢失后只在原后端恢复，禁止在已绑定 API 的画布上静默切换另一后端（沿用 ADR-0066/0067）。
2. **`@ure/renderer-webgl2`（WebGL2 独立适配器）**
   - 导出 `createWebGL2GraphicsBackend` 与 `webgl2BackendCandidate`，封装 `WebGL2Backend`、画布尺寸同步、渲染器设备信息探测与释放。
3. **`@ure/renderer-webgpu`（WebGPU 独立适配器与安全探测）**
   - `openWebGpuSession` 调整为在 `canvas.getContext('webgpu')` 之前完成 `requestAdapter` 与 `requestDevice`（并支持可选 `AbortSignal`），确保适配器缺失或设备请求被拒时不污染目标画布，使后续候选可安全复用同一画布。
   - 导出 `openWebGPUGraphicsBackend` 与 `webgpuBackendCandidate`，将 `openWebGpuSession` 的 `recover`、`validate`、设备名称与画布尺寸同步适配为 `GraphicsBackendAdapter`。

## Consequences

- **收益**：同一静物（如 69,872 三角形调频收音机与 P2 Graphics Lab）可完全脱离 `Engine` 生命周期在 WebGL2 与 WebGPU 双端运行，且自动具备尺寸/画质同步、设备丢失恢复、初始化取消和先渲染器后后端的确定性释放顺序。
- **零破坏**：`ForwardRenderer`、`RendererModule`、`WebGL2BackendModule`、`WebGPUBackendModule`、`openWebGpuSession` 与全部既有 `Engine` 应用保持原样兼容。
- **限制**：本阶段聚焦生命周期解耦，不拆分 `ForwardRenderer` 或后端内部可选通道；包体积与按需通道裁剪留待 P6 轻量化专项。
