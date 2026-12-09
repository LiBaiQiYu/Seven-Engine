# `@ure/animation` 性能微基准基线

测量命令：`pnpm exec vitest bench tests/performance/animation.bench.ts --run`  
测试环境：Windows Node.js / Vitest 3.2.7（详见 [animation.bench.ts](../../tests/performance/animation.bench.ts)）

| 基准场景                                                          | 吞吐 (ops/sec) | 平均耗时 (mean) |  P99 耗时 | 说明                                                         |
| ----------------------------------------------------------------- | -------------: | --------------: | --------: | ------------------------------------------------------------ |
| `AnimationPlayer.update`（32 骨骼 · 双 Clip 实时混合 + 蒙皮矩阵） |     **77,187** |   **0.0130 ms** | 0.0185 ms | 零堆分配；100 个同屏混合角色仅需 ~1.3 ms                     |
| `CpuSkinner.skin`（1,000 顶点 × 32 骨骼，位置 + 法线）            |     **24,526** |   **0.0408 ms** | 0.0556 ms | 4 权重线性混合蒙皮（LBS），适合超 48 骨回退与 CPU 精确包围盒 |

## 架构要点

- 关键帧采样采用游标缓存（顺序播放 $O(1)$）+ 二分查找（随机跳转 $O(\log k)$）。
- 骨骼树按预计算拓扑序线性遍历，避免递归栈开销与临时 `Matrix4` 对象分配。
- WebGL2 GPU 蒙皮直接上传 `SkeletonInstance.skinMatrices`（`Float32Array`，48 骨骼上限严格小于 WebGL2 256-vec4 顶点 uniform 最低规格），实现零 CPU 顶点拷贝与实时动态阴影。
