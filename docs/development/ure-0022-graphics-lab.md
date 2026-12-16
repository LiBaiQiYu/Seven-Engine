# Seven Graphics P2 · 四路对照实验台（Graphics Lab）

### URE-0022 · CPU 参考 / Three.js / Seven WebGL2 / Seven WebGPU 统一实验台

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`cff6d56` 加 P0/P1（URE-0015–0021）工作区
- 范围：在 `@ure/example-studio-compare` 内新增独立多页入口 `lab.html`（不破坏既有 `01 · 调频收音机` 页面及 69,872 三角形回归），实现四路统一实验输入、同步机位、实时差异热力图、像素探针、自动化硬件采集与离线重放门禁
- 排除项：不修改引擎渲染核心默认行为、不引入新编译器或独立 Graphics 包、不以单机 Intel 证据代替跨厂商验收

## 架构与实验设计

1. **统一实验输入与独立参考**（[lab-core.ts](../../apps/examples/studio-compare/src/lab-core.ts)，零 DOM / GPU 依赖）
   - 4 组固定可复现样本（`256×256`、DPR 1、黑底清屏、关闭环境镜面/阴影/TAA/Bloom/FXAA）：
     1. `encoding-greyscale`：5 档线性灰阶 `unlit` 球体 `[0.003, 0.02, 0.08, 0.25, 0.70]`（`toneMapping = none`），纯粹隔离输出编码（Seven `gamma 2.2` vs Three.js 分段 `sRGB`）。
     2. `pbr-sphere-metallic`：纯金属直接光材质球（`r = 0.20`、`metallic = 1`、Reinhard），隔离直接光 Cook-Torrance D·G·F。
     3. `pbr-sphere-dielectric`：电介质直接光球体（`r = 0.35`、`metallic = 0`、Reinhard），对照 Lambert 漫反射与 `F0 = 0.04` 镜面反射。
     4. `roughness-ladder`：5 档粗糙度阶梯 `[0.06, 0.15, 0.30, 0.55, 0.85]`（`metallic = 0.85`、Reinhard），同屏对照 GGX 峰值、高光叶宽与 Specular AA。
   - **独立 Float64 CPU 参考**：精确射线-球体求交 + 线性 HDR 盒式超采样累积（自动采集 `4×4 = 16 spp`，交互模式 `2×2 = 4 spp`），支持在 `gamma 2.2` 与分段 `sRGB` 之间切换编码以分离编码差异与 BRDF 差异。
2. **四路同步渲染与严格无回退**（[lab-views.ts](../../apps/examples/studio-compare/src/lab-views.ts) / [lab.html](../../apps/examples/studio-compare/lab.html)）
   - 共享同一份 `@ure/geometry` `createSphereGeometry({ radius: 1, widthSegments: 96, heightSegments: 64 })` 顶点与索引缓冲（Three.js 直接由该缓冲构造 `BufferGeometry`），消除网格剖分差异。
   - 同步轨道旋转、滚轮缩放、光源方位、主光强度与粗糙度；第 5 视图为可调倍率（`1× / 4× / 10× / 25×`）差异热力图（超过 `10/255` 紫红高亮），配实时全对数值指标表（MAE / RMSE / 最大通道差 / 超 10 占比 / PSNR）与悬停四路 RGB 像素探针。
   - Seven WebGPU 经 `openWebGpuSession` 启动，不可用时显式标注失败原因，**禁止静默回退到 WebGL2**。

## Intel 四路实测结果（256×256，DPR 1）

硬件环境：Chrome 159（Windows）、WebGL2 / Three.js r180 `ANGLE Intel(R) Graphics (0x0000A7AA) Direct3D11`、WebGPU `intel`（无回退、零验证错误）。原始归档：[P2-lab-intel.json](../graphics/evidence/P2-lab-intel.json)。

