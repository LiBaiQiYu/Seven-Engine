# G008 · 相机投影与双端线性深度重建契约

### URE-0028 · P3 第七项：双裁剪深度一致性、远平面灾难性抵消修复与双端无损读回

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`fb3cffc` 加本地 `ADR-0082`~`0089` 与 `G006`–`G007` 工作区
- 范围：建立 G008 机器可读契约（[G008-projection.contract.json](G008-projection.contract.json)）、独立 Float64 参考（6 组透视/正交相机 × 128 深度样本 = 768 浮点/端）、双裁剪空间约定（`minus-one-to-one` vs `zero-to-one`）硬件深度一致检验、生产着色器提取探针与 NVIDIA RTX 4080 双端无损读回；归档旧版 `(2*n*f) / (f + n - (2*z - 1)*(f - n))` 在大近远比远平面的灾难性抵消反例，将 WebGL2（`shader-chunks.ts` `LINEAR_DEPTH_CHUNK`）与 WebGPU（`wgsl-common.ts` `WGSL_DEPTH`）统一升级至无抵消等价形式 `(n * f) / max(f * (1 - z) + n * z, 1e-6)`
- 排除项：不引入反向深度（Reverse-Z，留待长期路线评估）；不改写历史 G001–G007 归档；Intel/AMD 及移动真机留待跨端复测

## 数学定义与灾难性抵消根因

对于右手系视图空间深度 $d = -z_{\text{view}} \in [n, f]$：

- **WebGL2（`minus-one-to-one`）**：投影矩阵将 $[n, f]$ 映至 $z_{\text{ndc}} \in [-1, 1]$，硬件深度缓冲存储 $z_{\text{buf}} = \frac{1}{2} z_{\text{ndc}} + \frac{1}{2} \in [0, 1]$。
- **WebGPU（`zero-to-one`）**：投影矩阵直接将 $[n, f]$ 映至 $z_{\text{ndc}} = z_{\text{buf}} \in [0, 1]$。
- **硬件深度一致不变量**：两种约定在硬件深度缓冲中得到完全相同的函数 $z_{\text{buf}}(d) = \dfrac{f(d - n)}{d(f - n)}$（透视）与 $\dfrac{d - n}{f - n}$（正交）。

因此双端线性深度重建的精确逆变换为：

$$
d(z_{\text{buf}}) = \begin{cases}
n + (f - n)\,z_{\text{buf}}, & \text{正交} \\
\dfrac{n \cdot f}{f(1 - z_{\text{buf}}) + n\,z_{\text{buf}}}, & \text{透视}
\end{cases}
$$

**旧版公式灾难性抵消反例（归档 [G008-legacy-nvidia.json.gz](evidence/G008-legacy-nvidia.json.gz)）**：

- 旧代码写作 `(2.0 * n * f) / max(f + n - (z * 2.0 - 1.0) * (f - n), 0.0001)`。
- 在大近远比相机 `persp-wide-range`（`near = 0.05, far = 2000`，比值 `40,000:1`）的远平面 `z = 1.0` 处：
  - Float32 下 `f + n = 2000.050049`、`f - n = 1999.949951`，二者相减产生灾难性抵消，丢失约 15 位尾数，得到 `0.100097656` 而非精确的 `0.1`；
  - 双端实测远平面深度仅返回 **`1998.0488`** 而非 **`2000.0`**（相对误差 **`9.756e-4`**、绝对偏差 `1.95` 世界单位），且 WebGPU vs WebGL2 端间相对差高达 **`4.476e-4`**。
- 改用代数等价的正项加权分母 `f * (1.0 - z) + n * z` 后，两项恒非负、零大数相减，ALU 指令更少，远平面 `z = 1.0` 精确得到 `2000.0`，最大相对误差降至 **`1.429e-7`**（精度提升 **6,825 倍**），端间相对差降至 **`2.030e-7`**（提升 **2,205 倍**）。

