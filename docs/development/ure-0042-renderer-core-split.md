# URE-0042 · 拆分 `@ure/renderer-core` 上帝包与隔离单示例契约

### URE-0042 · 拆分 `@ure/renderer-core` 子路径边界并清理单示例专有泄漏

- 日期：2026-12-30
- 分支：`dev-7w`（起点 `65ae99b`）
- 关联决策：[ADR-0142](../adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md)、[ADR-0140](../adr/0140-governance-convergence-and-tier0.md)、[ADR-0141](../adr/0141-graphics-alpha-single-package-distribution.md)、[ADR-0107](../adr/0107-feather-material-and-custom-vertex-streams.md)
- 回退策略：`packages/renderer-core/src/index.ts` 保留五个稳定子路径兼容再导出垫片，可按消费包逐步回退迁移提交。

#### 1. 关键改动摘要

1. **决策记录（ADR-0142）**：新增 [0142-renderer-core-subpath-boundaries-and-example-quarantine.md](../adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md) 并更新 [INDEX.md](../adr/INDEX.md)（142 ADRs）。
2. **六个声明式子路径边界**（`packages/renderer-core/package.json` `exports` + `packages/renderer-core/src/entries/`，零实现文件 `export *`）：
   - `@ure/renderer-core/contract`
   - `@ure/renderer-core/material`
   - `@ure/renderer-core/pipeline`
   - `@ure/renderer-core/session`
   - `@ure/renderer-core/procedural`
   - `@ure/renderer-core/experimental`（受隔离，**不**从根入口导出）
   - 根入口 `packages/renderer-core/src/index.ts` 瘦身为聚合兼容垫片（444 行 → 13 行）。
3. **通用扩展原语与单示例契约隔离**：
   - `Material` 新增实例级强类型扩展槽 `MaterialExtensionToken<T>` / `createMaterialExtensionToken` 与 `setExtension` / `getExtension` / `hasExtension` / `deleteExtension`（`clone()` 自动深拷贝，零全局单例），移除 `MaterialShadingModel` 中的 `'feather'` 与 `Material` 上的 `feather` / `isFeather`。
   - `SkyConfig` 移除 `seascape` / `singularity` 具体字段，改为 `extensions?: Record<string, unknown> | undefined`。
   - `feather.ts`（`createFeatherMaterial` / `getFeatherParams` / `isFeatherMaterial` / `FEATHER_EXTENSION_TOKEN`）与 `sky-backdrops.ts`（`SEASCAPE_SKY_KEY` / `SINGULARITY_SKY_KEY` / `getSkySeascape` / `setSkySeascape` / `getSkySingularity` / `setSkySingularity`）仅从 `@ure/renderer-core/experimental` 导出。
4. **门禁、打包与别名升级**：
   - `tools/check-architecture.mjs` 预扫描 `package.json` `exports`，允许跨包导入已声明子路径并校验对应 `src/<rel>.ts`，继续拒绝未声明深路径（`[DeepImport]`）与越权边（`[DAG]`）；`tools/architecture.test.mjs` 新增 3 条子路径边界反例测试。
   - `tools/pack-graphics-npm.mjs` 支持 `.d.ts` 子路径闭包重写，`tools/test-graphics-pack.mjs` 强制断言发布 tarball 中**不存在** `types/_deps/renderer-core/feather.d.ts` 与 `types/_deps/renderer-core/sky-backdrops.d.ts`。
   - 更新 `vitest.config.ts`、`tools/build-graphics-bundle.mjs`、`tools/graphics/p6-bundle-measure.mjs` 与全部 16 个 `apps/**/vite.config.ts`（具体子路径别名均置于根包别名之前）。
5. **消费方迁移**：迁移 `@ure/graphics`（7 文件）、`@ure/vfx`（7 文件）、`@ure/renderer-webgl2`（10 文件）、`@ure/renderer-webgpu`（10 文件）、`apps/examples/feather-bird`、`apps/examples/pelican-ride`、`tools/test-pelican-ride.mjs` 及相关测试；新增契约测试 `packages/renderer-core/tests/subpath-boundaries.contract.test.ts`。

#### 2. 门禁验收结果

| 门禁                       | 实测结果                                                                                                                                                             | 结论 |
| :------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--- |
| `pnpm verify`              | `check:arch` 0 错误（62 warn）；`check:graphics` **60/60**（0 skip）；`typecheck` / `lint` / `format:check` 0 错误；Vitest **227/227 文件（691/691 用例）**通过      | 通过 |
| `pnpm check:compat`        | **10/10** 通过（含 3 条子路径边界测试 + 0.1 消费者兼容回归）                                                                                                         | 通过 |
| `pnpm check:graphics-pack` | `@seven-engine/graphics@0.1.0-alpha`（`778,966 B` tarball，`201 .d.ts`，`gl2 chunks=8`，`gpu chunks=8`，无隔离声明泄漏，Node ESM + NodeNext/Bundler 严格类型全通过） | 通过 |
| `pnpm build:apps`          | 12/12 `required` 应用（含 `seven-world`、`playground`、`feather-bird` 等）全部 `tsc --noEmit && vite build` 通过                                                     | 通过 |
