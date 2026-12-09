# ADR-0011: M7 WebGPU 后端原型、Worker 后台计算管线与移动端自适应优化架构

- **状态**: 已采纳 (Accepted)
- **日期**: 2026-12-09
- **关联文档**: [URE-TD-001 §19–§20 & §23 M7](../architecture/URE-TD-001.md)、[ADR-0001](./0001-math-conventions.md)、[ADR-0004](./0004-m1-rendering-and-subsystem-boundaries.md)

---

## 1. 背景与问题

截至 M6，URE 已构建完整的 WebGL2 实时渲染管线、物理引擎、骨骼动画、分块 LOD 地形、GPU 实例化粒子、KTX2/glTF 资产管线与调试剖析体系。在 M7 阶段需要验证四大架构前瞻性目标：

1. **多图形后端零侵入替换**：验证 `IRenderBackend` 抽象与 `RENDER_BACKEND_TOKEN` 能否在不修改 `ForwardRenderer` 或上层业务的情况下承载未来 **WebGPU** 后端，并妥善处理 `zero-to-one` 裁剪深度差异。
2. **后台 Worker 计算解耦**：验证地形网格生成等重 CPU 计算能否通过结构化输入/输出 + 零拷贝 `Transferable` 契约脱离主线程运行，且在无 Worker 环境（Node/Vitest 或旧设备）无缝回退。
3. **移动端动态分辨率闭环与压测**：让 `Engine` 运行时可无闪烁开关 `DynamicResolutionController`，并建立可复现的高负载场景/物理/粒子压力测试基线。
4. **WebGL2 Context Lost / Restored 实机自愈**：在浏览器环境中验证上下文丢失后所有 GPU 资源自动重建且零泄漏。

---

## 2. 架构决策

### 2.1 `@ure/renderer-webgpu` 独立后端包

- 新增包 `packages/renderer-webgpu`（`@ure/renderer-webgpu`），依赖白名单严格与 `@ure/renderer-webgl2` 一致：`['@ure/core', '@ure/renderer-core']`，零第三方运行时依赖。
- 声明 `clipDepth = 'zero-to-one'`（与 `@ure/math` `Matrix4.perspective(..., 'zero-to-one')` 原生匹配）。
- 内置纯 TypeScript Strict 最小 WebGPU 设备/管线/缓冲区结构契约（不强制引入第三方 `@webgpu/types` 运行时依赖），内置 WGSL 3D PBR / 阴影 / 调试线框着色器源码，完整实现 `IRenderBackend` 资源生命周期、`device.lost` 监听与 `WebGPUBackendModule`。
- 提供运行时能力探测 `probeWebGPUSupport()`，支持在浏览器中动态检测 `navigator.gpu` 并按需切换或回退至 WebGL2。

### 2.2 `@ure/core` 通用 Worker 计算池 (`WorkerComputePool`)

- 遵循 `URE-TD-001 §20.2`，不为所有子系统盲目拆分 Worker，而是在 `@ure/core` 中提供极简平台无关契约：
  - `IWorkerTransport`：`postTask(request, transferables?)` + 异步回执。
  - `InlineWorkerTransport`：零延迟同进程确定性执行器（用于 Node/Vitest 确定性测试与受限环境自动降级）。
  - `BrowserWorkerTransport`：封装标准浏览器 `Worker`，支持 `ArrayBuffer` 零拷贝 `Transferable` 转移。
  - `WorkerComputePool`：多 Worker 轮询调度、超时/错误处理与统一 `dispose()`。
- 在 `@ure/terrain` 中提供纯数据输入/输出的 `buildTerrainChunkJob`（接收高度数组与 LOD 掩码，返回可 Transferable 转移的 `Float32Array` 顶点与 `Uint16Array`/`Uint32Array` 索引），实现与主线程**逐位一致**的后台地形块构建。

### 2.3 运行时动态分辨率闭环与 Context Lost 诊断

- 在 `DisplayController` 与 `Engine` 中开放运行时 `setDynamicResolutionEnabled(enabled)`，通过 `DynamicResolutionController` 的 EMA 平滑、滞回死区（`1.15×` 降档 / `0.80×` 升档）与冷却帧防抖，彻底替代业务侧硬编码调参。
- 在 `WebGL2Backend` 保留并强化 `simulateContextLostForTest` / `WEBGL_lose_context` 扩展诊断能力，供 Playground 一键演练完整上下文丢失与自动恢复。

---

## 3. 依赖与边界影响

| Package                        | 允许依赖                          | 平台边界                                                         |
| ------------------------------ | --------------------------------- | ---------------------------------------------------------------- |
| `@ure/renderer-webgpu`         | `[@ure/core, @ure/renderer-core]` | 仅封装 WebGPU 底层 API，通过 `RENDER_BACKEND_TOKEN` 暴露         |
| `@ure/core` (`worker-pool.ts`) | `[]`                              | 零 DOM/WebGL 泄漏，通过结构化 `WorkerLike` 接口兼容浏览器与 Node |
