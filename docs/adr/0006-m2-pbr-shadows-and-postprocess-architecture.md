# ADR-0006: M2 PBR 材质、阴影贴图、模块化着色器与后处理接口架构

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001 §9.4–§9.8, §19.1, §23](../architecture/URE-TD-001.md), [ADR-0004](./0004-m1-rendering-and-subsystem-boundaries.md)

## Context

M2（Materials & Lighting）要求在前向渲染管线上引入 Metallic-Roughness PBR 材质、Normal Map、多光源（方向光 + 点光源 + 环境光/基础 IBL）、Directional Shadow Map + PCF 软阴影以及 Post Process Pass 接口，同时必须遵守“移动端性能优先”“模块化着色器”“WebGL2 不泄漏到 Renderer Core”与“为未来 WebGPU 保留扩展性”四项约束。

## Decision

### 1. 模块化 GLSL ES 3.00 着色器组织（拒绝单一巨型 Uber-Shader）

- 在 `@ure/renderer-webgl2` 中将着色器拆分为独立功能片段（`shader-chunks.ts`）：
  - `PBR_BRDF_CHUNK`（GGX 法线分布、Smith 几何遮蔽、Schlick 菲涅耳、能量守恒漫反射与解析 IBL 环境反射）
  - `NORMAL_PERTURB_CHUNK`（基于 `dFdx`/`dFdy` 屏幕空间余切帧法线贴图扰动，无需强制顶点切线缓冲即可兼容程序化与 glTF 网格）
  - `SHADOW_SAMPLING_CHUNK`（深度偏移 + 可切换 3×3 PCF 软阴影过滤）
  - `OUTPUT_ENCODING_CHUNK`（ACES / Reinhard 色调映射与 Gamma 校正）
- 按用途组合为独立精简程序：`unlit`、`lit-basic`、`pbr`、`shadow-depth`（纯深度投影）与 `postprocess`（零 VBO 全屏三角形）。

### 2. 后端无关阴影与后处理契约扩展

- 在 `@ure/renderer-core` 的 `IRenderBackend` 中增加窄契约方法：
  - 阴影贴图：`createShadowMap` / `destroyShadowMap` / `beginShadowPass` / `drawShadowCaster` / `endShadowPass`
  - 后处理输出：`renderPostProcess(sourceTarget, viewport, config)`
- `ForwardRenderer` 调度顺序演进为：
  1. `ShadowRenderPass`（仅提交 `castShadow` 物体至阴影深度图，支持光空间 Texel 对齐抑抖）
  2. `OpaqueRenderPass`（不透明与 Alpha-Mask 物体，采样阴影贴图）
  3. `TransparentRenderPass`（透明物体后向混合）
  4. `PostProcessRenderPass`（开启时从离屏场景 FBO 执行 ACES/Reinhard Tone Mapping、曝光、对比度/饱和度/暗角与 Gamma 校正输出到屏幕）

### 3. 移动端画质档位自动联动

- **`performance` 档**：阴影分辨率 `512×512`（关闭 PCF 多采样）、**关闭离屏后处理 FBO**（直接在前向主 Pass 内完成输出编码，零额外全屏拷贝带宽开销）。
- **`balanced` 档**：阴影分辨率 `1024×1024`（开启 3×3 PCF）、开启离屏 ACES 后处理。
- **`quality` 档**：阴影分辨率 `2048×2048`（开启 3×3 PCF）、开启离屏 ACES 后处理。

## Consequences

### Positive

- `@ure/renderer-core` 依然保持 100% 平台无关与无头可测，`MockRenderBackend` 可完整验证阴影 Pass、点光源与后处理调度。
- 低端移动设备通过 `performance` 档自动规避离屏 FBO 与高分辨率阴影贴图开销。

### Trade-offs & Risks

- 首期采用单级 Directional Shadow Map，远景超大场景精度有限（Cascaded Shadow Maps 按 URE-TD-001 §9.7 留待后续阶段扩展）。
- 点光源首期在前向着色器中支持最多 4 盏活跃点光，满足 M2 中小场景并兼顾移动 GPU 寄存器预算。
