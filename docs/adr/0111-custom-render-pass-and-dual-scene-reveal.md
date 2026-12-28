# ADR-0111: 公开自定义 `RenderPass` 编排与双场景实时 Overlay / Reveal 管线

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联缺口**: `GAP-R01`（见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)）
- **关联 ADR**: [ADR-0019](./0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md)、[ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md)、[ADR-0110](./0110-pipeline-prewarm-and-async-compilation.md)

## 背景

在蜂鸟示例（`apps/examples/feather-bird`）及需要“线稿 + 彩色”实时淡入、图纸叠加或自定义全屏/离屏 Pass 的应用中，此前存在两处架构缺口：

1. `ForwardRenderer` 仅暴露 `addPass()` 追加到末尾，无法在 `postprocess` 之前或之后精确插入自定义 `RenderPass`，也无法移除 Pass；`GraphicsSession` 未暴露任何 Pass 管理方法；`RenderPassContext` 也未提供瞬态目标申请回调。
2. 既有的 `PostProcessConfig.paperSketch` 仅对单张彩色画面做全屏炭笔化，不支持接收第二个离屏线稿/叠加渲染目标与 `reveal` 混合系数。示例被迫用 2D `<canvas>` 抓取冻结快照（WebGL2 `drawImage`、WebGPU `toDataURL`）并在淡入期间冻结相机，导致线稿微动与彩色主体不同步。

## 决策

1. **完善公开 `RenderGraph` / `ForwardRenderer` / `GraphicsSession` Pass 编排 API**：
   - `RenderGraph` 新增 `insertPassBefore(targetName, pass)`、`insertPassAfter(targetName, pass)`、`removePass(name)`，并提供 `executeShadowPasses()` 与 `executeMainAndPostPasses()`，严格按注册顺序执行 `postprocess` 之前与之后的自定义 Pass。
   - `ForwardRenderer` 与 `GraphicsSession` 同步暴露 `addPass` / `insertPassBefore` / `insertPassAfter` / `removePass` / `getPass` / `getPasses`。
   - `RenderPassContext` 新增 `activeOverlay: PostProcessOverlayInput | null` 与 `acquireTransientTarget(spec)` 回调，使自定义 Pass 能零泄漏地复用 `TransientRenderTargetPool`。

2. **新增后端无关的双场景实时 Overlay / Reveal 契约与可复用 Pass**：
   - 在 `@ure/renderer-core`（`handles.ts`）定义 `PostProcessOverlayInput`，避免 `render-backend.ts` 产生循环依赖。
   - 新增可复用的 `SceneOverlayRenderPass`（`packages/renderer-core/src/overlay-pass.ts`）：支持 `reveal`（`0` 全叠加/图纸、`1` 全彩色且零开销跳过）、可选 `overrideMaterial`、零 GC 的 `collectItems` 复用数组、自动匹配主场景 4× MSAA 采样数的透明背景瞬态目标，并在结束后恢复 `sceneTarget`。
   - `IRenderBackend.renderPostProcess(...)` 新增第 9 个可选参数 `overlay?: PostProcessOverlayInput | null`；`PostProcessRenderPass` 自动透传 `ctx.activeOverlay`。

3. **双后端 100% 对齐的合成着色器与程序化毫米网格纸**：
   - **WebGL2**：在 `POSTPROCESS_FRAGMENT_SHADER` 新增 `u_overlayMap`（`TEXTURE4`）及参数 uniform，`GlPostProcessPipeline` 在存在 `msaaFramebuffer` 时先执行 `resolveGlFramebuffer()` 确保 4× MSAA 透明线稿正确解析，并在绘制后解绑 `TEXTURE4`。
   - **WebGPU**：在 `WGSL_POST` 的 `Settings` UBO 末尾扩展 4 个 `vec4f`（总计 96 floats），常驻声明 `@group(0) @binding(7) var overlayTex`（未激活时回退绑定 `view`，确保 `PostPass.prewarm()` 缓存键 100% 兼容）。
   - **坐标对齐**：WebGL2 使用 `vec2(gl_FragCoord.x, u_viewportHeight - gl_FragCoord.y) / dpr`，WebGPU 使用 `input.clip.xy / dpr`，统一锚定左上角 CSS 像素坐标系以渲染 5 / 25 / 50 CSS-px、1 CSS-px 宽的毫米方格纸（`0.12 / 0.22 / 0.35` max-blend）。

4. **在 `apps/examples/feather-bird` 落地实时双场景 Reveal**：
   - 启用后处理时注册 `SceneOverlayRenderPass`（插在 `postprocess` 之前），`reveal = 0` 为纯实时线稿（跳过彩色提交，保持高帧率），`0 < reveal < 1` 期间双场景同步实时渲染、相机不再冻结、完全消除 `#intro` 2D 快照与 WebGPU `toDataURL()` 路径；`?nopost` 下保留原有 2D 线稿回退。

## 后果

- **正面**：彻底消除开场淡入的静态冻结画面与 WebGPU `toDataURL()` 抓帧开销；自定义 Pass 具备完整插入/移除/瞬态目标能力且同时支持 `ForwardRenderer` 与 `GraphicsSession`。
- **约束**：启用 `overlay` 且 `reveal < 1` 时会额外分配一份匹配视口的瞬态目标并在双场景淡入期间同时绘制两套几何；一旦 `reveal >= 1` 即自动零开销跳过。

## 验证标准

1. `@ure/renderer-core` 契约测试覆盖 `insertPassBefore/After/removePass` 顺序与校验、`GraphicsSession` 委托、`SceneOverlayRenderPass` 在 `reveal >= 1` 零分配跳过与 `reveal < 1` 瞬态目标/材质覆盖/`activeOverlay` 传递。
2. `@ure/renderer-webgpu` 与 `@ure/renderer-webgl2` 契约测试验证双端着色器/绑定/MSAA 解析及 `prewarm()` + 激活 `overlay` 时 `renderFrame()` 仍保持 **0** 次额外同步 `createRenderPipeline`。
3. 全量门禁（`check:arch`、`check:graphics`、`tsc`、`eslint`、`prettier`、`vitest`、`demo:feather-bird:build`）与双后端浏览器实时淡入验证通过。
