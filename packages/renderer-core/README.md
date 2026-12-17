# `@ure/renderer-core`

Universal Realtime Engine 后端无关渲染核心（遵守 [URE-TD-001 §9.1, §9.3–§9.4](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 屏幕空间背景

[三维盘](../../docs/adr/0079-kerr-torus-and-transfer.md)在奇点配置中指定 `spin`、`volume` 和 `intensity`。每个快照提供 2400 个气体分量和 1200 个频组强度。有效体数据优先于薄盘，省略强度时散射源为零。

[SingularitySkyConfig](../../docs/adr/0078-null-geodesics-and-viscous-disk.md) 控制奇点、吸积盘和星空偏折。启用天空后设置 `sky.singularity`，有效配置优先于海天背景。可选 `density` 视图为 24 × 64 个径向优先的密度值。前景由应用单独控制。

开启 `environment.sky.enabled` 后可设置 [SeascapeConfig](../../docs/adr/0076-procedural-seascape.md)。按视口更新宽高比，分开传递时间和行程。设置 `sky.seascape = undefined` 恢复世界空间天空穹顶。WebGPU 与 WebGL2 共用此契约。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core', '@ure/geometry']`
- 严禁引用任何 WebGL2、WebGPU 或 DOM 平台类型，严禁依赖 Scene 或 Physics 具体实现。

## 公共能力

- 后端契约与依赖倒置：`IRenderBackend`、`RENDER_BACKEND_TOKEN`、不透明 GPU 资源句柄
- 材质与管线状态：`Material`、`RenderPipelineState`、`RenderEnvironment`
- 前向渲染管线：`RenderQueue`（视锥剔除 + 不透明前向/透明后向排序）、`RenderPass`（`OpaqueRenderPass`、`TransparentRenderPass`）、`ForwardRenderer`（含 Context Lost 自动资源重建与帧统计）
- 独立图形入口（[ADR-0090](../../docs/adr/0090-standalone-graphics-entry.md)）：`createGraphicsSession`、`GraphicsSession`（脱离 `Engine` 生命周期，统一创建、有序回退审计、尺寸/画质同步、绘制/校验绘制、恢复与幂等释放）
- 轻量化核心路径（[ADR-0091](../../docs/adr/0091-lightweight-core-graphics-path.md)）：`CoreMaterial`、`CoreRenderer`、`createCoreGraphicsSession`（仅保留阴影/不透明/透明/基础 HDR 后处理 4 个核心阶段，零引入可选专项模块）
- 无头测试底座：`MockRenderBackend`、`RendererModule`（`RENDERER_TOKEN`）

## 纸面与水体扩展

启用后处理后可通过 `paperSketch` 混入纸面排线。水材质提供 `horizonFade` 远端渐隐和 `unitsPerMeter` 微波法线距离换算。默认值依次为 0、0、1。见 [ADR-0080](../../docs/adr/0080-paper-pigment-and-coastal-water.md)。
