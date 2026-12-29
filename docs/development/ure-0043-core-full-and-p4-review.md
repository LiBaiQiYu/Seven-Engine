# URE-0043 · Core/Full 双层产品边界与 P4 着色器单源化/漂移门禁复审

### URE-0043 · 定性 Core/Full 渲染路径边界并复审 P4 着色器单源化策略

- 日期：2026-12-30
- 分支：`dev-7w`（起点 `65ae99b`，接续 `URE-0042`）
- 关联决策：[ADR-0143](../adr/0143-core-full-boundary-and-p4-shader-parity.md)（取代 [ADR-0081](../adr/0081-graphics-contracts.md)）、[P4-shader-compilers.md](../graphics/P4-shader-compilers.md)
- 回退策略：维持现有双后端手写着色器路径与默认渲染行为；新增升级桥与静态审计均为零运行时开销的纯函数/契约测试。

#### 1. 关键改动摘要

1. **ADR 收口与索引更新**：新增 [ADR-0143](../adr/0143-core-full-boundary-and-p4-shader-parity.md)，将 [ADR-0081](../adr/0081-graphics-contracts.md) 从 `Proposed` 标记为 `Superseded by ADR-0143`，重新生成 [INDEX.md](../adr/INDEX.md)（143 ADRs，`Proposed = 0`）。
2. **Core → Full 单向无损升级桥**：在 `packages/renderer-core/src/core-material.ts` 新增零 Full 依赖的 `coreMaterialToMaterialOptions()`，在 `material.ts` 与 `@ure/graphics/advanced` 新增 `promoteCoreMaterial()`，严守 `@ure/graphics` 根入口零膨胀；同步更新 `packages/graphics/README.md`。
3. **`naga-cli 31.0.1` 单源化试点实测**（`array<vec4f, 8>` 扩展核形态）：VS `9.54 ms` + FS `7.62 ms` = `17.16 ms`；WGSL `926 B raw / 474 B gz` → GLSL ES 3.00 `2,408 B raw / 766 B gz`（gzip `+61.6%`）；输出阶段拆分 UBO 块名 `ExtUniforms_block_0Vertex` / `ExtUniforms_block_0Fragment`，不兼容宿主扁平 `u_ext[8]`。结论：拒绝运行时 WASM Naga，维持手写双端 + G001–G010 + 静态契约门禁；并将 `packages/renderer-webgpu/src/wgsl-pbr-ext.ts` 未接线漂移透明挂账。
4. **`MaterialShaderExtension` 静态审计与宿主漂移修复**：
   - 新增 `packages/renderer-core/src/shader-extension-audit.ts`（`auditShaderExtension` / `assertShaderExtensionParity`），并导出至 `@ure/renderer-core/material` 与 `@ure/graphics/advanced`。
   - 修复 WebGL2 `UNLIT_FRAGMENT_SHADER` 未声明 `in float v_localY;` 且将 `extLocalY` 误绑为 `v_worldPos.y` 的真实漂移，对齐 WGSL `input.localY`。
   - 补齐 `packages/renderer-core/tests/shader-extension.contract.test.ts` 与 `tests/integration/shader-extension-parity.contract.test.ts`（覆盖双端全部钩子变量与 `seven-world` / `feather-bird` 全部 9 个生产扩展实例，零错误）。

#### 2. 门禁验收结果

| 门禁                       | 实测结果                                                                                                                                         | 结论 |
| :------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :--- |
| `pnpm verify`              | `check:arch` 0 错误；`check:graphics` **60/60**（0 skip）；`typecheck` / `lint` / `format:check` 0 错误；Vitest **228/228 文件（697/697 用例）** | 通过 |
| `pnpm check:compat`        | **10/10** 通过                                                                                                                                   | 通过 |
| `pnpm check:graphics-pack` | `@seven-engine/graphics@0.1.0-alpha`（`781,753 B` tarball，`202 .d.ts`，`gl2 chunks=8`，`gpu chunks=8`，零隔离泄漏，NodeNext/Bundler 严格类型）  | 通过 |
| `pnpm check:plan`          | `Tasks 44 Eligible 1`，`143 ADRs`（`Proposed = 0`），`17 targets`，`AGENTS.md 6528/10240 bytes`，`next = URE-0044`                               | 通过 |
