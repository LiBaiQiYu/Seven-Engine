# `@ure/particles` 性能微基准基线

测量命令：`pnpm exec vitest bench tests/performance/particles.bench.ts --run`  
测试环境：Windows Node.js / Vitest 3.2.7（详见 [particles.bench.ts](../../tests/performance/particles.bench.ts)）

| 基准场景                                                              | 吞吐 (ops/sec) | 平均耗时 (mean) |  P99 耗时 | 说明                                             |
| --------------------------------------------------------------------- | -------------: | --------------: | --------: | ------------------------------------------------ |
| `ParticleEmitter.update`（1,000 碰撞粒子 + 曲线 + 序列帧 + GPU 打包） |     **10,787** |   **0.0927 ms** | 0.1257 ms | 零 GC 堆分配；Swap-and-Pop 紧致淘汰              |
| `ParticleEmitter.update`（4,000 碰撞粒子 + 曲线 + 序列帧 + GPU 打包） |      **2,703** |   **0.3699 ms** | 0.4935 ms | 精确线性扩展（3.99x），单帧 60Hz 预算占比仅 2.2% |
