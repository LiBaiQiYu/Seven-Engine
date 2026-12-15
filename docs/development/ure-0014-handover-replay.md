# URE-0014 · 独立新会话交接重放与验收记录

### URE-0014 · 用新检出重放故障、修复和回退

- **日期**：2026-12-15
- **复核者**：独立无历史子会话（Independent Handover Verifier，不依赖任何先前对话记录，仅凭仓库文档、源码与测试独立执行）
- **分支与起点版本**：`codex/webgpu-iteration`（跟踪 `origin/codex/webgpu-iteration`），`HEAD` 为 `48ea5ce`（`feat(webgpu): 同步第 30 至 36 轮动态网格、植被渲染、示例与迁移记忆`）
- **候选版本与未提交文件依赖**：`48ea5ce` 叠加当前工作区 177 项未提交变更（暂存 167 项、工作区未暂存 14 项、暂存与工作区双重变更 `MM`/`AM` 12 项、未跟踪 `??` 8 项）。本轮不修改主工作区 Git 历史，不执行 `commit`/`push`/`merge`/`reset` 或切分支。
- **操作范围与排除项**：在系统临时目录隔离副本（快照 927 个已跟踪及未忽略文件，排除 `node_modules`/`dist`/`coverage`/`.tsbuildinfo`）中重放 [ADR-0071](../adr/0071-terrain-submissions.md) 登记的地形编辑提交问题（[terrain-submissions.ts](../../apps/examples/terrain-submissions.ts) 与 [terrain-submissions.test.ts](../../tests/integration/terrain-submissions.test.ts)），并运行全部要求门禁。不包含真机与第二款桌面 GPU 实测（仍归 `URE-0009` 跟踪）。
- **关联文档与消费者**：[URE-PLAN-001](../architecture/URE-PLAN-001.md) 第 4 节、[迭代手册](./agent-iteration.md)、[ADR-0071](../adr/0071-terrain-submissions.md)、[URE-0003 记录](./ure-0003-terrain-submissions.md)、[clean-check.mjs](../../tools/clean-check.mjs)、[compatibility.test.mjs](../../tools/compatibility.test.mjs)。
- **运行环境**：
  - OS：`Microsoft Windows NT 10.0.26300.0`（`win32 x64`）
  - Node.js：`v24.14.1`
  - pnpm：`12.21.0`
  - Vitest：`3.2.7`
  - 浏览器门禁（`pnpm test:terrain-edits`）：Windows 本地 Chrome/Edge（WebGL2 + WebGPU 双后端，详见下方门禁实测）

#### 五态重放记录（隔离副本）

在系统临时目录创建独立快照副本（`ure-0014-replay-*`，共复制 927 个文件），执行 `pnpm install --frozen-lockfile --prefer-offline`（退出码 `0`）后，针对 `apps/examples/terrain-submissions.ts` 依次执行以下 5 个状态并运行 `pnpm exec vitest run tests/integration/terrain-submissions.test.ts`：

| 状态                         | 隔离副本变更说明                                                                                                                                                                                   | 退出码 | 精确断言与实测输出                                                                                                                                                                                                                                                    | 结论               |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| (1) 已知故障重放（修复前）   | 移除 `slot.source && slot.source !== mesh` 对象身份比较与 `renderer.destroyMesh(slot.source.id)` 驱逐逻辑，恢复为按 `mesh.id` 复用句柄                                                             |    `1` | `FAIL tests/integration/terrain-submissions.test.ts:48:49`：`AssertionError: expected { id: 'terrain:chunk:0_0:l0_s0', …(3) } to be undefined`（Received `{ id: "terrain:chunk:0_0:l0_s0", primitiveCount: 1, triangleCount: 32, vertexCount: 25 }`，旧句柄未被销毁） | 通过（按预期失败） |
| (2) 正确修复通过（候选版本） | 还原 `apps/examples/terrain-submissions.ts` 为候选版本原文                                                                                                                                         |    `0` | `Test Files 1 passed (1)`、`Tests 1 passed (1)`（`8ms`）                                                                                                                                                                                                              | 通过               |
| (3) 错误/不完整修复仍失败    | 仅在 `slot.source && slot.source !== mesh` 时清空应用槽位缓存（`slot.source = null; slot.item = null;`），漏掉 `renderer.destroyMesh(slot.source.id)`（对应 ADR-0071“只清应用缓存仍会得到旧内容”） |    `1` | `FAIL tests/integration/terrain-submissions.test.ts:48:49`：`AssertionError: expected { id: 'terrain:chunk:0_0:l0_s0', …(3) } to be undefined`（测试准确拦截，渲染器侧仍保留旧句柄 `terrain:chunk:0_0:l0_s0`）                                                        | 通过（按预期拦截） |
| (4) 副本回退再现原症状       | 再次将副本回退至状态 (1) 的故障版本                                                                                                                                                                |    `1` | `FAIL tests/integration/terrain-submissions.test.ts:48:49`：`AssertionError: expected { id: 'terrain:chunk:0_0:l0_s0', …(3) } to be undefined`（与状态 1 症状及断言行号完全一致）                                                                                     | 通过（按预期复现） |
| (5) 还原候选并清理副本       | 还原副本为候选版本原文重跑测试，随后删除临时目录并校验不存在                                                                                                                                       |    `0` | `Test Files 1 passed (1)`、`Tests 1 passed (1)`（`7ms`）；清理后 `exists=false`                                                                                                                                                                                       | 通过               |

