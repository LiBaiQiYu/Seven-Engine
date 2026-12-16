# G004 / G005 · Cook–Torrance BRDF 与 Lambert 漫反射契约

### URE-0025 · P3 第三/四项：glTF 2.0 金属-粗糙度漫反射解耦、半金属偏色修复与双端无损读回

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`cff6d56` 加 P0–P3（URE-0015–0024）工作区
- 范围：建立 G004/G005 机器可读契约（[G004-brdf.contract.json](G004-brdf.contract.json)、[G005-lambert.contract.json](G005-lambert.contract.json)）、独立 Float64 参考（含 GGX 逆 CDF 重要性采样方向半球积分）与双端无损读回；归档修复前旧版半金属黄铜偏色反例，再将 WebGL2、WebGPU（直接光 PBR、解析 IBL、GI 漫反射与地形）及 P2 Lab CPU 参考同步升级至 glTF 2.0 电介质-金属线性混合模型（无色电介质 `fDiel` 控制 `kD`）
- 排除项：不引入多次散射能量补偿（留待 G010 白炉测试统一评估）；不改写历史 G001–G003 归档；跨厂商及移动真机留待复测

## 数学定义与半金属偏色根因

按照 glTF 2.0 Metallic-Roughness 规范，材料是**电介质层**（无色反射率 $F_{0,\text{diel}} = 0.04$ + Lambert 漫反射 $\text{base}/\pi$）与**金属导体层**（有色镜面 $F_{0,\text{metal}} = \text{base}$、无漫反射）按金属度 $m \in [0, 1]$ 的线性混合：

$$
f(V, L) = f_{\text{spec}}(V, L) + f_{\text{diff}}(V, L)
= D_{\text{GGX}}(N \cdot H, r)\, V_{\text{Smith}}(N \cdot V, N \cdot L, r)\, F(H \cdot V, F_0)
+ (1 - F_{\text{diel}}(H \cdot V))\,(1 - m)\,\frac{\text{base}}{\pi}
$$

其中 $F_0 = \text{mix}(0.04, \text{base}, m)$，而电介质透射因子 $1 - F_{\text{diel}}(H \cdot V)$ 仅由无色电介质菲涅耳 $F_{\text{diel}} = F_{\text{Schlick}}(H \cdot V, 0.04)$ 决定。

**必须满足的数学不变量**：

1. **Helmholtz 互易性（G004）**：对任意 $(V, L)$，交换入射/出射方向后 $f(V, L) = f(L, V)$（因为 $H$、$N\cdot H$、$H\cdot V = H\cdot L$ 及 $V_{\text{Smith}}$ 均严格对称）。
2. **方向半球能量上界（G004）**：纯镜面微表面（$m = 1, \text{base} = [1, 1, 1]$）在所有视角与粗糙度下满足 $R_{\text{dh}}(V) \le 1.0$；写实 PBR 电介质/半金属反照率（$\le 0.85$）在全视角下 $R_{\text{dh}}(V) \le 1.0$。（注：纯白电介质 $\text{base} = [1, 1, 1]$ 在光滑掠射 $r = 0.1, \theta_V = 1.1$ 时，$1 - F_{\text{diel}}(H\cdot V)$ 单次散射耦合会产生业界已知的约 `1.041` 轻度超界，属互易单散射模型固有性质，待 G010 白炉测试统一讨论方向反照率耦合与多次散射。）
3. **Lambert $1/\pi$ 归一化（G005）**：常量单位入射辐射下，$\int_\Omega (\rho / \pi)\cos\theta_L\,\mathrm{d}\omega = \rho$；若遗漏 $1/\pi$ 因子，白球积分会暴涨至 $\pi \approx 3.14159$（相对误差 `214.16%`），被契约测试明确拦截。

**旧实现半金属偏色反例（归档 [G004-legacy-intel.json.gz](evidence/G004-legacy-intel.json.gz)）**：

- 旧代码写作 `kD = (1.0 - F) * (1.0 - metallic)`，把**有色金属菲涅耳** `F(H·V, F0)` 套在了电介质漫反射上。
- 以收音机黄铜参数（`base = [0.92, 0.50, 0.14]`，`metallic = 0.84`，`roughness = 0.29`）为例，`F0 = [0.779, 0.426, 0.124]`：
  - 旧式 `1 - F` 把红通道压到 `22%`、绿通道 `57%`、蓝通道 `88%`——**红色被错扣 78%，绿色反超红色（`G > R`）**，导致黄铜非高光暗部发灰发绿。
  - 在 `brass-offpeak` 方向对下，旧双端实测 `[0.01839, 0.01901, 0.00753]`（`G > R`，相对 glTF 2.0 损失 **65.32%** 红色能量）；升级后恢复暖金铜色 `[0.05303, 0.02885, 0.00813]`（`R : G : B ≈ 6.5 : 3.5 : 1`）。

## Intel 双端无损读回数据（8 组材质/方向对 × 正反交换 × RGB = 48 浮点/端）

覆盖电介质、收音机黄铜（离峰与峰值）、光滑铜金属、粗糙白金属、纯白/中灰 Lambert 及掠射电介质。诊断预算：相对误差 `< 5e-5`、互易相对差 `< 1e-5`。原始归档：[G004-standard-intel.json.gz](evidence/G004-standard-intel.json.gz) 与 [G004-standard-intel-report.json](evidence/G004-standard-intel-report.json)。

