# `@ure/terrain` 性能微基准基线

测量命令：`pnpm exec vitest bench tests/performance/terrain.bench.ts --run`  
测试环境：Windows Node.js / Vitest 3.2.7（详见 [terrain.bench.ts](../../tests/performance/terrain.bench.ts)）

| 基准场景                                                      | 吞吐 (ops/sec) | 平均耗时 (mean) |  P99 耗时 | 说明                                             |
| ------------------------------------------------------------- | -------------: | --------------: | --------: | ------------------------------------------------ |
| `Terrain.raycast`（64×64 网格 2D DDA + 精确三角形求交）       |    **428,005** |   **0.0023 ms** | 0.0037 ms | 严格前向步进，命中首个三角形即早退               |
| `Terrain.update`（4×4 分块 LOD + 邻块约束 + 缝合 + 视锥剔除） |    **409,891** |   **0.0024 ms** | 0.0054 ms | 稳态命中 `(lod, stitchMask)` 网格缓存，零重建    |
| `Heightmap.getHeightAt` × 1,000 次精确重心查询                |      **6,148** |   **0.1627 ms** | 0.2651 ms | 单次查询仅 **0.16 μs**，与渲染网格对角线完全一致 |
