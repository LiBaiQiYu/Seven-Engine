# G009 · 色调映射（Reinhard 与 ACES）数学契约与双端验证

### URE-0029 · P3 第八项：固定曝光、单调性、饱和区防溢出与双端具名统一

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`fb3cffc` 加本地 `ADR-0082`~`0089` 与 `G006`–`G008` 工作区
- 范围：建立 G009 机器可读契约（[G009-tonemap.contract.json](G009-tonemap.contract.json)）、独立 Float64 参考（Reinhard & ACES × 3 档固定曝光 `[0.5, 1.0, 2.0]` × 526 个对数 HDR 与极端边界点 = 3,156 浮点/端）、生产着色器提取探针与 NVIDIA RTX 4080 双端无损读回；将 WebGL2（`shader-chunks.ts`、`postprocess-shaders.ts`）与 WebGPU（`wgsl-common.ts` `WGSL_TONEMAP`、`wgsl-post.ts`）统一为具名 `toneMapReinhard` 与带 `65504.0` 上限保护的 `toneMapAces`，消除极端 HDR 下的 Float32 二次项 `Inf/Inf = NaN` 风险
- 排除项：不新增 AgX/PBR Neutral 算子（属新视觉风格选项，另行评估）；不改写历史 G001–G008 归档；Intel/AMD 及移动真机留待跨端复测

## 数学定义与边界不变量

在线性曝光 $x = \max(L \cdot e, 0)$ 之后：

- **Reinhard（`mode = 1`）**：$T_{\text{Reinhard}}(x) = \dfrac{x}{x + 1}$，满足 $T(0) = 0$、$T(1) = 0.5$、严格单调递增且 $T(x) \in [0, 1)$。
- **ACES Narkowicz 2015（`mode = 2`）**：对 $v = \min(\max(x, 0), 65504)$，

$$
T_{\text{ACES}}(x) = \operatorname{clamp}\!\left(\frac{v(2.51\,v + 0.03)}{v(2.43\,v + 0.59) + 0.14},\, 0,\, 1\right)
$$

**必须满足的不变量与被拦截的反例**：

1. **有限性与范围**：全 HDR 域 $[0, 10^{20}]$（含负值钳制 `-1e-4`、RGBA16F 上限 `65504` 与极端 Float32 `1e20`）零 `NaN`/`Inf`、零越界（严格落在 `[0, 1]`）。
2. **单调性**：固定曝光下随输入辐射单调不减，在饱和区（$x \ge 7.058$）平滑钳至 `1.0` 不回折。
3. **反例 1（粗暴截断 `clamp(x, 0, 1)`）**：在 $x = 1$ 处相对 Reinhard 误差 `0.5`，完全丢失高光细节，被契约测试拒绝。
4. **反例 2（未钳制/无保护 ACES）**：在饱和区 $x = 1000$ 超界至 `1.0325`（渐近 `2.51/2.43 = 1.0329`），且在 $x = 10^{20}$ 处 Float32 二次项溢出为 `Inf / Inf = NaN`，被契约测试明确拦截。

## NVIDIA RTX 4080 双端无损读回数据（2 算子 × 3 曝光 × 526 点 = 3,156 浮点/端）

原始归档：[G009-nvidia.json.gz](evidence/G009-nvidia.json.gz) 与 [G009-nvidia-report.json](evidence/G009-nvidia-report.json)。

| 指标                                   | WebGL2 (`ANGLE RTX 4080`) | WebGPU (`nvidia lovelace`) |
| -------------------------------------- | ------------------------: | -------------------------: |
| 读回样本数                             |                     3,156 |                      3,156 |
| 非有限 / 越界 / 非单调                 |                 0 / 0 / 0 |                  0 / 0 / 0 |
| 端点与极端 HDR `1e20`（`endpointsOk`） |                      通过 |                       通过 |
| Reinhard 最大绝对误差（vs Float64）    |             **`1.00e-7`** |              **`1.00e-7`** |
| ACES 最大绝对误差（vs Float64）        |             **`1.59e-7`** |              **`1.85e-7`** |
| WebGPU vs WebGL2 最大绝对差            |                         — |              **`1.79e-7`** |

## 生产改动与回归

- **WebGL2**：在 [shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts) 新增具名 `toneMapReinhard` 并为 `toneMapAces` 加入 `min(max(x, 0.0), 65504.0)` 防溢出保护，同步接入 [postprocess-shaders.ts](../../packages/renderer-webgl2/src/postprocess-shaders.ts)。
- **WebGPU**：在 [wgsl-common.ts](../../packages/renderer-webgpu/src/wgsl-common.ts) 抽取共享 `WGSL_TONEMAP`（`toneMapReinhard`、`toneMapAces`），主渲染 `WGSL_ENCODING` 与后处理 [wgsl-post.ts](../../packages/renderer-webgpu/src/wgsl-post.ts) 共同复用，消除内联重复实现。
- **回归**：`pnpm check:graphics`（45/45）、`pnpm test:parity`（659 步全通过，最差 `0.1367%` @ `629 decalOrtho`，最大材质差 `2`）、`pnpm check:plan`、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（116 文件 / 341 测试）全部通过。

| 验收项             | 命令                  | 预期                                                       | 实测                                                           | 结论 | 证据位置                                     |
| ------------------ | --------------------- | ---------------------------------------------------------- | -------------------------------------------------------------- | ---- | -------------------------------------------- |
| 硬件双端无损读回   | `pnpm test:tonemap`   | 3,156 点误差 `< 1e-6`、零 `NaN`/越界/非单调、端间 `< 1e-6` | Reinhard `1.00e-7`、ACES `<= 1.85e-7`、端间 `1.79e-7`          | 通过 | `docs/graphics/evidence/G009-nvidia.json.gz` |
| 离线契约与反例重放 | `pnpm check:graphics` | 45/45 通过，拦截粗暴截断、ACES 超界与 `1e20` `NaN` 溢出    | 45/45 通过                                                     | 通过 | `tools/graphics/tonemap-contract.test.mjs`   |
| 659 步双端画面对照 | `pnpm test:parity`    | 659 步超 `10/255` 占比 `<= 0.5%`                           | 659 步全通过，最差 `0.1367%`（629 `decalOrtho`），最大材质差 2 | 通过 | 本记录                                       |

- **回退**：移除 `toneMapAces` 的 `65504.0` 上限保护并恢复原内联表达式，保留 G009 归档与契约测试。
- **下一步**：推进 P3 最后一项 **G010（白炉测试）**，定量测量并区分单次散射能量损失与多次散射补偿，完成 P3 阶段闭环。
