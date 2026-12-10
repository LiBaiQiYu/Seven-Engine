# Viewshed & AnimationStateMachine Performance Baseline (ADR-0013)

- **Benchmark Suite:** [viewshed.bench.ts](../../tests/performance/viewshed.bench.ts)
- **Runner:** Vitest Bench (`v3.2.7`, Windows / Node.js)
- **Date:** 2026-12-10

| Benchmark Case                                            | Throughput (ops/s) | Mean (ms) | p75 (ms) | p99 (ms) |    RME |
| --------------------------------------------------------- | -----------------: | --------: | -------: | -------: | -----: |
| `HeightmapViewshedSolver 64×64 (1 hero observer)`         |           2,627.25 |    0.3806 |   0.3634 |   0.7010 | ±1.11% |
| `HeightmapViewshedSolver 80×80 (1 hero + 3 wards)`        |             452.83 |    2.2083 |   2.2049 |   2.4392 | ±0.43% |
| `AnimationStateMachine.update (1,000 ticks steady state)` |          37,063.27 |    0.0270 |   0.0253 |   0.0517 | ±0.68% |

## Key Takeaways

- 单英雄 `64×64` 高地通视视域求解耗时 **`0.38 ms`**（占 60 FPS 帧预算 `16.6 ms` 仅 `2.3%`），且零堆对象分配。
- 满载 4 个观测者（1 英雄 + 3 守卫）的 `80×80` 高分辨率视域网格耗时 **`2.21 ms`**，在移动端若需支持 10+ 并发观测者可进一步降为 `64×64` 或以 30 Hz 节流更新（配合前端平滑插值保持 60 FPS 视觉顺滑）。
- `AnimationStateMachine.update` 单次调用仅 **`~27 ns`**（1,000 次稳定状态检查仅 `0.027 ms`），可无压力支撑数百单位同屏状态驱动。
