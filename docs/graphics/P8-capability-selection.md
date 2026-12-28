# P8 · 能力驱动的批量候选选择与可重放持续优化（URE-0035 / ADR-0093）

### URE-0035 · 能力门控候选选择、自动回滚与 WebGPU Compute IBL 预过滤实测

- **日期 / 任务**：2026-12-17 · `URE-0035` · 基线 `e316982`（P0–P7 全阶段闭环）
- **关联决策**：[ADR-0093](../adr/0093-capability-selection-and-replayable-optimization.md) · [ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md) · [ADR-0081](../adr/0081-graphics-contracts.md)
- **硬件与环境**：NVIDIA GeForce RTX 4080（WebGL2 `ANGLE D3D11 vs_5_0 ps_5_0` / WebGPU `nvidia lovelace`、`compute-shader` + `timestamp-query`），固定种子 `20261217`
- **归档证据**：[P8-capability-selection-nvidia.json](./evidence/P8-capability-selection-nvidia.json) · [能力选择器](../../packages/renderer-core/src/candidate-selector.ts) · [选择器契约测试](../../packages/renderer-core/tests/candidate-selector.contract.test.ts) · [硬件批量探针](../../apps/examples/studio-compare/src/p8-probe.ts) · [重放脚本](../../tools/graphics/test-p8-capability-selection.mjs) · [离线门禁](../../tools/graphics/p8-capability-selection.test.mjs)

## 1. 架构交付

1. **纯数据能力选择器与可重放账本（`@ure/renderer-core`）**：
   - 新增 [candidate-selector.ts](../../packages/renderer-core/src/candidate-selector.ts)（`selectBestCandidate`、`replaySelectionLedger`、`findMissingCapabilities`、`SelectionLedger` schema v1），零 DOM / WebGL2 / WebGPU 依赖，100% Tree-Shakeable（不进入 P6 Core 最小包体）。
   - 严格按 **能力门控 → 运行/数值/预算门禁 → `(costMs, score, candidateId)` 确定性择优 → 失败自动回滚至 `lastKnownGoodId`** 执行，并产出固定版本、设备、种子与误差预算的机器可读账本。
2. **真实 GPU 批量评测工作负载（HDR IBL GGX 预过滤）**：
   - 固定输入：Studio HDR `256×128` + White Furnace HDR `64×32` → `128×128 × 6 面 × 6 Mip`（共 `131,040` 纹素），`32` Hammersley GGX 采样/纹素，预算：`maxPrimaryError <= 0.02`、`whiteFurnaceError <= 0.01`、`maxCostMs <= 5000`。
   - 同批 4 候选：P7 确定性 CPU 烘焙器 `cpu-ibl-baker-v1`（LKG）、真实 WebGPU Compute Shader `webgpu-compute-ibl-v1`（`8×8` 工作组）、故意欠采样与能量偏置的反例 `webgpu-compute-ibl-fast-bad-v1`（`2 spp` + `0.72×`）以及能力受限候选 `webgpu-subgroup-ibl-v1`。

## 2. RTX 4080 真机批量实测结果

- **WebGPU 校验错误**：`[]`（零错误）
- **端到端加速比**：WebGPU Compute 墙钟中位数 **`2.40 ms`** vs CPU LKG **`154.40 ms`**（提速 **`64.3×`**）；WebGPU 硬件 `timestamp-query` GPU 中位数 **`0.131 ms`**。

### 2.1 场景一：WebGPU 能力档案（`webgpuOptimal`）

| 候选 ID                          | 版本                 | 能力要求                       | 实测状态              | RMSE（vs CPU LKG） |      白炉误差 | 最大绝对差 |      墙钟耗时 | 决策              |
| -------------------------------- | -------------------- | ------------------------------ | --------------------- | -----------------: | ------------: | ---------: | ------------: | ----------------- |
| `cpu-ibl-baker-v1`（**LKG**）    | `p7-lkg`             | `[]`                           | `passed`              |                `0` |           `0` |        `0` |   `154.40 ms` | 通过（回退基线）  |
| **`webgpu-compute-ibl-v1`**      | `p8-compute-32spp`   | `webgpu, compute-shader`       | **`passed`**          |      **`2.68e-4`** | **`1.19e-7`** |  `0.00391` | **`2.40 ms`** | **当选（64.3×）** |
| `webgpu-compute-ibl-fast-bad-v1` | `p8-bad-2spp-biased` | `webgpu, compute-shader`       | `failed-correctness`  |           `0.3634` |      `0.2800` |   `3.1346` |     `3.20 ms` | 拒绝（超误差限）  |
| `webgpu-subgroup-ibl-v1`         | `p8-subgroups-exp`   | `+ subgroups-f16-experimental` | `rejected-capability` |                  — |             — |          — |             — | 拒绝（缺能力）    |

### 2.2 场景二与三：WebGL2 能力门控与自动回滚验证

| 场景账本               | 设备档案                                | 预期行为                                       | 实测结果                                                                                                                         | 离线重放 |
| ---------------------- | --------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `webgl2CapabilityGate` | WebGL2 (`ANGLE RTX 4080`)               | 拒绝全部 3 个 Compute 候选，无崩溃选中 CPU LKG | `selectedId = cpu-ibl-baker-v1`，`3` 项 `rejected-capability`，`rolledBack = false`                                              | 通过     |
| `rollbackToLkg`        | WebGPU（新候选运行时失败 + 反例超误差） | 确定性回滚至上一个通过验收的 LKG               | `selectedId = cpu-ibl-baker-v1`，`rolledBack = true`，`rolledBackFrom = [webgpu-compute-ibl-v1, webgpu-compute-ibl-fast-bad-v1]` | 通过     |

离线重放测试（[p8-capability-selection.test.mjs](../../tools/graphics/p8-capability-selection.test.mjs)）同时验证：篡改归档账本中的 `selectedId` 或放宽 `maxPrimaryError` 均会被 `replaySelectionLedger` 明确拒绝。

## 3. 复验与回退

```sh
pnpm test:p8-capability --replay docs/graphics/evidence/P8-capability-selection-nvidia.json
pnpm check:graphics
pnpm exec vitest run packages/renderer-core/tests/candidate-selector.contract.test.ts
# 真实硬件重采：
pnpm test:p8-capability
```

- **回退**：本项未改变既有生产渲染默认路径与 P6 轻量化核心包体；移除 `candidate-selector.ts`、`p8-probe.ts`、`test-p8-capability-selection.mjs` 与本文档即可完全回退。
- **限制与后续**：本次硬件实测覆盖 NVIDIA RTX 4080（WebGL2 + WebGPU），Intel / Apple / 移动真机（含 `URE-0009`）待后续跨设备矩阵补齐；后续新增任何渲染/计算候选（如 GPU 粒子、Compute GTAO、Naga AOT 着色器）均可直接接入本套 `SelectionLedger` 流水线。
