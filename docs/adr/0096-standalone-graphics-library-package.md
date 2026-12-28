# ADR-0096 · 独立轻量图形门面包 `@ure/graphics`（JS / TS 双兼容与子路径按需导出）

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** Seven Graphics P11（`URE-0038`）：新增顶层门面包 `packages/graphics`（`@ure/graphics`）、5 个按需子路径导出、浏览器单文件纯 JS 产物构建脚本 `tools/build-graphics-bundle.mjs`
- **关联** [ADR-0002](0002-monorepo-conventions.md)、[ADR-0090](0090-standalone-graphics-entry.md)、[ADR-0091](0091-lightweight-core-graphics-path.md)、[ADR-0092](0092-hdr-cubemap-ibl-and-multiscatter.md)、[ADR-0094](0094-webgpu-compute-ibl-production-pipeline.md)、[ADR-0095](0095-compressed-textures-and-capability-selection.md)、[P11 实测报告](../graphics/P11-standalone-graphics-sdk.md)

## Context

P5–P10 已完成脱离 `Engine` 的独立会话、轻量化 Core Profile、HDR Compute IBL 与 BC7/ASTC/ETC2 压缩纹理，但外部开发者仍需从 5–6 个内部 `@ure/*` 包拼装代码并手动构造 `Matrix4` / `ResizeObserver` / `requestAnimationFrame`。为了使 Seven Graphics 能像 Three.js 一样被纯 JavaScript 与 TypeScript 开发者直接作为轻量独立库使用，需要一个零第三方依赖、高人体工学且保持极限 Tree-Shaking 的单一门面包。

## Decision

1. **新增顶层门面包 `packages/graphics`（`@ure/graphics`，`"sideEffects": false`）**：
   - 允许依赖的内部包为 `[@ure/math, @ure/core, @ure/geometry, @ure/camera, @ure/assets, @ure/renderer-core, @ure/renderer-webgl2, @ure/renderer-webgpu]`，严格保持单向 DAG 与零外部运行时依赖，同步登记至 `AGENTS.md`、`tools/check-architecture.mjs`、`tsconfig.json` 与 `vitest.config.ts`。
2. **提供 5 个按需 Tree-Shake 子路径导出**：
   - `@ure/graphics`：默认双后端（`createGraphics`：WebGPU 优先 → WebGL2 自动回退）、常用几何、相机、`createMaterial`、`MeshObject`、`OrbitController`、`parseColor`。
   - `@ure/graphics/webgl2` / `@ure/graphics/webgpu`：单后端极简入口（分别零携带另一后端代码）。
   - `@ure/graphics/ibl`：可选 HDR `.hdr` 解析 + CPU/WebGPU Compute 自动烘焙与 `applyHdrEnvironment`。
   - `@ure/graphics/textures`：可选 KTX2 + BC7/ASTC/ETC2 压缩纹理与能力选型。
3. **纯 JavaScript（ESM / `<script type="module">`）一等公民兼容**：
   - 构建输出为纯 ES2022 JS + `.d.ts`，并提供 `tools/build-graphics-bundle.mjs` 生成可直接由浏览器 `<script type="module">` 零构建引入的单文件包（`seven-graphics.min.js`、`seven-graphics-webgl2.min.js`、`seven-graphics-webgpu.min.js`）。
   - API 采用普通对象选项、CSS 十六进制颜色（自动 sRGB→Linear 解码）、数组向量、`MeshObject` 零分配矩阵更新、自动 `ResizeObserver` + DPR 钳制与清晰运行时参数报错。

## Consequences

- **收益**：纯 JS/TS 开发者可在 ~15 行代码内启动具备 WebGPU 优先 + WebGL2 回退 + ACES PBR 的 3D 场景，独立双后端单文件全库仅 `50.2 KB` gzip（单端 WebGL2 `35.3 KB` / WebGPU `38.7 KB`，比 Three.js r180 最小立方体小 `2.3–3.3×`）。
- **代价**：需维护 `packages/graphics` 与底层 `CoreGraphicsSession` 的轻量薄封装同步。
- **回退**：移除 `packages/graphics` 与 `tools/build-graphics-bundle.mjs` 并恢复 DAG 白名单即可完全回退，不影响既有引擎包与应用。
