# ADR-0141: `@seven-engine/graphics` Alpha 单包自包含分发与零 `workspace:*` 产物

- **Status:** Accepted
- **Date:** 2026-12-28
- **Related Docs:** [ADR-0096](./0096-standalone-graphics-library-package.md), [ADR-0120](./0120-graphics-capability-layering.md), [ADR-0140](./0140-governance-convergence-and-tier0.md), [device-coverage-matrix.md](../development/device-coverage-matrix.md)

## Context

`@ure/graphics` 在 monorepo 内依赖 8 个 `private` 内部包（`@ure/math`、`@ure/core`、`@ure/geometry`、`@ure/camera`、`@ure/assets`、`@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu`），均使用 `workspace:*` 协议且 `tsc -b` 产物保留无扩展名相对导入。外部消费者无法直接安装或用原生 Node ESM 加载。

## Decision

1. **单包自包含分发（对外 scope `@seven-engine/graphics`）**：monorepo 内部 22 个工作区包继续保持 `@ure/*` 与 `private: true` 供内部演进与 DAG 校验；对外公网 npm 统一以 **`@seven-engine/graphics@0.1.0-alpha.1`** 单包自包含发布（`publishConfig.access = "public"`，零运行时 `dependencies`、零 `workspace:*`），待 API 稳定后再评估是否拆分独立包。
2. **源码侧与发布侧分离**：monorepo 内 `packages/graphics/package.json` 保持 `name: "@ure/graphics"`、`private: true` 与 `workspace:*` 以维持 `tsc -b` 与 `check:arch` 约束；发布打包器 `tools/pack-graphics-npm.mjs` 单独产出干净的 `dist/npm/seven-engine-graphics/` 与 `dist/npm/seven-engine-graphics-0.1.0-alpha.1.tgz`。
3. **双形态 ESM 产物**：
   - 6 个公共子路径（`.`、`./webgl2`、`./webgpu`、`./ibl`、`./textures`、`./advanced`）以多入口共享 chunk ESM 输出至 `dist/`，确保跨子路径共享 `Vector3` / `Material` 类身份且 WebGL2/WebGPU 后端互不污染；
   - 5 份零构建单文件浏览器/CDN 产物输出至 `dist/cdn/seven-graphics*.min.js` 并通过 `./cdn/*` 导出。
4. **AST 驱动的 `.d.ts` 闭包重写**：使用 TypeScript AST 从 6 个入口 BFS 收集严格可达的 `.d.ts` 声明，将内部 `@ure/*` 与无扩展名相对导入统一重写为带 `.js` 扩展名的内部相对路径（`types/_deps/<pkg>/...`），要求干净房间 `tsc --strict --skipLibCheck false` 同时通过 `NodeNext` 与 `Bundler` 解析。
5. **诚实预发布基线**：`URE-0040` 收口时将发布基线合回默认分支 `main` 并打 `v0.1.0-alpha.1` 标签，`CHANGELOG.md` 明确标注 alpha 破坏性变更提示与 [device-coverage-matrix.md](../development/device-coverage-matrix.md) 的硬件覆盖边界。

## Consequences

- 外部用户只需 `npm install @seven-engine/graphics@0.1.0-alpha.1`（或本地 tarball / CDN 单文件），无需任何 alias 或构建配置即可在 5 分钟内运行。
- 干净房间消费者测试 `pnpm check:graphics-pack` 接入 CI，防止发布产物再次与源码脱节。
- 后续每次内部包类型布局变更仍由 `check:graphics-pack` 即时守卫。
