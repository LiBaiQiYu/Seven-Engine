# ADR-0009：低耦合粒子系统 `@ure/particles`、GPU Instancing、Transform Feedback 与 Bloom/FXAA 后处理管线

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** URE-TD-001 §9.7（高级阴影）、§9.8（后处理）、§14（Particle System）、§19（移动端性能策略）、§23（M5）

---

## 1. 背景与问题

M5 目标是增强实时视觉表现与大规模特效吞吐，同时保证移动端帧率可控且零模块耦合：

1. **通用粒子系统**：独立于物理与动画，支持发射器形状、生命周期、速度/加速度、Color/Size Over Lifetime、序列帧图集（Sprite Sheet）、Billboard 与基础碰撞，并支持受 `QualityProfile.maxParticles` 预算约束。
2. **GPU Instanced Rendering & Transform Feedback 原型**：单次 Draw Call 绘制数千粒子；鉴于 WebGL2 不提供通用 Compute Shader，GPU 粒子原型必须严格基于 WebGL2 原生 Transform Feedback 双缓冲实现。
3. **高级后处理与阴影接口**：在既有 `PostProcessRenderPass` 上无破坏扩展 HDR Bloom（亮度提取 + 分离高斯模糊）与 FXAA 抗锯齿，所有特效可独立开关；扩展高级阴影/CSM 分割策略契约以平滑演进。

---

## 2. 架构决策

### 2.1 `@ure/particles` 包位置与零 GC SoA 数据布局

- 新增独立包 `@ure/particles`（路径 `packages/particles`），允许内部依赖仅限 **`[@ure/math, @ure/core]`**（零 Scene / Renderer / Physics / Animation / Terrain / DOM 依赖）。
- `ParticleEmitter` 采用预分配 **Structure-of-Arrays (SoA)** 连续 `Float32Array` 存储与 **Swap-and-Pop** 紧致淘汰算法：
  - 模拟步进与 GPU 实例缓冲打包阶段**零堆对象分配**；
  - 碰撞支持内置地面平面以及可插拔函数签名 `ParticleCollisionFn`（应用层可按需注入地形高度查询，不产生包间耦合）；
  - 通过 `PARTICLES_TOKEN` 与 `ParticleModule` 接入 `Engine` 生命周期，自动响应 `display:quality-changed` 事件按 `QualityProfile.maxParticles` 缩放并发粒子预算。

### 2.2 后端无关 GPU Instanced 粒子提交契约

- `@ure/renderer-core` 不依赖 `@ure/particles`，仅定义轻量数据结构 `InstancedBillboardBatch`（`instanceData: Float32Array`，每粒子 12 float：`[px, py, pz, size, r, g, b, a, rot, frame, stretchX, stretchY]`、`instanceCount`、`blendMode: 'additive' | 'alpha'`、`tilesX/Y`、`texture`）。
- 在 `ForwardRenderer` 的 `TransparentRenderPass` 之后（`PostProcessRenderPass` 之前）提供 `ParticleRenderPass`，通过 `IRenderBackend.drawInstancedBillboards(command)` 仅用 **1 次 `drawElementsInstanced`** 渲染整批粒子（`depthTest = true`、`depthWrite = false`），天然融入 HDR 场景缓冲并触发 Bloom 泛光。

### 2.3 WebGL2 Transform Feedback GPU 粒子原型

- 在 `@ure/renderer-webgl2` 中提供 `WebGL2TransformFeedbackParticles`，严格遵循 WebGL2 能力：
  - 使用两个 Ping-Pong VBO + 对应 VAO，以 `gl.RASTERIZER_DISCARD` + `gl.beginTransformFeedback(gl.POINTS)` 在 GPU 顶点着色器中并行推进粒子位置/速度/寿命并执行地面碰撞反弹；
  - 模拟后直接作为实例化顶点缓冲供渲染消费，并通过契约测试确保 `dispose()` 100% 零 GPU 泄漏。

### 2.4 模块化多阶段 HDR Bloom + FXAA 3.11 后处理与高级阴影接口

- `PostProcessConfig` 扩展 `bloomEnabled` / `bloomThreshold` / `bloomIntensity` / `bloomRadius` 与 `fxaaEnabled`，并联动 `QualityProfile`：
  - `performance`：关闭离屏后处理（0 额外 FBO，主 Pass 直出编码）；
  - `balanced`：HDR Scene FBO + 半分辨率 Bloom（Extract → H-Blur → V-Blur）+ ACES + FXAA；
  - `quality`：全开高精度 Bloom + ACES + FXAA。
- 阴影系统新增 `ShadowTechnique`（`'single-map' | 'csm'`）、`ShadowCascadeSlice` 与实用对数-线性分割计算函数 `computeShadowCascadeSplits`（PSSM），为后续多级联 CSM 保留稳定接口。

---

## 3. 影响与取舍

- **优点**：上千粒子的发射、模拟与渲染仅占 1 Draw Call 且热路径零 GC；Bloom 仅在半分辨率 Ping-Pong 缓冲上运行，移动端开销可控；FXAA 仅在开启时分配 1 张无深度 LDR 纹理，关闭时直出屏幕零开销。
- **边界**：多级联 CSM 渲染 Pass 与计算着色器版 GPU 粒子留待 M7 WebGPU 后端阶段基于已落地契约继续演进。
