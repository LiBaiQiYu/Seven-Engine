# G003 · Smith 可见性契约与双端升级

### URE-0024 · P3 第二项：高度相关 Smith GGX 可见性、旧反例归档与双端升级

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`cff6d56` 加 P0–P3（URE-0015–0023）工作区
- 范围：建立 G003 机器可读契约（[G003-smith.contract.json](G003-smith.contract.json)）、独立 Float64 参考与双端无损读回；归档旧版可分离 Schlick-GGX（`k=(r+1)²/8` 加 `max(4·NdotV·NdotL, 0.001)`）掠射崩塌与金属压暗反例，再将 WebGL2、WebGPU 直接光 PBR/清漆及 P2 实验台 CPU 参考同步升级至 Heitz 2014 / glTF 2.0 高度相关 Smith GGX 可见性 `visibilitySmithGGX`
- 排除项：保留独立水面闪光模型；不改写历史 G001 归档；跨厂商及移动真机留待复测

## 数学定义与旧反例根因

在 Cook–Torrance 微表面直接光项 $f_s = D \cdot V \cdot F$ 中，**可见性项** $V$ 将几何遮蔽项 $G_2$ 与分母 $4(N \cdot V)(N \cdot L)$ 解析约分，消除掠射角下的 `0 / 0` 奇点：

$$
V_{\text{SmithGGXCorrelated}}(N \cdot V, N \cdot L, \alpha)
= \frac{G_2}{4 (N \cdot V)(N \cdot L)}
= \frac{0.5}{(N \cdot L)\sqrt{(N \cdot V)^2 + \alpha^2(1 - N \cdot V)(1 + N \cdot V)} + (N \cdot V)\sqrt{(N \cdot L)^2 + \alpha^2(1 - N \cdot L)(1 + N \cdot L)}}
$$

其中 $\alpha = r^2$（与 G001 GGX 法线分布完全一致），$(1 - x^2)$ 拆成非负因子 $(1 - x)(1 + x)$ 防止 $x \to 1$ 相消误差。必须满足：

1. **正入射极限**：对任意 $r \in [0.04, 1]$，$V(1, 1, r) = 0.25$（即 $G_2(1, 1, r) = 1$）。
2. **掠射极限**：$N \cdot V \to 0^+, N \cdot L > 0$ 时 $V \to \frac{0.5}{(N \cdot L)\alpha}$ 保持有限正值，不因分母钳制而崩塌。
3. **互易性与能量上界**：$V(N \cdot V, N \cdot L, r) = V(N \cdot L, N \cdot V, r)$，且 $G_2 = 4 (N \cdot V)(N \cdot L) V \le 1$。

**旧实现反例（归档 [G003-legacy-intel.json.gz](evidence/G003-legacy-intel.json.gz)）**：

- 旧代码使用可分离 Schlick-GGX（`k = (r+1)²/8`）再除以 `max(4·NdotV·NdotL, 0.001)`：
  - **掠射崩塌**：在 `r = 0.29, N·V = 0.001, N·L = 0.01` 处，分母 `4e-5` 被强行抬高 25 倍至 `0.001`，导致旧 `V = 0.2218` 相对标准 `540.104` 崩塌 **2,435 倍**；在 `r = 0.50` 同一角度崩塌 **1,478 倍**。
  - **光滑与黄铜金属压暗**：在 `r = 0.29`（收音机黄铜粗糙度）、`N·V = N·L = 0.5` 处，旧 `V = 0.6853` 相对标准 `0.9896` 损失 **30.8%** 镜面能量。

## Intel 双端无损读回数据（每端 4,032 点）

7 档粗糙度 `[0.04, 0.10, 0.20, 0.29, 0.50, 0.75, 1.00]` × `24 × 24` 完整 `(N·V, N·L)` 网格（覆盖 `[0.001, 1]`）。诊断预算：相对误差 `< 1e-5`。原始归档：[G003-standard-intel.json.gz](evidence/G003-standard-intel.json.gz) 与 [G003-standard-intel-report.json](evidence/G003-standard-intel-report.json)。

