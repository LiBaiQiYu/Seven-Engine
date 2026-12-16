# G002 · Schlick 菲涅耳数学契约与双端验证

### URE-0023 · P3 首项：Schlick 菲涅耳契约、WGSL 多项式统一与双端无损读回

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`cff6d56` 加 P0–P2（URE-0015–0022）工作区
- 范围：建立 G002 机器可读契约（[G002-fresnel.contract.json](G002-fresnel.contract.json)）、独立 Float64 参考、生产着色器提取探针与 Intel 双端无损读回；将 WebGPU `wgsl-pbr.ts` / `wgsl-stylized.ts` 中的内联 `pow(..., 5.0)` 统一为具名 `fresnelSchlick` / `fresnelSchlickRoughness` 精确五次多项式 `t2 * t2 * t`
- 排除项：不修改水面/瀑布/全息艺术化菲涅耳指数，不修改默认渲染视觉行为，跨厂商及移动真机留待复测

## 数学定义与边界

对直接光微表面反射，输入为法向反射率 `F0 ∈ [0, 1]`（标量通道逐通道独立）与半角点积 `x = H·V`（调用侧保证非退化单位向量，函数内做 `t = clamp(1 - x, 0, 1)` 保护浮点微超界）：

$$
F(F_0, x) = F_0 + (1 - F_0)(1 - \operatorname{clamp}(x, 0, 1))^5
$$

必须满足的不变量：

1. **有限性与范围**：输出有限且落在 `[F0, 1]`（允许 Float32 端点 `2e-7` 舍入容差）。
2. **正入射极限**：`x = 1` 及 `x = 1 + 1e-5` 时 `F(F0, x) = F0`。
3. **掠射极限**：`x = 0` 及 `x = -1e-5` 时 `F(F0, x) = 1`。
4. **单调性**：固定 `F0`，`x` 从 `0` 增至 `1` 时 `F` 单调不增。
5. **反例**：四次幂反例 `F0 = 0.04, x = 0.25` 给出 `0.34375`（标准为 `0.2678125`，误差 `0.0759`），以及破坏掠射极限或单调性的候选均被契约测试拒绝。

## 生产代码统一

- **WebGL2**（[shader-chunks.ts](../../packages/renderer-webgl2/src/shader-chunks.ts)）：已有具名 `fresnelSchlick(cosTheta, F0)` 与 `fresnelSchlickRoughness(cosTheta, F0, roughness)`，采用精确多项式 `t2 * t2 * t`。
- **WebGPU**（[wgsl-pbr.ts](../../packages/renderer-webgpu/src/wgsl-pbr.ts)、[wgsl-stylized.ts](../../packages/renderer-webgpu/src/wgsl-stylized.ts)）：原 `brdf`、`shade` 与 `styleLight` 均以内联 `pow(saturate(1.0 - ...), 5.0)` 实现，既难以提取校验，也在不同 GPU 驱动上存在 `pow(0, 5)` 与超越函数精度差异风险。现统一为具名 `fresnelSchlick` 与 `fresnelSchlickRoughness`，使用精确 `t2 * t2 * t` 并供 [fresnel-source.ts](../../tools/graphics/fresnel-source.ts) 唯一提取校验。

## Intel 双端无损读回数据

10 档典型材质 `F0 = [0, 0.02, 0.04, 0.075, 0.08, 0.21, 0.52, 0.85, 0.95, 1]` × 4,105 点（4,096 加密 S 曲线内点 + 9 边界/超界点）= **每端 41,050 点**。诊断预算：最大绝对误差 `< 1e-6`，最大相对误差 `< 1e-5`，禁止软件回退。原始归档：[G002-intel.json.gz](evidence/G002-intel.json.gz) 与 [G002-intel-report.json](evidence/G002-intel-report.json)。

| 指标                             | WebGL2 (`ANGLE Intel 0x0000A7AA`) | WebGPU (`intel gen-12lp`) |
| -------------------------------- | --------------------------------: | ------------------------: |
| 读回格式                         |        `RGBA8UI` (`float32-bits`) |    `r32float` (`float32`) |
| 样本数                           |                            41,050 |                    41,050 |
| 非有限 / 越界 / 非单调           |                         0 / 0 / 0 |                 0 / 0 / 0 |
| 端点极限（正入射 / 掠射 / 钳制） |                              通过 |                      通过 |
| 最大绝对误差（vs Float64）       |                       `2.7764e-7` |               `2.6268e-7` |
| 最大相对误差（vs Float64）       |                       `4.6124e-7` |               `4.6124e-7` |
| WebGPU vs WebGL2 最大绝对差      |                                 — |      `5.9605e-8`（1 ULP） |
| WebGPU vs WebGL2 最大相对差      |                                 — |               `1.1902e-7` |

注：修改前曾单独实测 WebGPU 原内联 `pow(..., 5.0)`，在 Intel Gen-12LP DXC 下同样测得 `worstAbs = 2.6268e-7`，表明该驱动已对常量幂 `5.0` 做多项式展开；统一为显式 `t2 * t2 * t` 后消除对跨驱动编译器优化的隐式依赖，并使 `fresnelSchlick` 可由门禁直接提取验证。

## 验证与回退

| 验收项                    | 命令                                                                             | 预期                                   | 实测                             | 结论 | 证据位置                                    |
| ------------------------- | -------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------- | ---- | ------------------------------------------- |
| 硬件双端无损读回          | `pnpm test:fresnel`                                                              | 双端 41,050 点通过，零回退             | 双端全通过，端间最大差 `5.96e-8` | 通过 | `docs/graphics/evidence/G002-intel.json.gz` |
| 离线契约与反例重放        | `pnpm check:graphics`                                                            | 全部图形契约通过，拒绝四次幂/越界/回退 | 21/21 通过                       | 通过 | `tools/graphics/fresnel-contract.test.mjs`  |
| 应用回归（P2 四路实验台） | `pnpm test:graphics-lab`                                                         | 4 样本双端 `maxDiff <= 1`、零验证错误  | 4 样本通过（`0..1/255`）         | 通过 | `tools/graphics/test-graphics-lab.mjs`      |
| 工程与计划门禁            | `pnpm check:plan`、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、`pnpm test` | 零回归                                 | 全通过                           | 通过 | 本记录                                      |

- **回退**：恢复 `wgsl-pbr.ts` 与 `wgsl-stylized.ts` 的内联 `pow(..., 5.0)` 并保留 G002 契约与离线反例即可完整回退。
- **下一步**：按 P3 顺序进入 **G003（Smith 可见性）**，核对 Seven 可分离 Schlick-GGX 与高度相关 Smith 可见性定义及掠射极限。
