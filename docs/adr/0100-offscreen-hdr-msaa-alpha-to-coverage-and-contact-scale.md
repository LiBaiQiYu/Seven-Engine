# ADR-0100: 离屏 HDR MSAA（4×）、MRT/深度 Resolve、`alphaToCoverage` 与尺度无关接触阴影

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0019](./0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md)、[ADR-0020](./0020-csm-contact-shadows-volumetric-fog-and-decals.md)、[ADR-0098](./0098-anisotropy-polygon-offset-and-geometry-ops.md)、[ADR-0099](./0099-alpha-mask-shadows-transparent-instancing-srgb-and-bvh.md)

## 背景

在完成 ADR-0098 / ADR-0099 后，高密度工业硬表面场景（Intel NUC 13 Extreme 冲孔六角网板、45° 菱形格栅、158 片散热鳍片）暴露出两个底层画质与尺度问题：

1. **离屏 HDR 管线仅支持单采样 + FXAA**：缺少硬件 4× MSAA 与 `alphaToCoverage`，对亚像素镂空孔网与细斜边仍存在锯齿和摩尔纹。
2. **屏幕空间接触阴影硬编码米制世界尺度**：WebGL2（`volumetric-shaders.ts`）与 WebGPU（`wgsl-fog.ts`）均写死 `linZ > 42.0`、`thickness = 0.14` 与固定偏置，在毫米尺度场景（`z ≈ 600–1000`）下直接早退为空操作。

## 决策

全部新增字段保持**向后兼容的可选契约（opt-in）**，默认 `sampleCount: 1`、`alphaToCoverage: false`、`contactShadowMaxDistance: 42`、`contactShadowThickness: 0.14`，确保既有测试与画面基线零回归。

1. **可选离屏 HDR MSAA（`@ure/renderer-core`）**
   - `FramebufferDesc` 新增 `sampleCount?: 1 | 4`。
   - `PostProcessConfig` 新增 `msaaSamples?: 1 | 4`；`RendererResourceTracker.ensureSceneTarget` 按 `(width, height, colorAttachments, sampleCount)` 键控生命周期，并在切换采样数时重建目标。
   - `RenderPipelineState`、`MaterialOptions` 与 `Material` 新增 `alphaToCoverage?: boolean`，同步纳入 `pipelineStatesEqual`、`getPipelineState()` 与 `clone()`。

2. **WebGL2 后端 HDR MSAA + MRT/深度 Resolve**
   - `GlFramebufferRecord` 支持可选 `msaaFramebuffer`（`RGBA16F` / `RGBA8` 多采样颜色渲染缓冲 + `DEPTH_COMPONENT24` 多采样深度缓冲），按上下文 `MAX_SAMPLES` 钳制并校验 `FRAMEBUFFER_COMPLETE`（失败自动回退单采样）。
   - 提供 `resolveGlFramebuffer()`：在 `copyFramebuffer` 与 `GlPostProcessPipeline.execute` 入口将颜色附件（含 MRT attachment 1）与深度（`GL_NEAREST`）`blitFramebuffer` 至单采样可读纹理。
   - `applyPipelineState` 仅在 `alphaToCoverage` 为真且常量存在时开关 `gl.SAMPLE_ALPHA_TO_COVERAGE`。

3. **WebGPU 后端 HDR MSAA + 深度 Resolve**
   - `WebGpuFramebufferRecord` 在 `sampleCount === 4` 时分配多采样颜色/表面 MRT/深度附件，并将单采样纹理作为 `resolveTarget` 自动完成硬件颜色解析。
   - 新增独立 `DepthResolvePass`（`depth-resolve.ts`），使用全屏三角形读取 `texture_depth_multisampled_2d` 写入单采样 `depth24plus`，在 `MainFrame.copy()`（`depth` 拷贝）与 `renderPostProcess` 入口按需执行，确保景深（DOF）、贴花、水面、折射、软粒子、SSR、GTAO 与接触阴影均可兼容 4× MSAA。
   - 全部分支渲染管线（`MeshPipelines`、`SkyPass`、`DebugLines`、`BillboardPass`、`DecalPass`、`GrassPass`、`WaterPass`）均按 `sampleCount`（以及 `alphaToCoverageEnabled`）键控缓存并配置 `multisample`。

4. **尺度无关接触阴影参数**
   - `ShadowConfig` 与 `PostProcessVolumetricInput` 新增可选 `contactShadowMaxDistance`（默认 `42`）与 `contactShadowThickness`（默认 `0.14`），双后端接触阴影的早退距离、淡出区间、厚度与最小偏置均按传入参数比例缩放。

## 暂缓项

- 运行时负行列式缩放（`det < 0`）的自动剔除/法线翻转。
- 矩形面光（RectAreaLight / LTC）与标准物理 `sheen` / `iridescence` / 各向异性拉丝高光。

## 后果

- **收益**：高密度孔网与细斜边在启用 `msaaSamples: 4` 与 `alphaToCoverage: true` 后获得硬件抗锯齿覆盖平滑；DOF、MRT 与后处理通道与 MSAA 完整共存；接触阴影可适配毫米至千米级任意世界单位。
- **权衡**：4× MSAA 增加离屏显存与填充率开销，默认关闭由场景显式启用；WebGPU `depth24plus` 深度解析采用 `sample 0`（`textureLoad(..., 0)`）满足单采样线性深度重建需求。