#### 门禁验证结果

| 验收项                   | 命令                      | 预期                                                              | 实测                                                                                                                                                                                                                                                                            | 结论 | 证据位置                                                     |
| ------------------------ | ------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------ |
| 基础全量门禁             | `pnpm verify`             | 架构、类型、lint、格式与单测/集成测试全通过                       | 退出码 `0`：`check:arch` 通过（20 条既有 `FileSize > 350` 警告）、`typecheck`/`eslint`/`prettier --check` 通过、`vitest run` 94 个测试文件 / 270 项测试全部通过（8.40s）                                                                                                        | 通过 | 本文及主工作区实测                                           |
| 干净环境复建与兼容门禁   | `pnpm check:clean`        | 临时目录快照、冻结锁文件安装及四项子门禁全通过                    | 退出码 `0`：快照 927 文件，`install`、`verify`、`check:plan`、`check:compat`、`build:apps` 全部 `PASS`，`GPU` 按设计标注 `待验（未运行浏览器和真机测试）`，临时目录已自动清理                                                                                                   | 通过 | [clean-check.mjs](../../tools/clean-check.mjs)               |
| 双后端地形编辑浏览器专项 | `pnpm test:terrain-edits` | 竞技场与第七世界在 WebGL2 / WebGPU 下 20 轮编辑、缩放与恢复全通过 | 退出码 `0`：4 组全 `PASS`：`arena-terrain webgl2`（0.9024→2.9024，像素差 2492，稳态 11/22，恢复后 14/28）、`arena-terrain webgpu`（像素差 2515，11/22→14/28）、`sw:terrain webgl2`（-1.5998→1.4002，像素差 2294，23/46→23/46）、`sw:terrain webgpu`（像素差 2295，23/46→23/46） | 通过 | [test-terrain-edits.mjs](../../tools/test-terrain-edits.mjs) |
| 任务计划与清单校验       | `pnpm check:plan`         | 队列结构、依赖图、证据与反例测试全通过                            | 退出码 `0`：`Plan valid. Tasks 14`，`node --test tools/engine-plan.test.mjs` 5/5 项测试全部通过                                                                                                                                                                                 | 通过 | [engine-tasks.json](./engine-tasks.json)                     |

#### 未提交文件依赖与交接注意事项

1. **强未提交工作区依赖**：当前 `HEAD`（`48ea5ce`）尚未包含 `URE-PLAN-001`、`docs/development/engine-tasks.json`、`tools/clean-check.mjs`、`apps/examples/terrain-submissions.ts` 与 `tests/integration/terrain-submissions.test.ts` 等 177 项变更。新接手者若仅从远端或纯 `git checkout 48ea5ce` 启动，将无法直接找到本批任务卡与门禁；在正式提交合入前，必须以包含当前工作区的完整快照（或导出补丁包）作为可复建候选。
2. **Windows 受限环境与离线缓存前提**：在 Windows 受限沙盒中运行 `pnpm test:terrain-edits` 会因无头浏览器启动受限报 `Browser closed: 4294930433`，`pnpm check:clean` 中的 `pnpm install --frozen-lockfile --prefer-offline` 亦需具备本地 pnpm store 缓存与文件系统硬链接权限（必要时在非沙盒环境运行）。
3. **既有警告与未覆盖项**：`check:arch` 存在 20 条既有文件行数超过 350 行警告（均未超 450 行失败线），`build:apps` 保留部分应用产物超过 500 kB 的 Vite 提示；移动端真机与第二款桌面 GPU 实测仍由 `URE-0009` 跟踪，本轮未扩大平台支持声明。

#### 回退方案

- **触发条件**：独立副本无法完成依赖安装、关键门禁出现不可解释回归，或隔离重放污染主工作区。
- **回退动作**：立即丢弃系统临时目录下的隔离副本目录（`ure-0014-replay-*` / `ure-clean-*`），保持主工作区源码与原门禁不变；若因交接文档缺口导致无法重放，将缺失前提补充回 [agent-iteration.md](./agent-iteration.md) 与本记录，并将 `URE-0014` 退回 `blocked` 或 `active`。
- **回退后验证**：核对 `git status -sb` 与回退前一致、隔离临时目录不存在，并重跑 `pnpm check:plan`。
