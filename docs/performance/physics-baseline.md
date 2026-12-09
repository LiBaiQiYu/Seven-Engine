# `@ure/physics` 性能微基准基线（Physics Baseline）

- **测试日期**：2026-12-09
- **运行环境**：Node.js v24.14.1 / Vitest Bench 3.2.7（Windows x64）
- **测试场景**：80 个**全部强制活跃不休眠**（`allowSleep: false`）的 3D 球体/旋转方块刚体在地面碰撞、6 次 Projected Gauss-Seidel 迭代（含角冲量、3D 正交双切向库仑摩擦与单流形位置稳定）
- **复现命令**：`pnpm exec vitest bench --run tests/performance/physics.bench.ts`

---

| 粗阶段实现                        | 吞吐量（steps/sec） | 单步平均耗时（ms） | p99（ms） |    RME | 占 60FPS 预算（16.67ms） |
| --------------------------------- | ------------------: | -----------------: | --------: | -----: | -----------------------: |
| `SweepAndPruneBroadPhase`（默认） |            3,423.07 |         **0.2921** |    0.5538 | ±0.95% |                **1.75%** |
| `SpatialHashBroadPhase`（可互换） |            2,931.12 |         **0.3412** |    0.8561 | ±1.84% |                **2.05%** |
