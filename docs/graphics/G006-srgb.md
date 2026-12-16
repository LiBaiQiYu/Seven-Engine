# G006 · Linear ↔ sRGB 分段转换契约与双端验证

### URE-0026 · P3 第五项：IEC 61966-2-1 分段 sRGB 契约、暗部偏差修复与双端无损读回

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`fb3cffc` 加本地对齐工作区（`ADR-0082`~`0089`）
- 范围：建立 G006 机器可读契约（[G006-srgb.contract.json](G006-srgb.contract.json)）、独立 Float64 参考、生产着色器提取探针与 NVIDIA RTX 4080 双端无损读回；归档修复前旧版 `pow(1/2.2)` / `pow(2.2)` 近似反例，将 WebGL2（`shader-chunks.ts`、`postprocess-shaders.ts`、`pbr-shader.ts`、`stylized-pbr-chunk.ts`、`decal-shader.ts`、`refraction-shader.ts`、`shaders.ts`、`terrain-splat-shader.ts`）、WebGPU（`wgsl-common.ts`、`wgsl-post.ts`、`wgsl-stylized.ts`、`wgsl-pbr.ts`、`wgsl-lens.ts`、`wgsl-decal-patterns.ts`、`wgsl-terrain-pom.ts`）及 P2 Graphics Lab 默认 CPU 参考同步升级至 IEC 61966-2-1 分段 sRGB，保留自定义 `gamma != 2.2`（含 `gamma = 1.0` 线性直通）路径
- 排除项：不修改硬件 sRGB 纹理格式契约（仍留待 Phase 0/2）；不改写历史 G001–G005 与 Intel P2 Lab 归档；Intel/AMD 及移动真机留待跨端复测

## 数学定义与边界

按照 IEC 61966-2-1 规范，对单通道输入做 `[0, 1]` 钳制后采用分段传递函数：

$$
E_{\text{sRGB}}(c) = \begin{cases}
12.92\,c, & c \le 0.0031308 \\
1.055\,c^{1/2.4} - 0.055, & c > 0.0031308
\end{cases}
$$

$$
D_{\text{sRGB}}(s) = \begin{cases}
s / 12.92, & s \le 0.04045 \\
\left(\dfrac{s + 0.055}{1.055}\right)^{2.4}, & s > 0.04045
\end{cases}
$$

**必须满足的数学不变量**：

1. **有限性与端点钳制**：输入 `-1e-5, 0` 映射至 `0`，输入 `1, 1 + 1e-5` 映射至 `1`，全点有限且落在 `[0, 1]`（允许 `2e-7` Float32 舍入容差）。
2. **单调性**：编解码在 `[0, 1]` 上严格单调不减。
3. **阈值两侧连续性**：覆盖编码阈值 `0.0031308 ± {1e-6, 1e-5}` 与解码阈值 `0.04045 ± {1e-6, 1e-5}`，两侧单调且跨阈步长 `< 5e-5`。
4. **往返一致性**：`D_sRGB(E_sRGB(c))` 与 `c` 的最大绝对误差 `< 3e-6`。
5. **防重复编码**：二次编码 `E_sRGB(E_sRGB(0.18)) = 0.7093` vs 单次 `0.4614`（偏差 `+0.248` / `+63/255`）被契约测试拦截；生产输出仅在 `abs(gamma - 2.2) < 0.01` 时应用 `linearToSrgb`，确保 `gamma = 1.0` 原始线性输出（如 `parity-terrain`）不被二次编码。

**旧实现 `pow(1/2.2)` / `pow(2.2)` 反例（归档 [G006-legacy-nvidia.json.gz](evidence/G006-legacy-nvidia.json.gz)）**：

- **暗部抬升**：在线性 `0.002163` 处编码偏差高达 `+0.03352`（`+8.55/255`）；在 P2 Lab 灰阶最暗球 `0.003` 处旧版输出 `0.07132`（`18/255`），标准分段 sRGB 为 `0.03876`（`10/255`），即实测的 **`+8/255` 暗部偏差**。
- **暗部解码压暗**：在 sRGB 阈值 `0.04045` 处，旧版 `pow(0.04045, 2.2) = 0.0008614`，较标准 `0.0031308` 损失 **72.5%** 线性亮度；中亮部 `0.7493` 处解码最大绝对偏差 `0.008528`。

## NVIDIA RTX 4080 双端无损读回数据（12,336 点/端）

覆盖编码（4,115 点）、解码（4,113 点）与往返（4,108 点），二次加密低亮度及阈值邻域。诊断预算：编码 `< 2e-6`、解码 `< 2e-6`、往返 `< 3e-6`。原始归档：[G006-standard-nvidia.json.gz](evidence/G006-standard-nvidia.json.gz) 与 [G006-standard-nvidia-report.json](evidence/G006-standard-nvidia-report.json)。

