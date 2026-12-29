# P4 · 着色器编译工具选择（Hand-written vs WGSL + Naga vs Slang）

### URE-0031 · 着色器编译工具实测对照与选型

- **日期 / 任务**：2026-12-16 · `URE-0031` · 基线 `dbb6e87`（P0–P3 全量闭环）
- **硬件与环境**：NVIDIA GeForce RTX 4080（WebGL2 `ANGLE D3D11 vs_5_0 ps_5_0` / WebGPU `nvidia lovelace`），`naga-cli 31.0.1`（`5.33 MB`），`slangc 2026.24.1`（`slang/bin 116.97 MB`）
- **归档证据**：[P4-compilers-nvidia.json](evidence/P4-compilers-nvidia.json) · [测试脚本](../../tools/graphics/test-p4-compilers.mjs) · [离线契约测试](../../tools/graphics/p4-compilers.test.mjs)
- **源码工作负载**：[p4-math-core.wgsl](../../tools/graphics/p4-shaders/p4-math-core.wgsl) / [.slang](../../tools/graphics/p4-shaders/p4-math-core.slang)、[p4-pbr-material.wgsl](../../tools/graphics/p4-shaders/p4-pbr-material.wgsl) / [.slang](../../tools/graphics/p4-shaders/p4-pbr-material.slang)、[p4-unsupported-compute.wgsl](../../tools/graphics/p4-shaders/p4-unsupported-compute.wgsl) / [.slang](../../tools/graphics/p4-shaders/p4-unsupported-compute.slang)

## 1. 评测范围与候选路线

按 [ADR-0081](../adr/0081-graphics-contracts.md) 与 [研发路线](README.md) 要求，在同一组 G001–G010 数学契约、带 UBO 与 2D 贴图的真实 PBR 材质，以及依赖工作组同步的负样本上，实测对比四条路线：

1. **手写双端 GLSL ES 3.00 + WGSL**（Seven Graphics 现行生产基线）。
2. **WGSL + Naga（`naga-cli 31.0.1`）**：单源 WGSL 原生运行于 WebGPU，离线 AOT 经 `naga --profile es300 --compact --keep-coordinate-space` 转译至 WebGL2 GLSL ES 3.00。
3. **Slang 直出（`slangc 2026.24.1`）**：单源 `.slang` 编译为 WGSL（`-target wgsl -matrix-layout-column-major`）与 GLSL（`-target glsl`）。
4. **Slang → WGSL → Naga 两段式**：作为 Slang 直出不支持 WebGL2 ES 3.00 时的唯一可行路径参与同场对比。

## 2. 实测对比总表（NVIDIA RTX 4080）

### 2.1 数学精度、材质一致性与硬件开销

| 维度                                                                       | 手写 GLSL + WGSL              | WGSL + Naga（AOT）            | Slang 直出                       | Slang → WGSL → Naga               |
| -------------------------------------------------------------------------- | ----------------------------- | ----------------------------- | -------------------------------- | --------------------------------- |
| **G001–G009 256 点非有限数**                                               | `0`（双端）                   | `0`（双端）                   | WebGPU `0` / **WebGL2 编译失败** | `0`（双端）                       |
| **G001/002/003/006/007/008/009 最大相对误差**                              | `≤ 6.75e-7`                   | `≤ 6.75e-7`                   | WebGPU `≤ 6.75e-7`               | `≤ 6.75e-7`                       |
| **G004–G005 PBR 相对误差（Float32 半程向量）**                             | `1.35e-4`                     | `1.35e-4`                     | WebGPU `1.35e-4`                 | `1.35e-4`                         |
| **跨后端端间最大绝对差（GL2 vs GPU）**                                     | `1.53e-5`                     | `1.53e-5`                     | N/A                              | `1.53e-5`（GPU 端与手写差 `0.0`） |
| **PBR 材质（非均匀缩放 UBO + 2D 贴图 + Specular AA + ACES + sRGB）像素差** | 基线                          | **GL2 `0/255`（RMSE `0`）**   | GPU **`0/255`** / GL2 失败       | **GL2 `0/255` / GPU `0/255`**     |
| **浏览器编译/链接耗时（PBR 材质）**                                        | GL2 `13.8 ms` / GPU `18.3 ms` | GL2 `14.8 ms` / GPU `18.3 ms` | GPU `19.5 ms` / GL2 失败         | GL2 `16.1 ms` / GPU `19.5 ms`     |
| **RTX 4080 GPU 64-draw 中位数耗时（512²）**                                | GL2 `2.05 µs` / GPU `65.5 µs` | GL2 `1.92 µs` / GPU `65.5 µs` | GPU `65.5 µs`                    | GL2 `2.05 µs` / GPU `65.5 µs`     |

