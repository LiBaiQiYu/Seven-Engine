# ADR-0143: Core/Full 双层产品边界与 P4 着色器单源化/漂移门禁复审

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related Docs:** [ADR-0081](./0081-graphics-contracts.md), [ADR-0091](./0091-lightweight-core-graphics-path.md), [ADR-0102](./0102-core-material-parity-msaa-and-graphics-sdk.md), [ADR-0112](./0112-material-shader-extensions.md), [ADR-0120](./0120-graphics-capability-layering.md), [ADR-0141](./0141-graphics-alpha-single-package-distribution.md), [P4-shader-compilers.md](../graphics/P4-shader-compilers.md)

## Context

`ADR-0081`（历史 `Proposed`）提出了“数学契约、编译与资源布局、硬件执行”分离实验框架；随后仓库演进为 Core（`CoreRenderer` / `CoreMaterial` / `@seven-engine/graphics` 根入口）与 Full（`ForwardRenderer` / `Material` / `@seven-engine/graphics/advanced`）两套并行路径，并在 `ADR-0112` / `ADR-0137` 引入了用户级 `MaterialShaderExtension` 双后端着色器钩子。需要对两项长期架构问题给出正式定性：

1. Core 与 Full 是“渐进超集”还是“双层产品边界”，以及两者之间如何零膨胀升级；
2. 现行手写 GLSL ES 3.00 + WGSL 基线是否切换至 Naga 单源化，以及如何以自动化契约门禁防止双端钩子静默漂移。

## Decision

1. **Core vs Full 明确为双层产品边界（取代隐式双轨）**：
   - **Core 层**（`@seven-engine/graphics` 根入口 / `CoreRenderer` / `CoreMaterial` / `CoreGraphicsSession`）冻结为轻量独立 Web 3D SDK：仅支持 `pbr` + `unlit`、单图方向光阴影、4× MSAA、IBL、ACES/Reinhard 色调映射、glTF 导入与基础 `OrbitController` / `SceneGroup`。强制守卫单后端 gzip 体积 `< Three.js r180 / 2`（`webgl2 <= 50 KB`、`webgpu <= 55 KB`）及 P6 `FORBIDDEN_MODULES` 零渗漏约束；禁止将地形、水体、CSM、SSR、GTAO、TAA、体积雾、贴花或 `MaterialShaderExtension` 合入 Core。
   - **Full 层**（`@seven-engine/graphics/advanced` / `ForwardRenderer` / `Material` / `GraphicsSession`）承载完整游戏与展示引擎渲染能力。
   - **单向无损升级桥**：在 `@ure/renderer-core/session`（`core-material.ts`）提供零 Full 依赖的 `coreMaterialToMaterialOptions(mat)`；在 `@ure/renderer-core/material` 与 `@ure/graphics/advanced` 提供 `promoteCoreMaterial(source, overrides?)`，严禁反向导入进 `@ure/graphics` 根入口。

2. **P4 着色器单源化复审结论（正式取代并收口 `ADR-0081`）**：
   - 维持**手写双端 GLSL ES 3.00 + WGSL + G001–G010 数值契约**为生产默认基线，保留 **WGSL + Naga 离线 AOT**（`--profile es300 --compact --keep-coordinate-space`）作为独立纯数学/内置材质核的唯一单源候选。
   - 记录 2026-12-30 本机 `naga-cli 31.0.1` 对 `MaterialShaderExtension` 形态（`array<vec4f, 8>` + 顶点弯曲 + 片元 alpha discard）的实测试点：转译耗时 `17.2 ms`（VS `9.54 ms` + FS `7.62 ms`），WGSL `926 B raw / 474 B gz` → GLSL ES 3.00 `2,408 B raw / 766 B gz`（gzip **`+61.6%`**），且输出阶段拆分 UBO 块名（`ExtUniforms_block_0Vertex` / `ExtUniforms_block_0Fragment`），与宿主扁平 `uniform vec4 u_ext[8]` 约定不兼容。因此拒绝引入运行时 WASM Naga，以守住零依赖与 `< 50 KB` SDK 预算。
   - 若未来拓展原生 Vulkan/Metal/D3D12 后端或新建无宿主耦合的独立材质核，再按模块灰度启用离线 Naga AOT。

3. **`MaterialShaderExtension` 双端漂移自动化门禁**：
   - 在 `@ure/renderer-core/material`（及 `@ure/graphics/advanced`）落地纯静态审计工具 `auditShaderExtension()` 与 `assertShaderExtensionParity()`（`packages/renderer-core/src/shader-extension-audit.ts`），校验：① 非空扩展；② GLSL/WGSL `vertexTransform`、`fragmentSurface` 阶段对称性（及 header 告警）；③ `u_ext[0..7]` 越界与双端槽位集合对称；④ 跨阶段变量误用（如顶点阶段引用 `extAlbedo`/`extLocalY`，片元阶段引用 `extLocalPos`/`extModel`）。
   - 修复已核实的宿主漂移：WebGL2 `UNLIT_FRAGMENT_SHADER` 此前未声明 `in float v_localY` 且将 `extLocalY` 误绑为 `v_worldPos.y`，现已对齐 WGSL `input.localY`。
   - 新增跨后端宿主钩子与生产扩展集成契约测试 `tests/integration/shader-extension-parity.contract.test.ts`。

4. **已知未接线内置漂移透明挂账**：
   - `packages/renderer-webgpu/src/wgsl-pbr-ext.ts` 定义了 sheen、iridescence 与 `RectAreaLight` WGSL 函数，目前尚未接入 WebGPU `wgsl-pbr.ts` 主管线（WebGL2 `pbr-ext-chunk.ts` 已接线）。后续若要宣称 PBR 扩展双端完全对等，需在 WebGPU 独立立项补齐 uniform 布局与管线接入。

## Consequences

- `ADR-0081` 由 `Proposed` 正式转为 `Superseded by ADR-0143`（全仓 143 篇 ADR 中 `Proposed` 清零）。
- Core/Full 边界不再依赖隐式约定：Core 可安心守住包体预算，需要高级通道的用户可通过 `promoteCoreMaterial` 单向无损切换至 Full。
- 双端自定义着色器扩展的常见静默错误（漏写一端、槽位错位、越界、阶段变量错用）由自动化契约门禁在无头 CI 拦截，不引入任何运行时性能或包体开销。
