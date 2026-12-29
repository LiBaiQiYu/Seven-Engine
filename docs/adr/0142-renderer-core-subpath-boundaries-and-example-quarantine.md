# ADR-0142: `@ure/renderer-core` 子路径边界拆分与单示例契约隔离

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related Docs:** [ADR-0107](./0107-feather-material-and-custom-vertex-streams.md), [ADR-0120](./0120-graphics-capability-layering.md), [ADR-0140](./0140-governance-convergence-and-tier0.md), [ADR-0141](./0141-graphics-alpha-single-package-distribution.md)

## Context

`@ure/renderer-core` 根入口 `src/index.ts` 已膨胀至 444 行、`369+` 个命名导出与 `8` 处 `export *`，同时混杂了后端契约、材质参数、完整渲染管线、独立会话门面、程序化纹理生成器以及只服务单个示例的历史结构（`feather.ts` 来自 `feather-bird`，`sky-backdrops.ts` 来自 `pelican-ride`）。此外，单示例结构直接耦合进了 `MaterialShadingModel`、`MaterialOptions`、`Material`、`SkyConfig` 与对外发布包 `@seven-engine/graphics` 的 `.d.ts` 声明闭包，违背 [ADR-0140](./0140-governance-convergence-and-tier0.md) §2 的应用反哺海关纪律。

## Decision

1. **六个声明式子路径边界**（均在 `packages/renderer-core/package.json` 的 `exports` 中显式声明，入口文件置于 `packages/renderer-core/src/entries/`，禁止从实现文件 `export *`）：
   - `@ure/renderer-core/contract`：后端契约与资源句柄（`handles`、`texture3d-types`、`pipeline-state`、`capture-types`、`render-backend`、`prewarm-types`、`compressed-texture`、`candidate-selector`、`mock-backend`）。
   - `@ure/renderer-core/material`：材质核心、通用扩展槽与表面参数（`material`、`surface-fx`、`shader-extension`、`clipping`、`material-stylized`、`water-params`、`wind-grass`、`surface-strands`、`decal`、`instanced-mesh`、`submission-override`）。
   - `@ure/renderer-core/pipeline`：灯光、后处理、渲染通道、渲染图、预热、拾取、IBL 与 GI（`lighting`、`directional-light`、`rect-area-light`、`post-grade`、`bloom-config`、`motion-blur`、`color-grading-lut`、`taa-config`、`ssr-config`、`volumetric-config`、`csm`、`local-shadows`、`render-queue`、`lod`、`static-batch`、`render-pass`、`postprocess-pass`、`overlay-pass`、`decal-pass`、`distortion-pass`、`refraction-pass`、`water-pass`、`render-graph`、`screen-space-data`、`transient-target-pool`、`renderer`、`renderer-module`、`prewarm`、`picking`、`ibl-bake`、`ibl-presets`、`environment-bake`、`voxel-ibl`、`light-probes`、`probe-baker`）。
   - `@ure/renderer-core/session`：Core 与 Full 独立图形会话入口（`core-renderer`、`core-factory`、`core-session`、`core-types`、`graphics-factory`、`graphics-session`、`graphics-types`）。
   - `@ure/renderer-core/procedural`：程序化 PBR 纹理、图集与辅助法线生成器（`procedural-materials`、`procedural-terrain-atlases`、`procedural-textures`）。
   - `@ure/renderer-core/experimental`：受隔离的单示例实验契约（`feather`、`sky-backdrops`）。
2. **领域无关核心扩展原语**（取代硬编码单示例字段）：
   - `Material` 新增强类型实例级扩展槽 `MaterialExtensionToken<T>` / `createMaterialExtensionToken(key, clone)` 与 `setExtension`、`getExtension`、`hasExtension`、`deleteExtension`，在 `Material.clone()` 时按令牌 `clone` 函数深拷贝，零全局可变状态。
   - `SkyConfig` 移除 `seascape` / `singularity` 具体字段，改为可选扩展映射 `extensions?: Record<string, unknown> | undefined`。
3. **隔离单示例泄漏（`feather` 与 `sky-backdrops`）**：
   - `MaterialShadingModel` 移除 `'feather'`，`MaterialOptions` 与 `Material` 移除 `feather` / `isFeather`。
   - `feather.ts` 迁为基于 `FEATHER_EXTENSION_TOKEN` 的 `createFeatherMaterial`、`getFeatherParams`、`isFeatherMaterial`，仅从 `@ure/renderer-core/experimental` 导出。
   - `sky-backdrops.ts` 迁为基于 `SkyConfig.extensions` 的 `SEASCAPE_SKY_KEY` / `SINGULARITY_SKY_KEY` 与 `getSkySeascape` / `setSkySeascape` / `getSkySingularity` / `setSkySingularity`，仅从 `@ure/renderer-core/experimental` 导出。
   - 外部 `@seven-engine/graphics` 发布包的 `.d.ts` 闭包不得包含 `feather.d.ts` 或 `sky-backdrops.d.ts`（由 `tools/test-graphics-pack.mjs` 强制断言）。
4. **兼容回滚垫片**：
   - `packages/renderer-core/src/index.ts` 瘦身为聚合入口，仅再导出 `contract`、`material`、`pipeline`、`session`、`procedural` 五个稳定子路径，显式排除 `experimental`。
   - `@ure/graphics`、`@ure/vfx`、双后端实验/核心入口及示例迁移至对应子路径，其余消费方可按包逐步迁移。
5. **架构门禁升级**：
   - `tools/check-architecture.mjs` 预扫描各包 `package.json` 的 `exports` 声明，允许跨包导入已声明子路径并校验对应 `src/<rel>.ts` 存在；仍严格拒绝未声明深路径（`[DeepImport]`）与越权依赖边（`[DAG]`）。

## Consequences

- `renderer-core` 顶层契约与对外 SDK `.d.ts` 不再携带 `FeatherParams`、`SeascapeConfig`、`SingularitySkyConfig` 等单示例专属结构。
- 新能力按职责落入对应子路径，防止根入口继续退化为无界大杂烩。
- `tools/pack-graphics-npm.mjs` 与各 Vite/Vitest 配置需同步登记子路径解析顺序（具体子路径别名置于根包别名之前）。
