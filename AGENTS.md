# AGENTS.md — Universal Realtime Engine (URE) AI 工程协作指南

本文件是 AI Coding Agent 与工程师的高信噪比入口，硬上限 `<= 10 KB`（`pnpm check:governance` 强制校验）。历史交接流水见 [changelog-handoff.md](./docs/development/changelog-handoff.md)，禁止堆入本文件。

开始修改前先读 [URE-TD-001.md](./docs/architecture/URE-TD-001.md)、[ADR-0140](./docs/adr/0140-governance-convergence-and-tier0.md) 与 [agent-iteration.md](./docs/development/agent-iteration.md)。

- **任务队列**：[engine-tasks.json](./docs/development/engine-tasks.json)（`node tools/engine-plan.mjs --next`）
- **硬件覆盖矩阵**：[device-coverage-matrix.md](./docs/development/device-coverage-matrix.md)（独立于任务状态机）
- **应用分级清单**：[app-tiers.json](./docs/development/app-tiers.json)（`flagship` / `showcase` / `lab` / `archived` / `portal`）
- **ADR 索引**：[docs/adr/INDEX.md](./docs/adr/INDEX.md)（`node tools/check-adrs.mjs --write-index` 生成）

## 1. 核心架构目标

1. **高性能优先**：热路径零隐式分配、零 `EventBus` 逐实体广播，优先 `Float32Array` / `out` 参数 / `ObjectPool`。
2. **全尺寸设备兼容**：基于 `ViewportMetrics` 与 `QualityProfile`，严禁假设固定分辨率或直接耦合 `window`。
3. **极低耦合与可替换性**：模块间仅通过强类型 `ModuleToken<T>` 与稳定契约交互；跨系统同步由独立 Adapter 承担。
4. **AI Ready / Human Ready**：一文件一职责（建议 100–300 行，450 行硬上限）、扁平目录、无头可测试、黑盒契约测试与自动门禁。

## 2. 允许的依赖 DAG

> 严格单向，禁止循环依赖，禁止跨包深路径导入（仅从 `@ure/*` 包根导入）。新增包须同步更新本表与 `tools/check-architecture.mjs`。

- `@ure/math` (`packages/math`): `[]` — 零 DOM / WebGL2 / Node 专属 API
- `@ure/core` (`packages/core`): `[]` — 零 WebGL2 / Renderer / Physics 实现 / UI 框架
- `@ure/ecs` (`packages/ecs`): `[math, core]` — 无 Scene / Renderer / Physics / DOM / 业务
- `@ure/geometry` (`packages/geometry`): `[math]` — 无材质 / Shader / WebGL2 / DOM
- `@ure/scene` (`packages/scene`): `[math, core]` — 无 Renderer / Physics 实现 / 业务
- `@ure/camera` (`packages/camera`): `[math, core]` — 无 DOM / Scene / Renderer
- `@ure/input` (`packages/input`): `[math, core]` — 无 DOM 泄漏 / Renderer
- `@ure/physics` (`packages/physics`): `[math, core]` — 无 Scene / Renderer / Geometry / DOM
- `@ure/nav` (`packages/nav`): `[math, core]` — 无 Scene / Renderer / Terrain / Physics / DOM
- `@ure/animation` (`packages/animation`): `[math, core]` — 无 Scene / Renderer / Assets / DOM
- `@ure/terrain` (`packages/terrain`): `[math, core, geometry]` — 无 Scene / Renderer / Physics / DOM
- `@ure/water` (`packages/water`): `[math, core, geometry]` — 无 Scene / Renderer / Physics / DOM
- `@ure/dynamics` (`packages/dynamics`): `[math, core, geometry]` — 无 Scene / Renderer / Physics / DOM
- `@ure/particles` (`packages/particles`): `[math, core]` — 无 Scene / Renderer / Physics / DOM
- `@ure/audio` (`packages/audio`): `[math, core]` — 无 Renderer / Scene / DOM
- `@ure/debug` (`packages/debug`): `[math, core]` — 无前置依赖 / Renderer / Physics
- `@ure/assets` (`packages/assets`): `[math, core, geometry]` — 无 WebGL2 / DOM
- `@ure/renderer-core` (`packages/renderer-core`): `[math, core, geometry]` — 无 WebGL2 / WebGPU / DOM / Scene / Physics
- `@ure/vfx` (`packages/vfx`): `[math, core, geometry, renderer-core]` — 无 WebGL2 / DOM / Scene / Physics
- `@ure/renderer-webgl2` (`packages/renderer-webgl2`): `[core, renderer-core]` — 唯一调用 WebGL2 API 的后端
- `@ure/renderer-webgpu` (`packages/renderer-webgpu`): `[core, renderer-core]` — 唯一调用 WebGPU API 的后端
- `@ure/graphics` (`packages/graphics`): `[math, core, geometry, camera, assets, renderer-core, renderer-webgl2, renderer-webgpu]` — 轻量门面库（JS/TS 兼容、零三方依赖）