> 注：WebGPU 64-draw 实测均落在 RTX 4080 `timestamp-query` 单个 `65.536 µs` 量化台阶内；WebGL2 `EXT_disjoint_timer_query_webgl2` 三路中位数均为 `1.92–2.05 µs`。三路生成代码经驱动后端优化后 **GPU 执行耗时无显著差异**。

### 2.2 构建体积、转译耗时与工具链体量

| 维度                                       |        手写 GLSL + WGSL |           WGSL + Naga（`--compact`） |                      Slang → WGSL → Naga |
| ------------------------------------------ | ----------------------: | -----------------------------------: | ---------------------------------------: |
| **离线转译耗时（PBR VS+FS 中位数，5 轮）** |                  `0 ms` | **`15.2 ms`**（VS `7.9` + FS `7.3`） |        `316.3 ms`（**20.9× 慢于 Naga**） |
| **输出 PBR GLSL 体积（原始 / gzip-9）**    |     `3,450 B / 1,242 B` |   `5,584 B / 1,718 B`（`+38%` gzip） |     `11,895 B / 2,706 B`（`+118%` gzip） |
| **输出 PBR WGSL 体积（原始 / gzip-9）**    |     `3,796 B / 1,407 B` |    `3,796 B / 1,407 B`（原生零膨胀） |       `8,013 B / 1,909 B`（`+36%` gzip） |
| **双端合计体积（原始 / gzip-9）**          | **`7,247 B / 2,021 B`** |   `9,381 B / 2,699 B`（`+34%` gzip） | `19,909 B / 4,317 B`（**`+114%` gzip**） |
| **外部工具链体积（Windows x64）**          |                  `0 MB` |   **`5.33 MB`**（单文件 `naga.exe`） |               `116.97 MB`（`slang/bin`） |

> Naga `--compact` 开关实测效果：关闭 `--compact` 时 PBR 顶点着色器会携带未使用的片元函数（`2,919 B`）；开启 `--compact` 后降至 `1,416 B`（减少 **51.5%**）。

## 3. 资源绑定差异与保留的失败反例

### 3.1 保留的失败样本（已固化进离线契约测试）

1. **Slang 直出不支持 WebGL2 GLSL ES 3.00**（`negative.slangGlslEs300`）：
   - 执行 `slangc -target glsl -profile glsl_300_es` 直接报错退出（`exitCode = 1`）：
     `error[E00014]: unknown profile 'glsl_300_es'`。
   - 去掉 `-profile` 后默认生成 Vulkan 风格 `#version 450`，包含 `layout(row_major) uniform;`、`layout(binding = 0)` 以及分离的 `uniform texture2D` + `uniform sampler`。送入真实 WebGL2 ANGLE 编译时失败（`negativeSlangRawGlsl.ok = false`）：
     `ERROR: 0:1: '\n' : invalid version directive` / `ERROR: 0:2: 'layout' : syntax error`。
2. **Compute + `workgroupBarrier()` 目标 WebGL2 ES 3.00 必须拒绝**（`negative.nagaComputeEs300`）：
   - `naga --profile es300` 对含 `workgroupBarrier()` 与 `storage` 缓冲的 `p4-unsupported-compute.wgsl` 明确报错退出（`exitCode = 1`）：
     `GLSL 300 es doesn't support the required feature(s): BUFFER_STORAGE | COMPUTE_SHADER | DYNAMIC_ARRAY_SIZE`。
   - 满足 [ADR-0081](../adr/0081-graphics-contracts.md) 不得静默删去工作组同步的约束。

### 3.2 Naga 转译 WebGL2 的三处绑定/坐标工程约束

1. **UBO 块名按阶段拆分**：同一个 `@group(0) @binding(0)` UBO 在 Naga 输出的顶点与片元着色器中分别命名为 `MaterialUniforms_block_0Vertex` 与 `MaterialUniforms_block_0Fragment`，WebGL2 宿主需按反射或构建期清单将所有活动块绑定到同一 UBO 槽位。
2. **采样器合并重命名**：WGSL 分离的 `baseTex` + `baseSampler` 会自动合并为 `uniform highp sampler2D _group_0_binding_1_fs;`，无需手写合并，但宿主不可硬编码 `baseTex` 名称。
3. **默认坐标系翻转陷阱**：不加 `--keep-coordinate-space` 时 Naga 会在顶点末尾注入 `gl_Position.yz = vec2(-gl_Position.y, gl_Position.z * 2.0 - gl_Position.w);`；若引擎按后端分别构造 GL/WebGPU 投影矩阵，必须显式启用 `--keep-coordinate-space`。

## 4. 工程决策与落地边界

