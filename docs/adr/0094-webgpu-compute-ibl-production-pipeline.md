# ADR-0094 · 生产级 WebGPU Compute IBL 烘焙与能力门控自动接入

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** Seven Graphics P9（`URE-0036`）：`@ure/renderer-webgpu` Compute IBL 烘焙器、`GpuDeviceLike` 可选 Compute 接口扩展与 `apps/examples/ibl-probe` HDR 实景升级
- **关联** [ADR-0091](0091-lightweight-core-graphics-path.md)、[ADR-0092](0092-hdr-cubemap-ibl-and-multiscatter.md)、[ADR-0093](0093-capability-selection-and-replayable-optimization.md)、[P9 实测报告](../graphics/P9-compute-ibl.md)

## Context

P7（ADR-0092）落地了确定性 CPU HDR IBL 烘焙器（`bakeHdrEnvironment`），P8（ADR-0093）在探针中实测证实 WebGPU Compute Shader GGX 预过滤相对 CPU 提速 `64.3×`（`2.40 ms` vs `154.4 ms`）。同时，参考探针应用 `apps/examples/ibl-probe` 的 `hdr` 能力行此前仍为 🔴 缺失，未接入真实 HDR 立方体多次散射 IBL。

## Decision

1. **在 `@ure/renderer-webgpu` 扩展零依赖可选 Compute 类型契约**：
   - 在 [gpu-types.ts](../../packages/renderer-webgpu/src/gpu-types.ts) 增加 `GPU_BUFFER_USAGE.STORAGE`、`GpuComputePassEncoderLike` 与可选 `createComputePipeline` / `createComputePipelineAsync` / `beginComputePass` / `onSubmittedWorkDone`，保持对既有 mock 与浏览器 `GPUDevice` 100% 向后兼容。
   - 在 `WebGPUBackend` 暴露只读 `getDevice(): GpuDeviceLike | null`（设备丢失时返回 `null`）。
2. **新增 100% Tree-Shakeable 生产级 Compute IBL 烘焙器**：
   - [wgsl-compute-ibl.ts](../../packages/renderer-webgpu/src/wgsl-compute-ibl.ts) 提供 `WGSL_COMPUTE_IBL_PREFILTER`（`@compute @workgroup_size(8, 8, 1)`，与 CPU `bakeHdrEnvironment` 保持同一立方体面方向、Hammersley 序列与双线性等距采样约定）与 `WGSL_COMPUTE_BRDF_LUT`（G003/G010 高度相关 Smith GGX split-sum BRDF LUT）。
   - [compute-ibl-baker.ts](../../packages/renderer-webgpu/src/compute-ibl-baker.ts) 提供 `bakeHdrEnvironmentWebGPU`（输出与 P7 完全一致的 `BakedHdrEnvironment`，天然支持设备丢失自动重建）与接入 P8 `selectBestCandidate` 的 `bakeHdrEnvironmentAuto`：WebGPU 支持 Compute 时自动走 GPU Compute，WebGL2 自动经 `rejected-capability` 走 CPU LKG，WebGPU 运行时失败自动回滚 CPU LKG 并记录完整 `SelectionLedger`。
   - `WebGPUCoreBackend` 与 `WebGPUBackend` 内部不导入该模块，保证 P6 轻量化核心包体零增量。
3. **升级 `apps/examples/ibl-probe` 接入真实 HDR 立方体 IBL**：
   - 初始化时调用 `bakeHdrEnvironmentAuto` 烘焙 `128×128 × 6 面 × 6 Mip` Studio HDR 立方体与 `64×64` BRDF LUT，绑定至 `renderer.environment.ambient` 并开启 `multiScatterEnabled = true`。
   - 能力面板 `hdr` 与 `env` 行均升级为 **🟢 原生**（参考 7 项由 `🟢2 🟡2 🔴3` 升级为 `🟢4 🟡1 🔴2`），并支持点击 `hdr` 行一键在 HDR 立方体与解析半球回退之间实时对照。

## Consequences

- **收益**：应用无需重复编写后端分支即可获得 WebGPU Compute IBL 加速与 WebGL2/异常自动回滚；`ibl-probe` 金属反射正式呈现 HDR 实景；P6 核心包体零渗漏。
- **代价**：`bakeHdrEnvironmentWebGPU` 为兼容 `ResourceTracker` 设备丢失重建契约仍需一次 `mapAsync` 读回打包 `rgba16f`；后续如需全 GPU 零读回实时动态重烘（如每帧更新的动态天空盒），可在后续阶段增加直接写入 `rgba16float` storage/render texture 的零读回路径。
- **回退**：移除 `wgsl-compute-ibl.ts`、`compute-ibl-baker.ts` 与 `ibl-probe` 中的 `bakeHdrEnvironmentAuto` 调用即可完全回退至 P7 CPU 烘焙或解析 IBL。