## NVIDIA RTX 4080 双端无损读回数据（6 相机 × 128 样本 = 768 浮点/端）

覆盖标准透视（`0.1–200`）、宽范围透视（`0.05–2000`）、紧凑透视（`1–50`）、极近平面透视（`0.01–100`）与两组正交相机（`0.1–100`、`0.5–500`）。诊断预算：相对误差 `< 5e-5`、端间相对差 `< 1e-6`。原始归档：[G008-standard-nvidia.json.gz](evidence/G008-standard-nvidia.json.gz) 与 [G008-standard-nvidia-report.json](evidence/G008-standard-nvidia-report.json)。

| 指标                                             | 旧实现双端 (`G008-legacy`) | 升级后 WebGL2 (`ANGLE RTX 4080`) | 升级后 WebGPU (`nvidia lovelace`) |
| ------------------------------------------------ | -------------------------: | -------------------------------: | --------------------------------: |
| 读回样本数                                       |                        768 |                              768 |                               768 |
| 非有限 / 非单调                                  |                      0 / 0 |                            0 / 0 |                             0 / 0 |
| 近远平面端点精确性（`endpointsOk`）              |                   **失败** |                         **通过** |                          **通过** |
| `persp-wide-range` 远平面 `z=1`（标准 `2000.0`） |                `1998.0488` |                     **`2000.0`** |                      **`2000.0`** |
| 最大相对误差（vs Float64）                       |                 `9.756e-4` |                   **`1.429e-7`** |                    **`1.429e-7`** |
| WebGPU vs WebGL2 最大相对差                      |                 `4.476e-4` |                                — |                    **`2.030e-7`** |

## 生产改动与回归

- **WebGL2**：更新 [shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts) 的 `LINEAR_DEPTH_CHUNK`（`linearizeSceneDepth`，全管线 GTAO、SSR、体积雾、软粒子、条带、折射、水体与景深共享）。
- **WebGPU**：更新 [wgsl-common.ts](../../packages/renderer-webgpu/src/wgsl-common.ts) 的 `WGSL_DEPTH`（`linearDepth`）。
- **回归**：`pnpm check:graphics`（42/42）、`pnpm test:parity`（659 步全通过，最差 `0.1367%` @ `629 decalOrtho`，最大材质差 `2`）、`pnpm check:plan`、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（116 文件 / 341 测试）全部通过。

| 验收项                 | 命令                   | 预期                                                | 实测                                                           | 结论 | 证据位置                                              |
| ---------------------- | ---------------------- | --------------------------------------------------- | -------------------------------------------------------------- | ---- | ----------------------------------------------------- |
| 硬件双端无损读回       | `pnpm test:projection` | 768 点相对误差 `< 5e-5`、端点精确、端间 `< 1e-6`    | 双端最大相对误差 `1.429e-7`、端间 `2.030e-7`、端点全精确       | 通过 | `docs/graphics/evidence/G008-standard-nvidia.json.gz` |
| 离线契约与新旧归档重放 | `pnpm check:graphics`  | 42/42 通过，覆盖双裁剪约定、错配/线性混合与抵消反例 | 42/42 通过                                                     | 通过 | `tools/graphics/projection-contract.test.mjs`         |
| 659 步双端画面对照     | `pnpm test:parity`     | 659 步超 `10/255` 占比 `<= 0.5%`                    | 659 步全通过，最差 `0.1367%`（629 `decalOrtho`），最大材质差 2 | 通过 | 本记录                                                |

- **回退**：恢复 `shader-chunks.ts` 与 `wgsl-common.ts` 中的旧 `2*n*f / (f+n - ndc*(f-n))` 表达式，保留新旧两份 G008 归档与契约测试。
- **下一步**：推进 **G009（色调映射）**，验证固定曝光下的 Reinhard 与 ACES 单调性、饱和区与 HDR 范围，随后进入 **G010（白炉测试）** 完成 P3 闭环。