1. **维持手写双端 GLSL ES 3.00 + WGSL 为当前生产默认基线（P5–P6）**：体量最小（gzip `2.0 KB`）、零外部编译器依赖、命名与 WebGL2 状态机最契合，且已通过 G001–G010 全套契约与 659 步 parity 验收。
2. **选定 `WGSL + Naga（离线 AOT）` 作为唯一单源候选方案**：
   - 在 WebGPU + WebGL2 双端浏览器场景下全面优于 Slang（转译快 `20×`、工具链小 `22×`、产物小 `2.1×`、原生 WGSL 零膨胀、ES 3.00 能力拒绝清晰、与手写 `0/255` 一致）。
   - 不引入运行时 WASM 编译器；后续仅在新增独立纯数学/材质模块且验证反射绑定清单收益大于体积增幅（`+34%` gzip）时按模块灰度启用。
3. **暂不采用 Slang**：在 `slangc` 原生支持 `glsl_300_es` 与更紧凑的 WGSL 矩阵存储前，不适合作为浏览器 WebGL2 + WebGPU 主编译器；若未来拓展原生 Vulkan/Metal/DX12 后端再行复评。

## 5. 复验与回退

```sh
pnpm test:p4-compilers --replay docs/graphics/evidence/P4-compilers-nvidia.json
pnpm check:graphics
# 真实硬件 + 本机安装 naga/slangc 时可重采：
pnpm test:p4-compilers
```

- **回退**：本项未改动任何生产渲染代码，移除 `tools/graphics/p4-*`、`apps/playground/tests/p4-compilers.html` 与本文档即可完全回退。
- **限制**：本次实测仅覆盖 NVIDIA RTX 4080（Windows ANGLE D3D11 / Dawn D3D12），Intel / Apple / 移动真机待后续设备矩阵补齐。
- **下一步**：进入 **P5（独立图形入口）**，提炼脱离完整 `Engine` 生命周期的创建、绘制、恢复与释放接口。

## 6. 2026-12-30 复审结论（URE-0043 / [ADR-0143](../adr/0143-core-full-boundary-and-p4-shader-parity.md)）

- **ADR 状态收敛**：[ADR-0081](../adr/0081-graphics-contracts.md)（历史 `Proposed`）已正式标记为 `Superseded by ADR-0143`，全仓 143 篇编号 ADR 实现 `Proposed = 0`。
- **Core / Full 产品边界定性**：Core（`@seven-engine/graphics` 根入口 / `CoreRenderer` / `CoreMaterial`）冻结为轻量独立 3D SDK，Full（`@seven-engine/graphics/advanced` / `ForwardRenderer` / `Material`）承载完整引擎渲染；新增单向无损升级桥 `coreMaterialToMaterialOptions`（`@ure/renderer-core/session`）与 `promoteCoreMaterial`（`@ure/renderer-core/material`、`@ure/graphics/advanced`），零增加 Core 包体。
- **`naga-cli 31.0.1` 扩展核试点实测**（`array<vec4f, 8>` + 顶点摇摆 + 片元 alpha discard）：
  - 离线转译耗时：`17.16 ms`（VS `9.54 ms` + FS `7.62 ms`）。
  - 体积对比：WGSL `926 B raw / 474 B gz` → GLSL ES 3.00 `2,408 B raw / 766 B gz`（gzip **`+61.6%`**）。
  - 绑定约束：仍输出阶段拆分 UBO 块名（`ExtUniforms_block_0Vertex` / `ExtUniforms_block_0Fragment`），不直接兼容宿主扁平 `uniform vec4 u_ext[8]` 契约。
  - **结论**：维持手写 GLSL ES 3.00 + WGSL 为生产默认基线，拒绝运行时 WASM Naga；离线 WGSL + Naga AOT 仅保留给未来独立内置数学/材质核灰度评估。
- **`MaterialShaderExtension` 双端漂移自动化门禁**：
  - 在 `@ure/renderer-core/material` 新增 `auditShaderExtension()` / `assertShaderExtensionParity()`，静态校验空扩展、阶段对称、`u_ext[0..7]` 越界与双端槽位集合对称以及跨阶段钩子变量误用。
  - 修复 WebGL2 `UNLIT_FRAGMENT_SHADER` `extLocalY` 漂移（补齐 `in float v_localY;` 并对齐 WGSL `input.localY`）。
  - 集成测试 [shader-extension-parity.contract.test.ts](../../tests/integration/shader-extension-parity.contract.test.ts) 验证双端全部钩子变量声明一致，且 `seven-world` 与 `feather-bird` 全部 9 个生产 `MaterialShaderExtension` 实例零错误通过审计。
- **已知内置漂移挂账**：`packages/renderer-webgpu/src/wgsl-pbr-ext.ts`（sheen / iridescence / `RectAreaLight`）目前尚未接入 WebGPU 主管线（WebGL2 `pbr-ext-chunk.ts` 已接线），待后续 WebGPU 专项补齐 uniform 布局与管线接入。