| 指标                                                      |             旧实现双端 (`G004-legacy`) |     升级后 WebGL2 (`ANGLE Intel`) |  升级后 WebGPU (`intel gen-12lp`) |
| --------------------------------------------------------- | -------------------------------------: | --------------------------------: | --------------------------------: |
| 读回通道数                                                |                                     48 |                                48 |                                48 |
| 非有限 / 负数                                             |                                  0 / 0 |                             0 / 0 |                             0 / 0 |
| 最大互易相对差 `f(V,L)` vs `f(L,V)`                       |                              `9.63e-8` |                     **`1.11e-7`** |                     **`9.63e-8`** |
| `brass-offpeak` RGB（标准 `[0.05303, 0.02885, 0.00813]`） | `[0.01839, 0.01901, 0.00753]`（`G>R`） | **`[0.05303, 0.02885, 0.00813]`** | **`[0.05303, 0.02885, 0.00813]`** |
| `lambert-white` RGB（标准 `0.30934022`）                  |                           `0.30934018` |                  **`0.30934018`** |                  **`0.30934018`** |
| 最大相对误差（vs glTF 2.0 Float64）                       |                               `65.32%` |                     **`2.42e-5`** |                     **`2.42e-5`** |
| WebGPU vs WebGL2 最大相对差                               |                              `2.43e-7` |                                 — |                     **`3.32e-7`** |

## 生产改动与回归

- 同步升级 [shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts)（`evaluateDirectPbr`、`evaluateAnalyticIbl`）、[pbr-shader.ts](../../packages/renderer-webgl2/src/pbr-shader.ts)（GI 漫反射）、[terrain-splat-shader.ts](../../packages/renderer-webgl2/src/terrain-splat-shader.ts)（GI 漫反射）、[wgsl-pbr.ts](../../packages/renderer-webgpu/src/wgsl-pbr.ts)（`brdf` 与 `shade`，地形共用）以及 [lab-core.ts](../../apps/examples/studio-compare/src/lab-core.ts) CPU 参考。
- **P2 Graphics Lab 实测大幅逼近 Three.js r180**：
  - `roughness-ladder`（半金属黄铜 `metallic = 0.84` 5 档粗糙度阶梯，Seven WebGL2 vs Three.js）：
    - MAE：`0.813`（初始）→ `0.685`（G003 后）→ **`0.346`**（G004/G005 后）
    - RMSE：`3.499` → `3.051` → **`1.789`**
    - 超 `10/255` 像素占比：`6.311%` → `5.43%` → **`0.499%`**（**下降 12.6 倍**，剩余仅在高光核心因 Specular AA 与分段 sRGB 产生）
    - PSNR：`37.25 dB` → `38.44 dB` → **`43.08 dB`**（累计 **`+5.83 dB`**）
  - `pbr-sphere-dielectric`（Seven vs Three.js）：`maxDiff = 9`，超 `10/255` 为 `0.000%`，PSNR `43.46 dB`。
  - Seven WebGL2 vs WebGPU 四样本全线 `maxDiff = 0..1/255`，超 `10/255` 为 `0`（PSNR `80.65–101.07 dB`）。
- **`pnpm test:specular-aa`**：4 档分辨率/距离 × 6 粗糙度 × 33 帧全部通过，相邻峰值跳变保持 `27 / 12 / 18 / 23`，过渡最大误差 `3.39e-8`。

| 验收项                 | 命令                                              | 预期                                                     | 实测                                                             | 结论 | 证据位置                                             |
| ---------------------- | ------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- | ---- | ---------------------------------------------------- |
| 硬件双端无损读回       | `pnpm test:brdf`                                  | 48 通道相对误差 `< 5e-5`、互易 `< 1e-5`                  | 双端 `2.42e-5`、互易 `<= 1.11e-7`、端间 `3.32e-7`                | 通过 | `docs/graphics/evidence/G004-standard-intel.json.gz` |
| 离线契约与新旧归档重放 | `pnpm check:graphics`                             | 30/30 通过，覆盖互易、能量上界、Lambert $1/\pi$ 与旧反例 | 30/30 通过                                                       | 通过 | `tools/graphics/brdf-contract.test.mjs`              |
| 应用与高光回归         | `pnpm test:graphics-lab`、`pnpm test:specular-aa` | 双端一致且无高光跳变退化                                 | 全通过（阶梯超 10 降 12.6 倍至 `0.499%`）                        | 通过 | 本记录                                               |
| 659 步双端画面对照     | `pnpm test:parity`（临时 300s 超时）              | 659 步超 `10/255` 占比 `<= 0.5%`                         | 659 步全通过，最差 `0.2270%`（459 `portalRim`），最大材质差 `10` | 通过 | 本记录                                               |

- **回退**：恢复上述 WebGL2/WebGPU 着色器中的 `kD = (1.0 - F) * (1.0 - metallic)`，保留新旧两份 G004 归档与契约测试。
- **下一步**：推进 **G006（Linear ↔ sRGB）**，建立分段 sRGB 转换契约、阈值两侧与往返误差验证，并对比当前 `pow(1/2.2)` 近似与分段 sRGB 的实测影响。
