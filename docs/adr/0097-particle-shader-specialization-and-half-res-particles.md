# ADR-0097: 粒子着色器管线特化与双后端半分辨率透明粒子通道

- **Status:** Accepted
- **Date:** 2026-12-18
- **关联**：[ADR-0024](./0024-nextgen-particles-ribbons-and-elemental-vfx.md)、[ADR-0057](./0057-webgpu-particle-fx.md)

## 背景

在重度透明叠加场景（如太阳日冕、体积雾、大面积发光粒子云，像素重绘率 `100×–400×`）下，原有双后端粒子渲染存在两类结构性填充率开销：

1. **Uber-Shader 寄存器与 `discard` 开销**：WebGPU `fs_billboard` 与 WebGL2 `BILLBOARD_FX_FRAGMENT_SHADER` 将 `standard` 贴图粒子与双 FBM 火焰、烟雾、冰晶、电弧及软粒子深度采样全部耦合在单一入口函数中，且对所有粒子执行 `if (alpha < 0.004) discard;`。即便全场景仅绘制 `standard` 贴图粒子，GPU 仍按最重分支分配 VGPR 寄存器并放弃无 `discard` 硬件优化，压低高 Overdraw 下的并发占用率。
2. **大面积低频透明粒子的全分辨率填充浪费**：日冕光晕、柔光雾团等低频透明批次覆盖大半屏幕，但在 `rgba16float` HDR 目标上以全分辨率（甚至 `2×` DPR）逐像素重绘并无视觉收益，成为显存带宽主瓶颈。

## 决策

1. **双后端轻量 `standard` 粒子着色器特化（零 API 侵入、自动路由）**
   - 当 `InstancedBillboardBatch` 满足 `(shadingMode ?? 'standard') === 'standard'`、`blendMode !== 'premultiplied'` 且未启用软粒子深度淡出（`softFadeDistance <= 0.001` 或无深度副本）时：
     - **WebGPU**：在 [wgsl-billboard.ts](../../packages/renderer-webgpu/src/wgsl-billboard.ts) 中拆分极简入口 `fs_billboard_standard_hdr`（HDR 直出，零分支/零 `discard`/零深度绑定）与 `fs_billboard_standard`（直出交换链时带 `encode()`），由 [billboard-pass.ts](../../packages/renderer-webgpu/src/billboard-pass.ts) 按管线键自动选择并省略 binding 3。
     - **WebGL2**：在 [particle-fx-shader.ts](../../packages/renderer-webgl2/src/particle-fx-shader.ts) 中新增 `BILLBOARD_STANDARD_FRAGMENT_SHADER`，由 [gl-billboards.ts](../../packages/renderer-webgl2/src/gl-billboards.ts) 延迟编译并在满足条件时自动切换（失败时无缝回退至完整程序）。
   - 程序化粒子（`fire` / `smoke` / `spark` / `frost` / `electric`）、`premultiplied` 双混合与软粒子继续沿用完整着色器，保持行为 100% 向后兼容。

2. **公共契约扩展 `InstancedBillboardBatch.halfRes?: boolean`**
   - 在 `@ure/renderer-core` 的 [handles.ts](../../packages/renderer-core/src/handles.ts) 为 `InstancedBillboardBatch` 增加可选布尔字段 `halfRes`（默认 `false`），不改变 `IRenderBackend` 方法签名。
   - **WebGPU（[half-res-particles.ts](../../packages/renderer-webgpu/src/half-res-particles.ts)）**：
     - 维护持久化 `halfW × halfH` 的 `rgba16float` 颜色目标与 `depth24plus` 深度目标；
     - 在同一 `GPUCommandEncoder` 内每帧首次遇到 `halfRes` 批次时，执行一次 `2×2` 保守最小深度下采样（`fs_depth_down`），确保前景不透明几何体（如恒星本体）轮廓零渗漏；
     - 在半分辨率目标内完成粒子绘制（填充率直降 **75%**），随后切回主 Pass 通过双线性全屏三角形（`fs_halfres_composite`）按精确加性（`ONE, ONE`）或透射率守恒 Porter-Duff（`ONE, SRC_ALPHA`）合成回主画面。
   - **WebGL2（[gl-half-res-particles.ts](../../packages/renderer-webgl2/src/gl-half-res-particles.ts)）**：
     - 当主目标为非 MSAA 帧缓冲（如 `sceneTarget`）时，通过硬件 `gl.blitFramebuffer(..., DEPTH_BUFFER_BIT, NEAREST)` 将深度拷贝至持久半分辨率 FBO（`RGBA16F` / 回退 `RGBA8` + `DEPTH_COMPONENT24`），在 1/2 分辨率下绘制并双线性全屏合成回主 FBO；若主目标为默认画布（可能含 MSAA）或尺寸不足 `4×4`，自动安全回退全分辨率。

## 后果

- **收益**：重度 Overdraw 的低频透明粒子填充率直降 75%，标准贴图粒子彻底摆脱 Uber-Shader 寄存器污染；零新增 `IRenderBackend` 方法，旧消费者与既有 Mock 测试完全无感兼容。
- **权衡**：`halfRes: true` 适用于低频柔光、日冕、烟雾与雾团，不应用于高频细锐火花或像素级锐利贴花；在双端分别增加一份可按需延迟创建的半分辨率缓冲（`1/4` 主目标显存），随 `dispose()` 统一释放。
