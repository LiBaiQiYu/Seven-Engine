# ADR-0014: 场景背景抓帧、可采样深度与通用透镜式光学折射管线（阶段 A）

- **Status:** Accepted
- **Date:** 2026-12-10
- **Related Docs:** [URE-TD-001](../architecture/URE-TD-001.md) (§9.4–§9.5, §19.1, §24), [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md), [ADR-0009](./0009-particles-instancing-and-advanced-postprocess.md), [ADR-0013](./0013-animation-fsm-terrain-los-and-world-overlay-mask.md)

---

## Context

在实时 3D 游戏与交互可视化中，「光学隐身角色、玻璃透镜、水体折射、防护力场」等效果都依赖一项通用的底层渲染能力：**在绘制不透明场景与天空之后，对当前屏幕颜色与深度做只读快照，并在后续 Pass 中基于表面法线与折射率（IOR）采样背景颜色**。

原有管线存在三处限制：

1. WebGL2 规范禁止对当前绑定 FBO 的颜色/深度附件同时进行读写（FBO Feedback Loop），因此缺少一份与主离屏目标 `sceneTarget` 完全解耦的只读背景快照目标 `sceneCopyTarget`。
2. `Material` 尚无基于物理的透射/折射描述参数（`transmission`、`ior`、`refractionThickness`、`chromaticDispersion`、`fresnelRim`）。
3. 对于带骨骼蒙皮的复杂 3D 角色（如 `pixel-character.glb`），若直接以常规透明方式绘制，手臂、躯干与双腿的内部遮挡面会发生多层透明重影穿帮，必须通过 **Depth Pre-Pass + 表面着色** 严格锁定最外层表面深度。

---

## Decision

1. **零 Feedback Loop 的按需快照原语（`IRenderBackend.copyFramebuffer`）**：
   - 在 `FramebufferDesc` 新增可选 `depthTexture?: boolean`，允许离屏目标使用可采样 `DEPTH_COMPONENT24` 纹理替代不可采样 `Renderbuffer`。
   - 在 `IRenderBackend` 新增 `copyFramebuffer(source, destination, options?: { color?: boolean; depth?: boolean })`：
     - WebGL2 后端使用 GPU 原生 `gl.blitFramebuffer`（零 CPU 介入），将 `sceneTarget` 的线性 HDR 颜色与深度拷贝至完全独立的 `sceneCopyTarget`。
     - WebGPU 后端使用 `copyTextureToTexture` 实现同等契约。
     - `ForwardRenderer` 仅在本帧 `queue.refractionItems.length > 0` 且折射质量不为 `'fallback'` 时按需分配并拷贝快照；**无折射物体时零额外显存、零 Blit 开销**。
2. **通用折射材质属性与独立 `RefractionRenderPass`**：
   - 在 `RenderPipelineState` 新增可选 `colorWrite?: boolean`（默认 `true`），用于无侵入地驱动 Depth Pre-Pass。
   - 在 `Material` 新增通用折射参数：`transmission`（`0..1`）、`ior`（`1.0..2.4`）、`refractionThickness`、`chromaticDispersion`、`fresnelRimColor`、`fresnelRimIntensity`、`fresnelPower`、`refractionTint`、`refractionDepthPrePass`（默认 `true`）。凡 `transmission > 0.001` 的物体自动进入 `RenderQueue.refractionItems`。
   - 新增 `RefractionRenderPass`（位于 `SkyRenderPass` 之后、`TransparentRenderPass` 之前）：
     - 先执行 `copyFramebuffer` 抓取只读背景色与背景深度；
     - 对每个折射物体先执行 `colorWrite: false, depthWrite: true` 的 **Depth Pre-Pass**（完整支持骨骼蒙皮 `u_jointMatrices`），再执行 `depthCompare: 'lequal', depthWrite: false` 的 **Refraction Shading Pass**，彻底消除骨骼模型自身叠层重影。
   - WebGL2 `REFRACTION_FRAGMENT_SHADER` 在线性 HDR 空间直接完成视图空间法线 Snell 折射偏移、前景深度防污染校验（偏移目标若被前景遮挡则安全回退至原 `screenUV`）、三通道微色散（`quality` 档位）、菲涅尔掠射边缘高光与太阳高光反射，无缝汇入后续 `Bloom -> ACES -> FXAA` 后处理管线。
3. **移动端三档自适应降级（`QualityProfile` 联动）**：
   - `quality`（`full`）：全分辨率颜色+深度拷贝 + 前景深度保护 + R/G/B 三通道色散。
   - `balanced`（`half`）：半分辨率颜色拷贝 + 单通道轻量折射（节省显存带宽与纹理采样）。
   - `performance`（`fallback`）：跳过 FBO 拷贝，零额外带宽降级为菲涅尔边缘半透光学轮廓。

---

## Consequences

### Positive

- 任何 PBR 网格或骨骼蒙皮角色只需动态调整 `material.transmission`（例如 `0 -> 0.92`），即可实现丝滑的光学隐身/显形过渡，且自动保留高地阴影与视野迷雾的正确折射色彩。
- 为阶段 B（黑洞引力透镜 `DistortionRenderPass`）与后续水面折射、护盾力场、软粒子奠定了完全复用的背景色/深度快照底座。

### Trade-offs & Follow-ups

- 当帧内存在折射物体时，额外增加 1 次全屏或半屏 `blitFramebuffer` 拷贝与 1 次轻量 Depth Pre-Pass；对非折射帧零开销。
- 折射物体默认不写入 `OpaqueRenderPass` 队列，因此在隐身状态下自动不产生实心方向光阴影（符合光学隐身直觉）；阶段 B 将在此底座上扩展半分辨率 `DistortionRenderPass` 与物理 `SingularityField`。
