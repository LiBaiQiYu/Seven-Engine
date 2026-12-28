# P9 · 生产级 WebGPU Compute IBL 接入与 `ibl-probe` HDR 实景升级（URE-0036 / ADR-0094）

### URE-0036 · 生产级 WebGPU Compute IBL 烘焙器与 `ibl-probe` HDR 立方体升级

- **日期 / 任务**：2026-12-17 · `URE-0036` · 基线 `6fc6dc6`（P0–P8 全阶段闭环 + RTX 4080 跨厂商归档）
- **关联决策**：[ADR-0094](../adr/0094-webgpu-compute-ibl-production-pipeline.md) · [ADR-0093](../adr/0093-capability-selection-and-replayable-optimization.md) · [ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md)
- **硬件与环境**：NVIDIA GeForce RTX 4080（WebGL2 `ANGLE D3D11` / WebGPU `nvidia`）

## 1. 交付范围

1. **生产级 Compute IBL 烘焙器（`@ure/renderer-webgpu`）**：
   - [gpu-types.ts](../../packages/renderer-webgpu/src/gpu-types.ts)：补齐 `GPU_BUFFER_USAGE.STORAGE`、`GpuComputePassEncoderLike` 与可选 Compute 管线/通道方法；`WebGPUBackend.getDevice()` 提供只读设备访问。
   - [wgsl-compute-ibl.ts](../../packages/renderer-webgpu/src/wgsl-compute-ibl.ts) + [compute-ibl-baker.ts](../../packages/renderer-webgpu/src/compute-ibl-baker.ts)：提供 `bakeHdrEnvironmentWebGPU`（`cs_prefilter` + `cs_brdf_lut`）与接入 P8 `SelectionLedger` 的 `bakeHdrEnvironmentAuto`（WebGPU 走 GPU Compute、WebGL2 能力门控走 CPU LKG、运行时失败自动回滚 CPU LKG）。
   - 契约测试：[compute-ibl-baker.contract.test.ts](../../packages/renderer-webgpu/tests/compute-ibl-baker.contract.test.ts)（3/3 通过）。
2. **`apps/examples/ibl-probe` 实景 HDR IBL 升级**：
   - [main.ts](../../apps/examples/ibl-probe/src/main.ts) 与 [probe-panel.ts](../../apps/examples/ibl-probe/src/probe-panel.ts) 接入 `bakeHdrEnvironmentAuto`（`128×128 × 6 面 × 6 Mip` Studio HDR + `64×64` BRDF LUT + Fdez-Agüera 多次散射），`hdr` 与 `env` 行均由 🔴/🟡 升级为 **🟢 原生**（参考 7 项整体升级为 `🟢 4 原生 · 🟡 1 近似 · 🔴 2 缺失`），支持一键在 HDR 立方体与解析回退之间切换对照。

## 2. RTX 4080 真机验收结果

| 验收项                                      | 命令                                                                      | 实测结果                                                                                                                   | 结论 |
| ------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---- |
| `ibl-probe` 生产构建                        | `pnpm demo:ibl:build`                                                     | `tsc --noEmit && vite build` `931 ms` 零错误                                                                               | 通过 |
| `ibl-probe` 双后端桌面回归（`1414×800`）    | `pnpm test:ibl`                                                           | WebGL2 + WebGPU（Compute HDR IBL）+ 回退全通过；`hdr`/`env` 🟢 原生、`hdrEnv` 切换生效；帧间隔中位 `6.3 ms` / P95 `6.4 ms` | 通过 |
| `ibl-probe` 双后端紧凑视口回归（`534×800`） | `pnpm test:ibl`                                                           | WebGL2 + WebGPU + 回退全通过；帧间隔中位 `6.2–6.3 ms` / P95 `6.3–6.4 ms`                                                   | 通过 |
| Compute IBL 能力门控与回滚契约              | `vitest run compute-ibl-baker.contract.test.ts`                           | 3/3 通过（WGSL 校验、WebGL2 能力门控、WebGPU 异常自动回滚 LKG）                                                            | 通过 |
| 工程与图形全量门禁                          | `check:plan`、`check:graphics`、`check:arch`、`typecheck`、`lint`、`test` | 全绿，P6 Core 包体零渗漏                                                                                                   | 通过 |

## 3. 回退与下一步

- **回退**：移除 `wgsl-compute-ibl.ts`、`compute-ibl-baker.ts` 与 `ibl-probe` 中的 `bakeHdrEnvironmentAuto` 接入即可无损回退。
- **下一步**：可推进 **P10（通用 Compute Pass 基础设施 / GPU 粒子或 Compute GTAO）**，或推进 **路线 C（BC7/ASTC/ETC2 压缩纹理、天空盒地面投影与可插拔材质注入点）** / **路线 B（官网刷新至 P0–P9 与独立包发布）**。