| 指标                                            | 旧实现双端 (`G003-legacy`) | 升级后 WebGL2 (`ANGLE Intel`) | 升级后 WebGPU (`intel gen-12lp`) |
| ----------------------------------------------- | -------------------------: | ----------------------------: | -------------------------------: |
| 样本数                                          |                      4,032 |                         4,032 |                            4,032 |
| 非有限 / 负数 / $G_2 > 1$                       |                  0 / 0 / 0 |                     0 / 0 / 0 |                        0 / 0 / 0 |
| 正入射 `V(1,1)` / 互易性                        |                0.25 / 通过 |               **0.25 / 通过** |                  **0.25 / 通过** |
| 黄铜中角 `r=0.29, 0.5/0.5`（标准 `0.9896`）     |           0.6853（-30.8%） |                  **0.989557** |                     **0.989557** |
| 黄铜掠射 `r=0.29, 0.001/0.01`（标准 `540.104`） |             0.2218（崩塌） |                  **540.1043** |                     **540.1043** |
| 最大相对误差（vs Float64 标准）                 |                `99.99996%` |               **`1.8397e-7`** |                  **`1.8397e-7`** |
| WebGPU vs WebGL2 最大相对差                     |                  `3.79e-7` |                             — |                  **`1.6703e-7`** |

## 生产改动与回归

- 同步升级 [shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts)、[stylized-pbr-chunk.ts](../../packages/renderer-webgl2/src/stylized-pbr-chunk.ts)、[wgsl-pbr.ts](../../packages/renderer-webgpu/src/wgsl-pbr.ts)（地形与清漆共用 `evaluateDirectPbr` / `brdf` 自动同步）以及 [lab-core.ts](../../apps/examples/studio-compare/src/lab-core.ts) 与 [specular-hdr-browser.mjs](../../tools/graphics/specular-hdr-browser.mjs)。
- **P2 Graphics Lab 实测改善**：
  - `pbr-sphere-metallic`（Seven vs Three.js）：超 `10/255` 像素占比从 `0.168%` 降至 **`0.017%`**（下降 10 倍），最大通道差 `73 → 55`；Seven 双端 `maxDiff = 1`。
  - `roughness-ladder`（Seven vs Three.js）：MAE `0.813 → 0.685`，RMSE `3.499 → 3.051`，PSNR `37.25 → 38.44 dB`（`+1.19 dB`）；剩余 `5.43%` 主要源于半金属 `kD` 错扣（留待 G004/G005 处理）。
- **`pnpm test:specular-aa`**：4 档分辨率/距离 × 6 粗糙度 × 33 帧全部通过，相邻峰值跳变保持 `27 / 12 / 18 / 23` 无退化。

| 验收项                 | 命令                                              | 预期                               | 实测                           | 结论 | 证据位置                                             |
| ---------------------- | ------------------------------------------------- | ---------------------------------- | ------------------------------ | ---- | ---------------------------------------------------- |
| 硬件双端无损读回       | `pnpm test:smith`                                 | 双端 4,032 点相对误差 `< 1e-5`     | 双端 `1.84e-7`，端间 `1.67e-7` | 通过 | `docs/graphics/evidence/G003-standard-intel.json.gz` |
| 离线契约与新旧归档重放 | `pnpm check:graphics`                             | 25/25 通过，旧反例与新标准分别校验 | 25/25 通过                     | 通过 | `tools/graphics/smith-contract.test.mjs`             |
| 应用与高光回归         | `pnpm test:graphics-lab`、`pnpm test:specular-aa` | 双端一致且无高光跳变退化           | 全通过（Lab 逼近 Three.js）    | 通过 | 本记录                                               |
| 659 步双端画面对照     | `pnpm test:parity`（临时 300s 超时）              | 659 步超 `10/255` 占比 `<= 0.5%`   | 659 步全通过，最差 `0.2270%`   | 通过 | 本记录                                               |

- **回退**：恢复 `shader-chunks.ts`、`stylized-pbr-chunk.ts` 与 `wgsl-pbr.ts` 中的旧 `geometrySmith` / `geometry` 及 `max(4*nv*nl, 0.001)`，保留新旧两份 G003 归档与契约测试。
- **下一步**：推进 **G004（Cook–Torrance BRDF）与 G005（Lambert 漫反射）**，修复半金属 `kD = (1 - F) * (1 - metallic)` 被有色金属 `F0` 错扣的偏色问题，并验证互易性与方向半球反射率。