## 3. 不可破坏的不变量

1. **数学约定（[ADR-0001](./docs/adr/0001-math-conventions.md)）**：右手 Y-Up、列主序 `Float32Array`、弧度制、单位四元数 `(x, y, z, w)`。
2. **零全局可变单例**：状态全部归属 `Engine` / `EngineContext`，支持同进程多实例隔离运行。
3. **严格 TypeScript**：禁止 `any`、无依据断言、`@ts-ignore` 与跳过失败测试。
4. **冷热路径分离**：`EventBus` 仅用于低频事件；高频帧数据使用连续数组与直接调用。
5. **模块边界不可穿透**：Physics 与 Renderer/Scene 隔离；Renderer Core 与具体后端隔离；Core 不依赖上层或 UI 框架。
6. **无头确定性**：非 GPU 逻辑通过 `Clock`、`SeededRandom`、`ManualFrameDriver` 在 Node/Vitest 下确定性运行。
7. **ADR 生命周期**：核心职责、公共 API、存储或后端边界变更须新增 `docs/adr/NNNN-*.md`，前 10 行使用 `- **Status:** Proposed | Accepted | Deprecated | Superseded by ADR-XXXX`，并运行 `node tools/check-adrs.mjs --write-index`。
8. **应用反哺海关纪律（[ADR-0140](./docs/adr/0140-governance-convergence-and-tier0.md)）**：严禁将单应用特例结构塞入 `@ure/renderer-core` 等核心包；上浮引擎的能力须抽象为通用原语并附契约测试与 ADR。

## 4. 变更与门禁命令

1. 先读目标包 `README.md`、`src/index.ts` 与关联 ADR；契约先行，先补/保 `*.contract.test.ts` 再改实现。
2. 改动后执行：
   ```bash
   pnpm verify        # check:arch + check:graphics + typecheck + lint + format:check + test
   pnpm check:plan    # engine-plan + check:adrs + check:apps + check:governance
   pnpm check:compat  # architecture.test + 0.1 消费者兼容回归
   ```
3. 热点路径改动另跑 `pnpm bench`；新应用须登记 [app-tiers.json](./docs/development/app-tiers.json)。

## 5. 权威文档入口

- 架构与计划：[URE-TD-001](./docs/architecture/URE-TD-001.md) · [URE-PLAN-001](./docs/architecture/URE-PLAN-001.md) · [URE-MEMO-001](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)
- 专项与指南：[Seven Graphics](./docs/graphics/README.md) · [Seven World](./docs/seven-world/README.md) · [API 指南](./docs/api/) · [5 分钟上手](./docs/api/graphics-quickstart.md)
- 治理与交接：[ADR 索引](./docs/adr/INDEX.md) · [历史交接流水](./docs/development/changelog-handoff.md) · [贡献指南](./CONTRIBUTING.md)
