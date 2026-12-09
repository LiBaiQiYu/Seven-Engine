# `@ure/renderer-core`

Universal Realtime Engine 后端无关渲染核心（遵守 [URE-TD-001 §9.1, §9.3–§9.4](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core', '@ure/geometry']`
- 严禁引用任何 WebGL2、WebGPU 或 DOM 平台类型，严禁依赖 Scene 或 Physics 具体实现。

## 公共能力

- 后端契约与依赖倒置：`IRenderBackend`、`RENDER_BACKEND_TOKEN`、不透明 GPU 资源句柄
- 材质与管线状态：`Material`、`RenderPipelineState`、`RenderEnvironment`
- 前向渲染管线：`RenderQueue`（视锥剔除 + 不透明前向/透明后向排序）、`RenderPass`（`OpaqueRenderPass`、`TransparentRenderPass`）、`ForwardRenderer`（含 Context Lost 自动资源重建与帧统计）
- 无头测试底座：`MockRenderBackend`、`RendererModule`（`RENDERER_TOKEN`）
