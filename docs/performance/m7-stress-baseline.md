# M7 压力测试与移动端性能微基准基线

测试命令：`pnpm vitest bench --run tests/performance/m7-stress.bench.ts`
测试脚本：[m7-stress.bench.ts](../../tests/performance/m7-stress.bench.ts)

---

## 实测基线数据（Node.js v22 / Vitest Bench）

| 压测项                                      | 吞吐 (ops/sec) |     Mean (ms) |  P99 (ms) | 占 60 FPS 帧预算 (16.67ms) |
| ------------------------------------------- | -------------: | ------------: | --------: | -------------------------: |
| Scene Graph：1,000 节点矩阵传播 + 视锥剔除  |      23,567.91 | **0.0424 ms** | 0.0619 ms |                      0.25% |
| Physics：120 动态刚体固定步长步进 (`1/60s`) |      68,246.87 | **0.0147 ms** | 0.0210 ms |                      0.09% |
| Particles：4,000 活跃粒子 SoA 模拟与打包    |       2,651.98 | **0.3771 ms** | 0.7271 ms |                      2.26% |
| Worker Job：16×16 缝合地形块 Mesh 生成      |       5,039.44 | **0.1984 ms** | 0.3439 ms |                      1.19% |

## 关键优化结论

1. **零 GC 热路径收益显著**：4,000 活跃粒子全量 CPU SoA 更新 + 12-float GPU Instance 打包仅耗时 `0.38 ms`，稳居移动端 60 FPS 帧预算（16.67ms）2.3% 以内。
2. **休眠岛与广相剪枝生效**：120 动态刚体堆叠稳定后凭借物理休眠机制回落至 `0.015 ms/step`（活跃碰撞期见 [physics-baseline.md](./physics-baseline.md)）。
3. **后台 Worker 块构建极快**：单个带 2×2 边缝防裂缝的 16×16 地形块构建仅 `0.20 ms`，配合 `WorkerComputePool` 的 `Transferable` 零拷贝传输可平滑流式加载大型地形而不阻塞主线程渲染。
4. **移动端自适应分辨率闭环**：`Engine.setDynamicResolutionEnabled(true)` 配合 `QualityProfile.maxDpr`（Performance `1.5x` / Balanced `2.0x`）与 EMA 滞回防抖，有效避免高 DPR 移动设备像素填充率过载。
