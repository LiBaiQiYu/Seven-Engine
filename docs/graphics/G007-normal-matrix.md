# G007 · 法线矩阵数学契约与双端验证

### URE-0027 · P3 第六项：精确逆转置法线矩阵、实例化剪切/退化修复与缓冲布局核对

- 日期：2026-12-16 · 执行者：Antigravity · 分支：`codex/webgpu-iteration` · 起点：`fb3cffc` 加本地 `ADR-0082`~`0089` 与 `G006 / URE-0026` 工作区
- 范围：建立 G007 机器可读契约（[G007-normal-matrix.contract.json](G007-normal-matrix.contract.json)）、独立 Float64 参考（10 类矩阵 × 3 组正交标架 = 90 浮点/端）、生产着色器提取探针与 NVIDIA RTX 4080 双端无损读回；归档旧版实例化着色器 `m * (n / scaleSq)` 在剪切变换下偏转 `61.93°`–`88.22°` 及退化矩阵输出 `NaN` 的实测反例；将 WebGL2（`instanced-mesh-shader.ts`）与 WebGPU（`wgsl-pbr.ts`）实例化顶点着色器统一升级至精确伴随转置 `normalMatrixFromMat3`，并核对 CPU 9-float 紧凑布局与 WGSL std140 12-float `mat3x3f` 布局一致性
- 排除项：不修改静态/蒙皮网格 CPU `Matrix3.normalFromMatrix4` 既有正确路径；不改写历史 G001–G006 归档；Intel/AMD 及移动真机留待跨端复测

## 数学定义与旧实现反例

若局部曲面切向量 $t$ 经模型左上 $3\times 3$ 矩阵 $M$ 变换为 $t' = M t$，为保持法线与曲面正交（$(t')^\top n' = 0$），世界空间单位法线必须满足：

$$
n' = \operatorname{normalize}\!\left((M^{-1})^\top n\right), \quad
(M^{-1})^\top = \frac{1}{\det M} \begin{bmatrix} c_1 \times c_2 & c_2 \times c_0 & c_0 \times c_1 \end{bmatrix}
$$

其中 $c_0, c_1, c_2$ 为 $M$ 的三列；当 $|\det M| \le 10^{-12}$（奇异退化矩阵）时安全回退为单位阵 $I_3$，避免除零与 `NaN`。

**必须满足的数学不变量**：

1. **正交性**：对所有可逆变换及正交局部切向/副切向 $(t, b)$，满足 $|\operatorname{normalize}(M t) \cdot n'| < 10^{-5}$ 与 $|\operatorname{normalize}(M b) \cdot n'| < 10^{-5}$。
2. **单位长度与有限性**：$|\|n'\| - 1| < 10^{-5}$ 且奇异退化矩阵零 `NaN`/`Inf`。
3. **跨缓冲布局一致**：CPU `Matrix3.normalFromMatrix4` 9-float 紧凑布局（WebGL2 `uniformMatrix3fv`）、WGSL std140 12-float `mat3x3f` 填充布局（`mesh-uniforms.ts`）与实例化 GPU `normalMatrixFromMat3` 在全用例上逐分量一致。

**旧版实例化着色器反例（归档 [G007-legacy-nvidia.json.gz](evidence/G007-legacy-nvidia.json.gz)）**：

- 旧代码写作 `m3 * (n / max(scaleSq, 1e-6))`，隐含假设 $M$ 三列两两正交。
- 在层级场景常见的“父非均匀缩放 × 子旋转” `parent-scale-child-rot`（$S(4, 1, 1) \cdot R_z(45^\circ)$，$n = (0, 1, 0)$）下：
  - 标准精确法线为 `[-0.24254, 0.97014, 0]`；
  - 旧双端实测输出 `[-0.97014, 0.24254, 0]`，**角度误差 `61.93°`**，与变换切向点积高达 **`0.8824`**（严重破坏正交性）；
  - 在 `extreme-aspect` / `explicit-shear` 上最差角度误差高达 **`88.22°`**（正交误差 **`0.9995`**）；
  - 在 `singular-collapsed`（$S(1, 0, 1)$）上 `m3 * (0, 1e6, 0) = (0, 0, 0)`，经 `normalize` 直接在双端产生 **GPU `NaN`**（`nonFinite = 1`）。

## NVIDIA RTX 4080 双端无损读回数据（10 矩阵 × 3 标架 × 3 分量 = 90 浮点/端）

