# `@ure/ecs` 与 `HeightfieldCollider` 性能微基准基线

测试命令：`pnpm vitest bench --run tests/performance/ecs.bench.ts`
测试脚本：[ecs.bench.ts](../../tests/performance/ecs.bench.ts)

---

## 实测基线数据（Node.js v22 / Vitest Bench）

| 压测项                                                            | 吞吐 (ops/sec) |     Mean (ms) |  P99 (ms) | 占 60 FPS 帧预算 (16.67ms) |
| ----------------------------------------------------------------- | -------------: | ------------: | --------: | -------------------------: |
| ECS：1,000 实体三组件稀疏集查询 (`forEach3`)                      |      75,158.93 | **0.0133 ms** | 0.0172 ms |                  **0.08%** |
| Physics：65×65 `HeightfieldCollider` 上 50 动态球体步进 (`1/60s`) |       6,324.91 | **0.1581 ms** | 0.5645 ms |                  **0.95%** |

## 工程结论

- 稀疏集最小池驱动遍历可在每帧不到 `0.02 ms` 内扫完千级单位/技能/Buff 实体，留出超过 99% 的 CPU 预算给上层游戏 AI、寻路与视野计算。
- `HeightfieldCollider` 借助紧致 AABB 裁剪与 `O(1)` 网格定位，65×65 高精度起伏山地承载 50 个动态球体滚落每步仅 `0.158 ms`，完全适配移动端 60 FPS MOBA/ARPG 地图负载。