| 样本                    | 对照对                     | MAE (/255) | RMSE (/255) | 最大通道差 | 超 10/255 占比 | PSNR (dB) | 说明                                                |
| ----------------------- | -------------------------- | ---------: | ----------: | ---------: | -------------: | --------: | --------------------------------------------------- |
| `encoding-greyscale`    | Seven GL2 vs GPU           |  **0.000** |   **0.000** |      **0** |     **0.000%** | **99.99** | 双后端逐像素完全一致                                |
| `encoding-greyscale`    | Seven GL2 vs CPU (`γ=2.2`) |      0.301 |       4.682 |        158 |         0.604% |     34.72 | 仅 1px 轮廓 AA 差异，球内逐位一致                   |
| `encoding-greyscale`    | Three.js vs CPU (`γ=2.2`)  |      0.571 |       4.845 |        158 |         0.592% |     34.42 | 含编码差（暗球 `0.003` 差 `8/255`）                 |
| `encoding-greyscale`    | Three.js vs CPU (`sRGB`)   |  **0.284** |       4.609 |        160 |         0.574% |     34.86 | 切到 `sRGB` 后 MAE 从 `0.571` 降至 `0.284`          |
| `encoding-greyscale`    | Seven GL2 vs Three.js      |      0.282 |       1.252 |      **8** |         0.000% |     46.18 | 精确分离 `gamma 2.2` (`18`) 与 `sRGB` (`10`)        |
| `pbr-sphere-metallic`   | Seven GL2 vs GPU           |  **0.000** |       0.020 |      **1** |     **0.000%** | **81.98** | 双后端高度一致                                      |
| `pbr-sphere-metallic`   | Seven GL2 vs CPU (`γ=2.2`) |  **0.033** |   **0.308** |         14 |         0.018% | **58.36** | 贴合独立 Cook-Torrance 参考                         |
| `pbr-sphere-metallic`   | Seven GL2 vs Three.js      |      2.629 |       3.673 |     **73** |         0.168% |     36.83 | 暴露 Three.js 高度相关 Smith + 多重散射 + sRGB 差异 |
| `pbr-sphere-dielectric` | Seven GL2 vs GPU           |  **0.000** |       0.005 |      **1** |     **0.000%** | **94.08** | 双后端高度一致                                      |
| `pbr-sphere-dielectric` | Seven GL2 vs Three.js      |      1.091 |       1.716 |      **9** |         0.000% |     43.44 | 漫反射与电介质高光可见编码/BRDF 细差                |
| `roughness-ladder`      | Seven GL2 vs GPU           |  **0.000** |       0.014 |      **1** |     **0.000%** | **85.38** | 全阶梯双后端一致                                    |
| `roughness-ladder`      | Seven GL2 vs CPU (`γ=2.2`) |      0.178 |       2.335 |        134 |         0.478% |     40.76 | `r=0.06` 处体现 URE-0020 几何 Specular AA 展宽      |
| `roughness-ladder`      | Seven GL2 vs Three.js      |      0.813 |       3.499 |     **69** |         6.311% |     37.25 | 清晰区分两引擎高光/多重散射/编码特征                |

**P2 出口判据核对**：固定 4 组样本在无头与交互模式均 100% 可复现，同一份输入清晰区分了 **CPU 参考（Float64 `γ=2.2`/`sRGB`）**、**Three.js r180**、**Seven WebGL2** 与 **Seven WebGPU** 四路输出，并提前用定量数据揭示了后续 P3 要逐项验证的两个关键差异源：`G003`（Smith 可见性/多重散射）与 `G006`（Linear ↔ sRGB 输出编码）。

## 验证与回退

| 验收项               | 命令                                                                             | 预期                                                     | 实测                                  | 结论 | 证据位置                                   |
| -------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------- | ---- | ------------------------------------------ |
| 硬件四路自动采集     | `pnpm test:graphics-lab`                                                         | 4 样本 × 4 路通过、零回退、GL2 vs GPU `≤ 1/255`          | 4 样本全通过，GL2 vs GPU `max = 0..1` | 通过 | `docs/graphics/evidence/P2-lab-intel.json` |
| 离线契约与归档重放   | `pnpm check:graphics`                                                            | 全部图形契约测试通过（含回退/退化反例）                  | 17/17 通过                            | 通过 | `tools/graphics/graphics-lab.test.mjs`     |
| 收音机与多页应用构建 | `pnpm --filter @ure/example-studio-compare test && build`                        | 收音机 2 项测试通过，`index.html` 与 `lab.html` 构建成功 | 2/2 通过，双页构建通过                | 通过 | `apps/examples/studio-compare`             |
| 工程与计划门禁       | `pnpm check:plan`、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、`pnpm test` | 零回归                                                   | 全通过                                | 通过 | 本记录                                     |

- **启动交互页面**：`pnpm demo:lab`（打开 `http://127.0.0.1:5186/lab.html`）或 `pnpm --filter @ure/example-studio-compare dev`。
- **回退**：移除 `lab.html`、`src/lab-*.ts`、`src/lab.css`、`tools/graphics/test-graphics-lab.mjs`、`tools/graphics/graphics-lab.test.mjs` 与对应脚本项，保留原 `01 · 调频收音机` 与 P0/P1 证据。
- **下一步**：进入 **P3 PBR 与颜色契约**，首项启动 **G002（Schlick 菲涅耳）**，随后按目录推进 G003–G010。
