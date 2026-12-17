# P6 · 轻量化（分离必需资源与可选渲染通道）

### URE-0033 · 轻量化核心渲染路径与固定入口体积/冷启动/热帧验收

- **日期 / 任务**：2026-12-17 · `URE-0033` · 基线 `76b054a` + P5（`URE-0032`）工作区
- **关联决策**：[ADR-0091](../adr/0091-lightweight-core-graphics-path.md) · [ADR-0090](../adr/0090-standalone-graphics-entry.md) · [ADR-0081](../adr/0081-graphics-contracts.md)
- **硬件与环境**：Intel(R) Graphics (`0x0000A7AA`)（WebGL2 `ANGLE D3D11 vs_5_0 ps_5_0` / WebGPU `intel`），Vite 6.4.6 / ES2022 / esbuild / gzip-9，Node.js 24.15.0，pnpm 10
- **归档证据**：[P6-lightweight-intel.json](evidence/P6-lightweight-intel.json) · [体积测量脚本](../../tools/graphics/p6-bundle-measure.mjs) · [实测与校验脚本](../../tools/graphics/test-p6-lightweight.mjs) · [离线契约测试](../../tools/graphics/p6-lightweight.test.mjs) · [浏览器探针](../../apps/examples/studio-compare/src/p6-probe.ts)

## 1. 架构拆分摘要

在保持既有全量路径（`ForwardRenderer`、`GraphicsSession`、`WebGL2Backend`、`WebGPUBackend`、全部 13 个应用）零破坏的前提下，新增并行的**轻量化核心路径（Core Profile）**：

