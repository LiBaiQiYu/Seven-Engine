# ADR-0092 · HDR 环境立方体、GGX 预过滤、BRDF LUT 与多次散射 IBL（P7）

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** `@ure/assets`、`@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu`
- **关联** [ADR-0081](0081-graphics-contracts.md)、[ADR-0090](0090-standalone-graphics-entry.md)、[ADR-0091](0091-lightweight-core-graphics-path.md)、[G010 白炉测试](../graphics/G010-white-furnace.md)

## Context

P0–P6 已建立双端一致的 G001–G010 直接光数学契约、独立图形入口与轻量化 Core 路径，但环境光仍仅有解析半球近似（[URE-MEMO-001 §2](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)）：

1. `@ure/assets` 缺少 Radiance `.hdr`（RGBE）解析与编码能力。
2. `IRenderBackend` / `ICoreRenderBackend` 仅有 2D `rgba8`/`rgb8`/`depth24` 纹理，缺少 `rgba16f` 线性浮点纹理与原生 6 面 `Cubemap` 契约。
3. G010（`URE-0030`）已实测证明单次散射 GGX 在粗糙导体（`r=1, N·V=1`）损失 `69.3%` 能量，多次散射补偿需随 BRDF LUT 协同落地。

## Decision

在严守既有依赖 DAG 与零破坏兼容的前提下，分四层打通完整的 HDR IBL 管线：

1. **`@ure/assets`（`.hdr` RGBE 资产解析与编码）**：
   - 新增 `parseHdr` 与 `encodeHdr`，支持 Radiance `#?RADIANCE`/`#?RGBE` 头解析、自适应新式 RLE 与非压缩 RGBE 扫描线，输出线性 RGBA `Float32Array`（拒绝截断与非有限输入）。
2. **`@ure/renderer-core`（Cubemap / `rgba16f` 契约与确定性烘焙器）**：
   - `TextureFormat` 扩展 `'rgba16f'`（`Uint16Array` IEEE-754 binary16，核心 WebGL2 与 WebGPU 均原生支持线性过滤，无需可选 `float32-filterable` 扩展）。
   - 新增 `CubemapDesc`、`CubemapMipLevel`、`CubemapHandle` 及可选后端方法 `createCubemap` / `destroyCubemap`，在 `ForwardRenderer`、`CoreRenderer`、`GraphicsSession`、`CoreGraphicsSession` 中统一跟踪并在上下文/设备恢复时自动重建。
   - `AmbientLightData`（全量与 Core 环境）新增可选 `envMap`、`brdfLut`、`envRotation`（弧度）、`irradianceSh`（L2 9×RGB 球谐漫反射辐照度）与 `multiScatterEnabled`；未绑定 `envMap` 时严格保留原有解析半球回退，零影响既有 659 步 parity 与 13 个应用。
   - 新增纯 CPU 确定性烘焙工具 `bakeHdrEnvironment`（等距柱状 HDR → 6 面 `rgba16f` GGX 预过滤 mip 链 + L2 SH 漫反射辐照度）、`generateBrdfLut`（与 G003 一致的高度相关 Smith GGX `rgba16f` Split-Sum LUT）及 `float32ToFloat16` / 合成测试环境工具，保持 100% tree-shakeable 不膨胀 P6 最小包体。
3. **双端着色器与 Fdez-Agüera 多次散射能量补偿**：
   - WebGL2（`WebGL2CoreBackend` 与 `WebGL2Backend`）与 WebGPU（`WebGPUCoreBackend` 与 `WebGPUBackend`）同步支持 `rgba16f` 2D 纹理与 6 面 mipmapped `samplerCube` / `texture_cube<f32>`。
   - 绑定 `envMap` + `brdfLut` 时启用 Fdez-Agüera (2019) 多次散射 IBL 补偿：$F_{\text{ss}} = F_0 \cdot s + b$，$E_{\text{ss}} = s + b$，$F_{\text{avg}} = F_0 + \frac{1-F_0}{21}$，$F_{\text{ms}} = \frac{E_{\text{ss}} F_{\text{avg}}}{1 - F_{\text{avg}}(1 - E_{\text{ss}})}$，在白炉（$L\equiv 1, F_0=1$）下严格恢复 $1.000$ 能量守恒，并由同一能量因子调制电介质漫反射 $k_D$。

## Consequences

- **收益**：同一份线性 HDR 辐射输入可在 WebGL2 与 WebGPU 双端驱动材质球、调频收音机金属与海岸场景，白炉能量守恒可实测复验，且未绑定 `envMap` 的既有场景零变化、P6 最小立方体包体零退化。
- **限制**：当前预过滤与 BRDF LUT 采用确定性 CPU 烘焙（64² cubemap + 64² LUT < 50 ms），高分辨率实时动态环境重烘焙留待后续 WebGPU Compute 管线扩展。
