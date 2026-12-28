# ADR-0093 · 能力驱动的候选实现批量选择与可重放回滚

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** Seven Graphics P8（`URE-0035`）：`@ure/renderer-core` 候选选择契约、离线重放账本与真实 GPU 批量评测流水线
- **关联** [ADR-0081](0081-graphics-contracts.md)、[ADR-0090](0090-standalone-graphics-entry.md)、[ADR-0091](0091-lightweight-core-graphics-path.md)、[ADR-0092](0092-hdr-cubemap-ibl-and-multiscatter.md)、[P8 实测报告](../graphics/P8-capability-selection.md)

## Context

P0–P7 已建立 G001–G010 数学契约、独立图形入口、轻量化核心路径与 HDR 立方体多次散射 IBL。进入持续优化阶段（P8）后，同一算法语义开始出现多个可替换实现（例如：CPU `bakeHdrEnvironment` 与 WebGPU Compute Shader 环境贴图预过滤、不同采样数/精度变体、以及仅在特定设备特性可用时启用的路径）。

若仅凭单次基准结论硬编码默认实现，会面临三类风险：

1. **跨设备能力缺口**：WebGL2 或缺少 Compute / 特定特性的设备误走高阶路径导致运行期崩溃或静默降级。
2. **快但错的回归**：更快的候选实现在边界粗糙度、能量守恒或数值稳定性上越界。
3. **选择过程不可复现**：缺少固定版本、设备、种子与误差预算的机器可读账本，无法在 CI 中离线重放或证明失败时确实回滚到了上一个通过验收的版本（Last-Known-Good，LKG）。

## Decision

1. **在 `@ure/renderer-core` 新增纯数据能力选择器**（[candidate-selector.ts](../../packages/renderer-core/src/candidate-selector.ts)）：
   - 保持零 DOM / WebGL2 / WebGPU 依赖与 100% Tree-Shakeable（`CoreRenderer` 及双端 Core 后端不导入该模块，不增加 P6 最小包体）。
   - 定义 `CapabilityProfile`、`CandidateSpec`、`CandidateBudgetPolicy`、`CandidateEvaluation` 与固定结构的 `SelectionLedger`（`schemaVersion: 1`）。
   - `selectBestCandidate(...)` 按严格顺序执行：
     1. **能力门控**：核对候选的 `requiredCapabilities` 与当前设备 `CapabilityProfile.features`，缺失任意能力立即标记 `rejected-capability` 并记录缺失列表，禁止静默删去同步原语或假冒支持。
     2. **正确性与预算门禁**：对每个符合能力的候选检查非有限值、误差上限（`maxError` / `maxErrors`）与耗时预算（`maxCostMs`），分别标记 `failed-runtime`、`failed-correctness`、`failed-budget` 或 `passed`。
     3. **确定性排序**：在所有 `passed` 候选中按 `(costMs, score, candidateId)` 确定性择优。
     4. **自动回滚至 LKG**：当存在更优候选未通过、或所有新候选均失败时，自动回滚至已通过验收的 `lastKnownGoodId`，并在账本中显式记录 `rolledBackFrom` 与失败原因；若连 LKG 均不可用，返回 `selectedId: null` 并给出明确不支持诊断。
   - `replaySelectionLedger(ledger, policy)` 允许在无 GPU 的离线环境中重放归档账本，独立复算全部状态、`selectedId` 与 `rolledBackFrom`，拒绝被篡改的账本、放宽的误差预算或非法 LKG。
2. **以 HDR IBL GGX 预过滤作为 P8 首个真实硬件批量评测工作负载**：
   - 将 P7 的确定性 CPU `bakeHdrEnvironment` 作为 `lastKnownGoodId`（`cpu-ibl-baker-v1`）。
   - 同批评测真实 WebGPU Compute Shader 预过滤（`webgpu-compute-ibl-v1`）、故意欠采样的快但错反例（`webgpu-compute-ibl-fast-bad-v1`）与能力受限候选（`webgpu-compute-ibl-subgroups-v1`），在 WebGPU 与 WebGL2 双能力档案下分别产出可重放账本，并实测强制回滚场景。

## Consequences

- **收益**：后续引入任何新算法变体（如 Compute 预过滤、Naga AOT 着色器、不同硬件档位的近似实现）均可复用统一账本与离线重放门禁，且失败时可确定性回滚至上一个已验收版本。
- **代价**：每个新候选需声明 `revision`、所需能力清单与可验证的误差/成本测量函数。
- **回退**：移除 `candidate-selector.ts`、`candidate-selector.contract.test.ts` 与 P8 评测脚本即可无损回退，不影响既有渲染路径与 P6 轻量化包体。