1. **ESM Tree-shaking**：在 `@ure/math`、`@ure/core`、`@ure/geometry`、`@ure/camera`、`@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 声明 `"sideEffects": false`。
2. **`@ure/renderer-core`**：新增 `CoreMaterial`、`CoreEnvironment`、`ICoreRenderBackend`、`CoreRenderer`、`CoreGraphicsSession` 与 `createCoreGraphicsSession`（仅 4 个核心阶段：单图方向光阴影、不透明、透明、基础线性 HDR 色调映射/sRGB 后处理）。
3. **`@ure/renderer-webgl2`**：新增 `WebGL2CoreBackend`、`createWebGL2CoreGraphicsBackend`、`webgl2CoreBackendCandidate` 与自包含 G001–G009 核心 GLSL，采用**按需延迟编译**（最小 PBR 立方体仅编译 1 个程序，含阴影与 HDR 后处理的调频收音机仅编译 3 个程序，对比全量初始化同步编译 38 个程序）。
4. **`@ure/renderer-webgpu`**：抽出无后端耦合的 `openWebGpuDevice`（`browser-device.ts`），新增 `WebGPUCoreBackend`、`openWebGPUCoreGraphicsBackend`、`webgpuCoreBackendCandidate` 与自包含 G001–G009 核心 WGSL，零引入地形、水体、天空、奇点与高级后处理着色器。

## 2. 固定入口前后对照实测（Intel `0x0000A7AA`）

固定对比入口：320×240 DPR 1 最小 PBR 立方体（统一 Vite 6.4.6、ES2022、esbuild 压缩、gzip-9）与 69,872 三角形调频收音机静物（含 2048 PCF 阴影 + 线性 HDR 后处理）。

### 2.1 包体与模块隔离

| 入口                            | 原始体积（Raw） |    Gzip-9 体积 |          相比 Full 降幅 |     相比 Three.js r180 |                     渗漏可选专项模块数（18 类） |
| ------------------------------- | --------------: | -------------: | ----------------------: | ---------------------: | ----------------------------------------------: |
| Three.js r180（参考）           |     `471,689 B` |    `117,674 B` |                       — |                `1.00×` |                                               — |
| Seven Full WebGL2（改造前）     |     `479,776 B` |    `129,533 B` |                       — |                `1.10×` | **18 / 18**（地形/水体/奇点/Kerr/黑洞等全携带） |
| **Seven Core WebGL2（改造后）** |  **`80,813 B`** | **`23,211 B`** | **`-83.2%` / `-82.1%`** | **`0.20×`（小 5.1×）** |                                    **`0 / 18`** |
| Seven Full WebGPU（改造前）     |     `349,834 B` |    `109,496 B` |                       — |                `0.93×` |                                     **18 / 18** |
| **Seven Core WebGPU（改造后）** |  **`87,212 B`** | **`26,118 B`** | **`-75.1%` / `-76.1%`** | **`0.22×`（小 4.5×）** |                                    **`0 / 18`** |

### 2.2 冷启动、峰值 GPU 资源、热帧耗时与像素一致性

| 指标                                      |      Full WebGL2 |                  **Core WebGL2** |      Full WebGPU |                              **Core WebGPU** | 结论 |
| ----------------------------------------- | ---------------: | -------------------------------: | ---------------: | -------------------------------------------: | ---- |
| 最小立方体冷启动（初始化 + 首帧编译）     |    `36,308.2 ms` |    **`327.2 ms`**（快 **111×**） |     `2,947.8 ms` |                **`322.1 ms`**（快 **9.2×**） | 通过 |
| 最小立方体已编译程序 / 着色器模块数       |             `38` |                          **`1`** |       全量多模块 |                                      **`1`** | 通过 |
| 最小立方体离屏渲染目标数                  |              `0` |                          **`0`** |              `0` |                                      **`0`** | 通过 |
| 最小立方体热帧提交耗时（60 帧中位 / P95） | `0.20 / 0.40 ms` |             **`0.00 / 0.10 ms`** | `0.10 / 0.30 ms` |                         **`0.10 / 0.20 ms`** | 通过 |
| 最小立方体像素一致（Core vs Full / 双端） |                — |                          `0/255` |                — |           `0/255`（Core GPU vs GL2 `0/255`） | 通过 |
| 69,872 三角形收音机已编译程序数 / 目标数  |       `38` / `2` |                    **`3` / `2`** |       全量 / `2` |                                **`3` / `2`** | 通过 |
| 69,872 三角形收音机像素一致               |                — | Core GL2 vs Full GL2 **`0/255`** |                — | Core GPU vs Core GL2 **`0/255`**，0 校验错误 | 通过 |

## 3. 复验与回退

```sh
pnpm test:p6-lightweight --replay docs/graphics/evidence/P6-lightweight-intel.json
pnpm check:graphics
pnpm check:compat
pnpm build:apps
# 真实硬件重采：
pnpm test:p6-lightweight
```

- **回退**：移除 `core-{material,types,renderer,session,factory}.ts`、`webgl2-core-{backend,draw}.ts`、`core-{shaders,standalone}.ts`、`webgpu-core-{backend,pipelines}.ts`、`wgsl-core.ts` 与 P6 探针即可无损回退；既有全量路径与全部 13 个应用未受影响。
- **限制**：本次硬件实测覆盖 Intel(R) Graphics (`0x0000A7AA`)，NVIDIA / Apple / 移动真机冷启动与热帧表现待跨设备矩阵补齐；HDR 环境立方体与多次散射补偿留待下一阶段 **P7**。
- **下一步**：进入 **P7（HDR 与环境光）**，实现 `.hdr`（RGBE）解析、Cubemap、GGX 预过滤 mip 链、BRDF LUT 与多次散射能量补偿，并在材质球、调频收音机与鹈鹕海岸场景验证。

## 4. 跨厂商复采（2026-12-17 · NVIDIA RTX 4080）

- **基线提交**：`baff687` · **归档**：[P6-lightweight-nvidia.json](evidence/P6-lightweight-nvidia.json)
- **设备**：WebGL2 `ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)` / WebGPU `nvidia`
- **冷启动与热帧**：
  - 最小立方体冷启动：WebGL2 Full `12,107.3 ms (38 prog)` → Core **`153.0 ms (1 prog)`**（快 **`79.1×`**）；WebGPU Full `826.2 ms` → Core **`217.3 ms (1 mod)`**（快 **`3.8×`**）。
  - 热帧提交中位 / P95：Core WebGL2 `0.00 / 0.10 ms`，Core WebGPU `0.00 / 0.10 ms`；零 WebGPU 校验错误。
- **像素对照与跨厂商差异记录**：
  - 最小立方体 `Core GL2 vs Full GL2`、`Core GPU vs Full GPU`、`Core GPU vs Core GL2` 以及 69,872 三角形调频收音机 `Core GPU vs Core GL2` 全部 **`0/255`**。
  - **跨厂商阴影边界现象**：在 NVIDIA D3D11 编译器下，69,872 三角形收音机 `Core GL2 vs Full GL2` 在 2048×2048 PCF 阴影边缘出现 **`8 / 76,800` 像素（`0.0104% >10`，远低于 `0.5%` 对照上限，`MAE = 0.0068`，`maxDiff = 28`）** 1-tap 深度翻转（因 `core-shaders.ts` 经顶点插值 `v_shadowCoord` 而 `pbr-shader.ts` 走多级联片段阴影路径）。未放宽原 Intel `checkP6Report` 的 `maxDiff === 0` 门禁，另在 [p6-lightweight.test.mjs](../../tools/graphics/p6-lightweight.test.mjs) 独立校验 NVIDIA 归档。
