# Seven Engine — 全维度性能审计与引擎缺陷整改计划

> **状态:** Active（Phase A/B 完成，D3 并发推进，D8/D4/@ure/audio 本轮已完成交付）  
> **关联 ADR:** [ADR-0148](../adr/0148-polar-viewshed-fast-path-and-audio-runtime-alloc-elimination.md) · [ADR-0147](../adr/0147-webgl2-scene-ubo-and-texture-state-caching.md) · [ADR-0146](../adr/0146-webgpu-single-encoder-and-dynamic-uniform-ring.md) · [ADR-0145](../adr/0145-render-queue-material-sorting-and-per-cascade-shadow-culling.md) · [ADR-0144](../adr/0144-complete-async-pipeline-prewarm.md) · [ADR-0140](../adr/0140-governance-convergence-and-tier0.md)  
> **基线日期:** 2026-12-31

## 1. 全维度性能审计基线

### 1.1 引擎核心微基准（`pnpm bench` 实测基线）

| 基准项                                                               | 吞吐 / 均值                            | 备注                                              |
| -------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------- |
| `Matrix4.multiplyMatrices`                                           | 9.21M ops/s                            | 数学库热路径充裕                                  |
| `Frustum.intersectsAABB`                                             | 8.07M ops/s (`0.0001 ms`)              | 可安全用于逐级联阴影视锥剔除                      |
| `Scene` 1,000 nodes transform + frustum cull                         | 14,342/s (`0.070 ms`)                  | 场景图健康                                        |
| `ECS` 1,000 entities 3-comp `forEach3`                               | 37,768/s (`0.026 ms`)                  | ECS 健康                                          |
| `Particles` 4,000 SoA update + pack                                  | 1,515/s (`0.660 ms`)                   | 粒子更新健康                                      |
| `HeightmapViewshedSolver` 128×128 Polar (84 trees, 1 hero + 3 wards) | 681/s (`1.468 ms` mean, `3.96 ms` p99) | **引擎最慢 CPU 热点（D8，本轮已优化）**           |
| `Physics` 120 bodies active (`allowSleep=false`)                     | 787/s (`1.27 ms`)                      | 对比 `natural-sleep` 27,165/s (`0.037 ms`, 34.5×) |

### 1.2 渲染管线与运行时审计态势

- **`@ure/renderer-core`（D1 / E4）**：已通过 [ADR-0145](../adr/0145-render-queue-material-sorting-and-per-cascade-shadow-culling.md) 完成逐级联/局部光阴影视锥剔除、管线与材质分组排序及零分配 draw command 复用（6/6 通过）。
- **`@ure/renderer-webgpu`（D2 / D5 / E1–E2）**：已通过 [ADR-0146](../adr/0146-webgpu-single-encoder-and-dynamic-uniform-ring.md) 完成单编码器与动态 Uniform Ring。
- **`@ure/renderer-webgl2`（D3 / E5）**：已通过 [ADR-0147](../adr/0147-webgl2-scene-ubo-and-texture-state-caching.md) 落地 `gl-scene-ubo.ts` 与 `gl-texture-cache.ts`。
- **`@ure/terrain`（D8）**：`PolarViewshedWorkspace` 与 `HeightmapViewshedSolver` 零分配快速路径已通过 [ADR-0148](../adr/0148-polar-viewshed-fast-path-and-audio-runtime-alloc-elimination.md) 落地。
- **`@ure/audio` 与 `apps/seven-world`（D4）**：`AudioSystem` 构造期复用 `triggerCtx` 与混响脏检查；Seven World 音频桥接零 GC、硬件感知 BGM 采样率（22.05 / 24 kHz，降 25–33% PCM 内存）与 `snapshot-builder.ts` 技能缓存 + O(N) 草丛隐身查询。

---

## 2. 已核实引擎不足与缺陷清单（D1–D10）

| ID  | 优先级 | 归属包 / 模块                        | 问题描述                                                                                                                                                      | 状态 / 阶段              |
| --- | ------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| D1  | **P0** | `@ure/renderer-core`                 | 缺失 CSM 逐级联与局部光 shadow tile 视锥剔除、不透明队列未按材质分组、逐 draw 命令对象分配（E4）                                                              | **已完成（ADR-0145）**   |
| D2  | **P0** | `@ure/renderer-webgpu`               | 单帧 5–6 次 `queue.submit()`，阴影/主场景/后处理未共享同一 `GPUCommandEncoder`（E2）                                                                          | **已完成（ADR-0146）**   |
| D3  | **P0** | `@ure/renderer-webgl2`               | 逐 draw 重复上传帧不变 uniform 与冗余 `activeTexture` / `bindTexture` 调用（E5）                                                                              | **已完成（ADR-0147）**   |
| D4  | **P0** | `@ure/audio` + `apps/seven-world`    | `AudioSystem` 临时 `triggerCtx`/闭包与冗余 `setReverbPreset`；音频桥接每帧 GC、32 kHz BGM 内存偏高、`snapshot-builder` 技能规格/摘要重复计算与 O(N²) 草丛查询 | **本轮完成（ADR-0148）** |
| D5  | P1     | `@ure/renderer-webgpu`               | `MeshPass` 单一 BindGroup 槽位游标导致重建 -> 拆分 Set 0/1/2（E1）                                                                                            | **已完成（ADR-0146）**   |
| D6  | P1     | `@ure/renderer-webgpu`               | `wgsl-pbr-ext.ts`（`charlieD` / `evalIridescenceTint` / `evaluateRectAreaLight`）为零引用死代码，存在双后端着色器漂移（E8）                                   | Phase E                  |
| D7  | P1     | `packages/*`                         | `pnpm check:arch` 报告 63 处 `[FileSize]` 告警，多处核心文件逼近 445–450 行硬上限，且 `static-batch.ts` 未自动接入 `ForwardRenderer`（E6）                    | Phase E                  |
| D8  | **P1** | `@ure/terrain`                       | `HeightmapViewshedSolver` 128×128 极坐标视野 `1.468 ms` mean / `3.96 ms` p99 热点                                                                             | **本轮完成（ADR-0148）** |
| D9  | P2     | `tools/render-seven-world-music.mjs` | Node 24 ESM 下因 `packages/math/dist/index.js` 无后缀相对导入（`./scalar`）导致工具脚本无法直接运行                                                           | Phase F                  |
| D10 | P2     | `@ure/graphics`                      | 门面层缺少统一 `detectQualityTier()`、`createDrsController()`、`prewarmScene()` 原语（E9）                                                                    | Phase F                  |

---

## 3. 验收 KPI 与回滚策略

- **KPI**：
  1. `HeightmapViewshedSolver` 128×128 Polar 较基线 `1.468 ms` mean / `3.96 ms` p99 大幅加速，且 `fastAtan2Positive` 全象限误差 `< 1.5e-5 rad`、输出完全确定。
  2. `@ure/audio` `playOneShot` / `triggerEvent` 零 `triggerCtx` / 闭包分配；稳态帧零冗余 `setReverbPreset` 调用。
  3. Seven World BGM PCM 内存从 `131.4 MB` 降至 `~96 MB`（默认 24 kHz）或 `~88 MB`（低配 22.05 kHz），音频桥接热路径零 `Map`/`Set` 分配，仿真确定性哈希 100% 不变。
- **回滚策略**：`@ure/terrain`、`@ure/audio` 与 `apps/seven-world` 三项优化完全解耦，可独立验证与回退。
