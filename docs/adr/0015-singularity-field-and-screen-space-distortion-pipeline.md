# ADR-0015: 物理奇点引力场、粒子力场采样与半分辨率屏幕空间光学扭曲管线（阶段 B）

- **Status:** Accepted
- **Date:** 2026-12-10
- **Related Docs:** [URE-TD-001](../architecture/URE-TD-001.md) (§9.4, §9.8, §12.5, §14, §19.1, §24), [ADR-0005](./0005-physics-architecture-and-pluggable-pipeline.md), [ADR-0009](./0009-particles-instancing-and-advanced-postprocess.md), [ADR-0014](./0014-scene-snapshot-and-optical-refraction-pipeline.md)

---

## Context

在阶段 A（ADR-0014）打通可采样深度与前景防污染的背景折射底座后，诸如「引力黑洞、冲击波、时空裂隙、热浪扭曲」等实时特效需要两项可复用的通用引擎能力：

1. **稳定且跨系统共享的物理引力奇点场**：既有 `RadialField` / `VortexField` 缺少奇点软化核（`coreRadius`）与轨道速度阻尼，无法防止刚体在中心点发散飞出；且 `@ure/particles` 粒子系统与上层角色位移无法零耦合地查询同一个物理力场。
2. **受 3D 深度遮挡的通用屏幕空间扭曲场（Screen-Space Distortion）**：相较于在后处理中硬编码特定技能参数，采用 3D 代理网格写入半分辨率扭曲缓冲区，再由后处理统一扭曲采样，不仅可天然支持任意数量的重叠扭曲源（黑洞、波纹、热浪），还能直接利用主场景深度纹理实现精确的前景遮挡，并让扭曲后的背景、水体、粒子与 HDR 爱因斯坦光环无缝汇入已有 Bloom / ACES / FXAA 管线。

---

## Decision

1. **物理力场通用采样契约与 `SingularityField`（`@ure/physics` + `@ure/particles`）**：
   - 在 `ForceField` 新增可选零 GC 查询方法 `sampleAcceleration?(position, velocity, out): boolean`，并在 `GravityField`、`RadialField`、`VortexField` 与新增的 `SingularityField` 上统一实现。
   - `SingularityField` 结合软化核引力（$r / (r^2 + r_0^2)$，中心为零、峰值位于 $r_0$，彻底杜绝奇点 NaN 与弹飞）、切向旋涡力、赤道面收束力、速度阻尼捕捉与 `maxAcceleration` 上限。
   - 在 `@ure/particles` `ParticleEmitter` 新增可选回调 `externalForceFn`，保持 `@ure/particles` 对 `@ure/physics` 的严格零依赖，同时允许应用层用 3 行代码把粒子发射器接入任意物理力场。
2. **通用 `shadingModel: 'distortion'` 材质与半分辨率 `DistortionRenderPass`（`@ure/renderer-core` / WebGL2 / WebGPU）**：
   - 在 `Material` 扩展 `shadingModel: 'distortion'`（`isDistortion` 路由至独立 `RenderQueue.distortionItems`），提供参数化光学扭曲属性：`distortionStrength`、`distortionSwirl`、`distortionHorizonRadius`、`distortionRingColor`、`distortionRingIntensity`、`distortionChromatic`、`distortionPhase`。
   - 新增 `DistortionRenderPass`（位于 `ParticleRenderPass` 之后、`DebugRenderPass` / `PostProcessRenderPass` 之前）：
     - 仅当本帧 `distortionItems.length > 0` 且 `refraction.quality !== 'fallback'` 时按需分配半分辨率 `distortionTarget`（无扭曲物体时 **0 显存、0 Draw Call**）。
     - 绑定独立的 `distortionTarget`，只读采样主场景 `sceneTarget.depthTexture` 实现 3D 前景遮挡（零 WebGL2 Feedback Loop），将屏幕 UV 偏移 `(du, dv)`、事件视界暗核遮罩与爱因斯坦光子环强度写入扭曲缓冲；支持 `RGBA16F` 浮点叠加与 `RGBA8` 偏置编码双路径兼容。
   - 在 WebGL2 `GlPostProcessPipeline` 的 Bloom Extract 之前新增按需 `Distortion Resolve` 阶段：用 `distortionTarget` 对主线性 HDR `sceneTarget` 执行带微色散的引力透镜重采样、压暗事件视界核、注入 HDR 爱因斯坦光环，随后直接送入半分辨率 HDR Bloom + ACES ToneMapping + FXAA。
3. **三档画质降级（`QualityProfile`）**：
   - `quality` / `balanced`：启用半分辨率 `DistortionRenderPass` + 光学扭曲合成 + HDR Bloom 辉光。
   - `performance`：跳过扭曲缓冲区与 Resolve 拷贝，保持低端机稳定帧率。

---

## Consequences

### Positive

- 物理刚体、GPU 粒子与角色运动可完全共享同一个 `SingularityField`；光学扭曲管线可零修改复用于黑洞、技能冲击波、传送门与热浪等所有屏幕扭曲特效。
- 严格维持既有 Monorepo 依赖 DAG，不引入任何新包间耦合或第三方依赖。

### Trade-offs & Follow-ups

- 当帧内存在扭曲物体时，额外增加 1 个半分辨率 `distortionTarget` 与 1 次 Resolve 全屏三角形绘制；非扭曲帧零开销。
- 未来如需支持多个不同颜色的并发光子环，可将 `distortionTarget` 升级为双附件 MRT（Attachment0 存偏移/暗核，Attachment1 存 RGB HDR 辉光）。
