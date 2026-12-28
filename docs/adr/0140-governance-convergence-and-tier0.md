# ADR-0140: 治理收敛、任务/覆盖解耦与 Tier 0 出口标准

- **Status:** Accepted
- **Date:** 2026-12-28
- **Related Docs:** [URE-PLAN-001](../architecture/URE-PLAN-001.md), [agent-iteration.md](../development/agent-iteration.md), [engine-tasks.json](../development/engine-tasks.json), [device-coverage-matrix.md](../development/device-coverage-matrix.md), [app-tiers.json](../development/app-tiers.json)

## 1. 任务状态机与硬件覆盖矩阵解耦

- [engine-tasks.json](../development/engine-tasks.json) 只跟踪可执行的工程任务。任务在“基准平台通过 + 契约测试通过 + 证据文档齐备”后即可转入 `done`。
- 跨厂商 / 移动端真机覆盖独立挂账于 [device-coverage-matrix.md](../development/device-coverage-matrix.md)，严禁因缺少外部硬件将已完成任务永久锁死在 `review`。
- `review` 仅表示待代码或证据复核，超过 14 天须退回 `active` 或收口；`blocked` 必须写明解阻条件、已完部分与责任人。

## 2. 应用反哺引擎的海关纪律

- 旗舰应用（`apps/seven-world`）与示例允许暴露并推动引擎能力补齐，但严禁将单应用特例数据结构（如历史 `FeatherParams`）直接写入 `@ure/renderer-core` 等核心包。
- 凡上浮至 `packages/*` 的改动必须满足三道关卡：① 抽象为跨品类通用原语；② 补齐黑盒契约测试与 ADR；③ 经独立版本点合流消费，避免游戏内容迭代与引擎契约变更互绑。

## 3. Tier 0 清单与六条硬出口标准

1. `node tools/engine-plan.mjs --next` 输出非空（`next !== null` 且存在可执行 `ready` 任务）。
2. `engine-tasks.json` 中 24 张历史 `review` 清零，跨厂商/真机覆盖独立挂账至 [device-coverage-matrix.md](../development/device-coverage-matrix.md)。
3. 全部编号 ADR 使用统一状态头（`Proposed` / `Accepted` / `Deprecated` / `Superseded by ADR-XXXX`），纳入自动化检查脚本并生成 [docs/adr/INDEX.md](./INDEX.md)。
4. 17 个应用/站点目标分级落入 [app-tiers.json](../development/app-tiers.json)，并接入 `.github/workflows/engine-checks.yml` CI 构建矩阵。
5. `AGENTS.md` 瘦身至 `<= 10 KB`（`<= 10240` bytes），历史交接流水完整迁移至 [changelog-handoff.md](../development/changelog-handoff.md)。
6. `LICENSE` 恢复为官方逐字 Apache License 2.0 全文（附标准 `NOTICE`）以确保 GitHub 正确识别，并补齐 `CONTRIBUTING.md`、Issue 模板与 `@ure/graphics` 5 分钟上手入口。

## 4. M5 与 Alpha 发布前置条件

上述六条硬出口标准全部经脚本与 CI 门禁验证通过后，才进入 `dev-7w` M5 平衡调优或启动 `@ure/graphics@0.1.0-alpha` 发布，并将实际结果回写为正式路线图。