| 指标                                           | 旧实现双端 (`G006-legacy`) | 升级后 WebGL2 (`ANGLE RTX 4080`) | 升级后 WebGPU (`nvidia lovelace`) |
| ---------------------------------------------- | -------------------------: | -------------------------------: | --------------------------------: |
| 读回样本数（编码 / 解码 / 往返）               |                     12,336 |                           12,336 |                            12,336 |
| 非有限 / 越界 / 非单调                         |                  0 / 0 / 0 |                        0 / 0 / 0 |                         0 / 0 / 0 |
| 端点钳制与阈值连续性                           |                       通过 |                             通过 |                              通过 |
| 编码最大绝对误差（vs Float64）                 |                 `3.352e-2` |                    **`1.66e-7`** |                     **`1.86e-7`** |
| 解码最大绝对误差（vs Float64）                 |                 `8.528e-3` |                    **`2.88e-7`** |                     **`2.88e-7`** |
| 往返最大绝对误差（`decode(encode(c))` vs `c`） |                  `1.19e-7` |                    **`3.58e-7`** |                     **`3.58e-7`** |
| `encode(0.003)`（标准 `0.03876` = `10/255`）   |      `0.07132`（`18/255`） |        **`0.03876`**（`10/255`） |         **`0.03876`**（`10/255`） |
| `decode(0.04045)`（标准 `0.0031308`）          |    `0.0008614`（`-72.5%`） |                **`0.003130805`** |                 **`0.003130805`** |
| WebGPU vs WebGL2 最大绝对差                    |                  `2.38e-7` |                                — |                     **`3.58e-7`** |

## 生产改动与回归

- **WebGL2**：在 [shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts) 的 `OUTPUT_ENCODING_CHUNK` 新增具名 `linearToSrgb` 与 `srgbToLinear`，更新 `applyToneMappingAndGamma` 与 `postprocess-shaders.ts` 在 `abs(gamma - 2.2) < 0.01` 时调用 `linearToSrgb`，并将 `pbr-shader.ts`、`stylized-pbr-chunk.ts`、`decal-shader.ts`、`refraction-shader.ts`、`shaders.ts`、`terrain-splat-shader.ts` 的贴图解码统一至 `srgbToLinear`。
- **WebGPU**：在 [wgsl-common.ts](../../packages/renderer-webgpu/src/wgsl-common.ts) 的 `WGSL_ENCODING` 新增具名 `linearToSrgb` 与 `srgbToLinear`，同步更新 `encode`、`wgsl-post.ts`、`wgsl-stylized.ts`、`wgsl-pbr.ts`、`wgsl-lens.ts`、`wgsl-decal-patterns.ts`、`wgsl-terrain-pom.ts`。
- **P2 Graphics Lab 实测（RTX 4080 四路同步对照）**：
  - `encoding-greyscale`：Seven WebGL2 vs WebGPU 与 Seven WebGL2 vs Three.js r180 均达到 **`MAE = 0.000`、`maxDiff = 0/255`、`PSNR = 99.99 dB`**（原 `8/255` 暗部偏差彻底归零）。
  - `pbr-sphere-dielectric`：Seven vs Three.js PSNR 由 `43.46 dB` 升至 **`46.08 dB`**（`+2.62 dB`），Seven 双端 `maxDiff = 1`（`101.07 dB`）。
  - `pbr-sphere-metallic` / `roughness-ladder`：Seven 双端 `maxDiff = 2 / 1`，超 `10/255` 均为 `0.000%`（`81.34 / 84.44 dB`），`roughness-ladder` 对 Three.js `MAE` 降至 **`0.307`**。
- **659 步双端画面对照（`pnpm test:parity`）**：659 步全通过，最差 `0.1367%`（第 629 步 `decalOrtho`，远低于 `0.5%` 上限），最大材质 RGB 差 `2/255`。

| 验收项                 | 命令                     | 预期                                                | 实测                                                           | 结论 | 证据位置                                              |
| ---------------------- | ------------------------ | --------------------------------------------------- | -------------------------------------------------------------- | ---- | ----------------------------------------------------- |
| 硬件双端无损读回       | `pnpm test:srgb`         | 12,336 点编解码 `< 2e-6`、往返 `< 3e-6`、零回退     | 编码 `<= 1.86e-7`、解码 `2.88e-7`、往返与端间 `3.58e-7`        | 通过 | `docs/graphics/evidence/G006-standard-nvidia.json.gz` |
| 离线契约与新旧归档重放 | `pnpm check:graphics`    | 34/34 通过，覆盖端点、阈值、双编码与新旧硬件归档    | 34/34 通过                                                     | 通过 | `tools/graphics/srgb-contract.test.mjs`               |
| P2 四路实验台回归      | `pnpm test:graphics-lab` | 4 样本双端 `<= 10/255` 且灰阶对 Three.js `<= 1/255` | 全通过，`encoding-greyscale` 对 Three.js `0/255`（`99.99 dB`） | 通过 | 本记录                                                |
| 659 步双端画面对照     | `pnpm test:parity`       | 659 步超 `10/255` 占比 `<= 0.5%`                    | 659 步全通过，最差 `0.1367%`（629 `decalOrtho`），最大材质差 2 | 通过 | 本记录                                                |

- **回退**：恢复上述 WebGL2/WebGPU 着色器中的 `pow(..., 1.0/gamma)` 与 `pow(..., 2.2)`，将 `lab-core.ts` 默认 `cpuEncoding` 切回 `'gamma22'`，保留新旧两份 G006 归档与契约测试。
- **下一步**：推进 **G007（法线矩阵）**，验证非均匀缩放、逆转置与不同顶点/实例缓冲布局下的双端法线变换精度。