覆盖单位阵、三维旋转、均匀缩放、非均匀缩放、旋转+非均匀缩放、父缩放×子旋转剪切、显式剪切、负行列式镜像非均匀缩放、100:1 极端压扁与奇异退化矩阵。诊断预算：分量 `< 1e-5`、正交 `< 1e-5`、角度 `< 0.001°`、单位长度 `< 1e-5`。原始归档：[G007-standard-nvidia.json.gz](evidence/G007-standard-nvidia.json.gz) 与 [G007-standard-nvidia-report.json](evidence/G007-standard-nvidia-report.json)。

| 指标                                         | 旧实现双端 (`G007-legacy`) | 升级后 WebGL2 (`ANGLE RTX 4080`) | 升级后 WebGPU (`nvidia lovelace`) |
| -------------------------------------------- | -------------------------: | -------------------------------: | --------------------------------: |
| 读回浮点数量                                 |                         90 |                               90 |                                90 |
| 非有限（`NaN`/`Inf`）                        |                    **`1`** |                          **`0`** |                           **`0`** |
| 最大分量误差（vs Float64）                   |                   `0.9960` |                    **`1.08e-7`** |                     **`1.08e-7`** |
| 最大正交误差 `\|dot(normalize(M·t), n')\|`   |                   `0.9995` |                    **`5.47e-8`** |                     **`4.90e-8`** |
| 最大角度误差（deg）                          |                   `88.22°` |                 **`0.0000034°`** |                  **`0.0000033°`** |
| `parent-scale-child-rot` 角度误差 / 正交误差 |        `61.93°` / `0.8824` |        **`0.000°` / `2.78e-17`** |         **`0.000°` / `2.78e-17`** |
| WebGPU vs WebGL2 最大绝对差                  |                      `NaN` |                                — |            **`1.19e-7`（1 ULP）** |

## 生产改动与回归

- **WebGL2**：在 [instanced-mesh-shader.ts](../../packages/renderer-webgl2/src/instanced-mesh-shader.ts) 新增具名 `normalMatrixFromMat3(mat3 m)` 并在 `INSTANCED_MESH_VERTEX_SHADER` 中替换旧 `scaleSq` 近似；在 [packages/renderer-webgl2/src/index.ts](../../packages/renderer-webgl2/src/index.ts) 导出 `INSTANCED_MESH_VERTEX_SHADER` 供图形门禁提取校验。
- **WebGPU**：在 [wgsl-pbr.ts](../../packages/renderer-webgpu/src/wgsl-pbr.ts) 新增具名 `normalMatrixFromMat3(m: mat3x3f) -> mat3x3f` 并在 `vs_instanced` 中替换旧 `scaleSq` 近似。
- **回归**：`pnpm check:graphics`（38/38）、`pnpm test:parity`（659 步全通过，最差 `0.1367%` @ `decalOrtho`，最大材质 RGB 差 `2`）、`pnpm check:plan`、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（116 文件 / 341 测试）全部通过。

| 验收项                 | 命令                      | 预期                                                | 实测                                                           | 结论 | 证据位置                                              |
| ---------------------- | ------------------------- | --------------------------------------------------- | -------------------------------------------------------------- | ---- | ----------------------------------------------------- |
| 硬件双端无损读回       | `pnpm test:normal-matrix` | 90 浮点正交 `< 1e-5`、角度 `< 0.001°`、零 `NaN`     | 正交 `<= 5.47e-8`、角度 `<= 3.4e-6°`、端间 `1.19e-7`（1 ULP）  | 通过 | `docs/graphics/evidence/G007-standard-nvidia.json.gz` |
| 离线契约与新旧归档重放 | `pnpm check:graphics`     | 38/38 通过，覆盖布局一致性、剪切/原始反例与硬件归档 | 38/38 通过                                                     | 通过 | `tools/graphics/normal-matrix-contract.test.mjs`      |
| 659 步双端画面对照     | `pnpm test:parity`        | 659 步超 `10/255` 占比 `<= 0.5%`                    | 659 步全通过，最差 `0.1367%`（629 `decalOrtho`），最大材质差 2 | 通过 | 本记录                                                |

- **回退**：恢复 `instanced-mesh-shader.ts` 与 `wgsl-pbr.ts` 中的旧 `scaleSq` 表达式，保留新旧两份 G007 归档与契约测试。
- **下一步**：推进 **G008（相机投影）**，核对裁剪空间约定（`minus-one-to-one` vs `zero-to-one`）、近远平面、视口与线性深度重建。
