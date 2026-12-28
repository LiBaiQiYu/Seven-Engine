# ADR-0017: 通用流体与水体渲染系统（`@ure/water` + GPU Gerstner 水面管线 + 焦散/泡沫/岸边交互与水下视角）

- **Status:** Accepted
- **日期**：2026-12-10
- **关联文档**：`URE-TD-001` §9.4 / §9.5 / §9.8 / §11 / §12、`ADR-0014`、`ADR-0016`

---

## 1. 背景与目标

`ADR-0016` 提供了基础平面折射（`refractionStyle: 'water'`），适用于轻量级浅水/河道表现。面向开放海域、湖泊、海岸线、浮力交互及水下探索场景，引擎需要一套完整、模块化、CPU/GPU 数值一致的**通用流体渲染与交互系统**，涵盖：

1. **水面动态波形（Gerstner Waves）**：真实 GPU 顶点位移（4 组定向摆线波叠加，呈现尖波峰与宽波谷），且 CPU 侧提供 bit-for-bit 一致的采样器用于浮力、漂浮物姿态与水下视角判定。
2. **波浪法线混合（Multi-Scale Normal Blending）**：宏尺度解析 Gerstner 法线 + 双层交叉滚动中/微尺度细节法线 + 实时交互涟漪法线，通过 Whiteout 法线混合无缝融合。
3. **Fresnel 反射**：水上基于物理 Schlick Fresnel（`F0 = 0.02`）融合大气天空/地平线与 GGX 太阳高光闪烁；水下反面自动呈现 **Snell 窗口（48.6° 临界角）与全内反射（TIR）**。
4. **屏幕空间折射**：基于只读场景颜色+深度快照执行折射偏移、前景深度保护与 RGB 色散。
5. **水深颜色衰减**：基于物理红/绿/蓝三通道波长差异的 Beer-Lambert 指数吸收（浅滩清澈透底 -> 中水翠绿/青蓝 -> 深海靛蓝）。
6. **水底焦散（Caustics）**：通过 `invViewProjection` 与深度缓冲重建水底 3D 世界坐标，沿折射太阳光方向投射世界空间锁定、带色散的动态双层焦散光网（水上与水下视角一致）。
7. **水面泡沫**：波峰 Jacobian 折叠白沫（Whitecaps）+ 深度感知岸线/礁石周期性拍岸浪花 + 交互涟漪泡沫。
8. **水面与岸边交互**：基于 2D 阻尼波动方程的 `WaterRippleField`（含地形岸线深度遮罩、岸壁反射、浅滩波幅衰减与实时入水/点击涟漪注入）。
9. **水下视角（Underwater Camera）**：依据相机相对实时 Gerstner 波面的淹没深度平滑激活水下后处理管线（水下 Beer-Lambert 距离雾、全水底世界坐标焦散、体积感水下阳光光柱、液态镜头微折射与软气泡粒子）。

---

## 2. 架构决策

### 2.1 新增平台无关核心包 `@ure/water`

- 路径：`packages/water`
- 允许依赖：`[@ure/math, @ure/core, @ure/geometry]`（与 `@ure/terrain` 同级，零外部运行时依赖，严禁引用 WebGL2/DOM/Renderer/Physics 实现）。
- 核心职责：
  - `gerstner.ts`：4 组定向 Gerstner 波定义、解析位移/切线/法线/波峰 Jacobian 因子计算、2 步迭代精确高度查询 `sampleGerstnerHeightAt`、GPU Uniform 打包及波谱预设（湖面/海岸/风暴/溪流）。
  - `ripple-field.ts`：无 GC 2D 波动方程网格 `WaterRippleField`（支持从任意地形高度回调烘焙岸线深度遮罩 `bakeShorelineFromHeightmap`、实时注入入水涟漪 `addImpulse`、并打包为 `RGBA8` 交互纹理 `R=nx, G=nz, B=foam, A=shoreDepth`）。
  - `water-surface.ts`：`WaterSurface` 统一封装动态波面查询、水下淹没检测 `getSubmersionDepth`、阿基米德浮力与水阻采样 `sampleBuoyancyAcceleration`，以及高密度水体网格生成 `createWaterGridMesh`。

### 2.2 独立 `WaterRenderPass` 与 `shadingModel: 'water'`

为遵循 `URE-TD-001 §9.5` 的模块化着色器原则并支持独立顶点波浪位移，新增专用着色模型 `shadingModel: 'water'` 与 `WaterRenderPass`：

```text
Shadow -> Opaque -> Sky -> Water -> Refraction -> Transparent -> Particles -> Distortion -> Debug -> PostProcess (+ Underwater)
```

- `WaterRenderPass` 执行前将 `sceneTarget` 的颜色与深度快照至 `sceneCopyTarget`（并标记 `sceneDepthCopyValid = true` 供后续软粒子复用），随后以 `cullMode: 'none'`、`depthWrite: true` 绘制水体：
  - 正面（`gl_FrontFacing`）执行水上折射、焦散、深浅水吸收、Fresnel 反射与双源泡沫。
  - 反面（`!gl_FrontFacing`）执行水下仰视 Snell 窗口与全内反射。
- 若同帧在 `WaterRenderPass` 之后仍存在护盾/隐身等 `RefractionRenderPass` 物体，`RefractionRenderPass` 会刷新一次快照，使水上的护盾或隐身角色能正确折射背后的动态波浪。

### 2.3 水下视角后处理阶段（`UnderwaterPostProcess`）

在 `RenderEnvironment.underwater` 中增加后端无关配置 `UnderwaterConfig`；当 `enabled && submersion > 0.001` 时，`GlPostProcessPipeline` 在 Bloom Extract 之前先执行全屏 `UNDERWATER_POST_FRAGMENT_SHADER`（读取 `sceneTarget.color` 与 `sceneTarget.depthTexture` + `invViewProjection`）：

1. 液态水下视角折射微颤；
2. 基于 `sceneDepth` 重建水下几何 3D 世界坐标并叠加动态水底焦散；
3. 按三通道 `absorptionRgb` 计算 Beer-Lambert 距离颜色衰减；
4. 沿太阳方向叠加水下阳光光柱（God Rays）并自然汇入半分辨率 HDR Bloom + ACES + FXAA。

---

## 3. 边界与退化策略

- **低画质回退**：在 `performance` 档下关闭折射抓帧与水下焦散重建，水体优雅退化为带动态 Gerstner 波浪、Fresnel 反射与泡沫的轻量化直绘模式。
- **跨后端一致**：所有水体与水下配置位于 `@ure/renderer-core` 稳定契约中，`MockRenderBackend` 与 `@ure/renderer-webgpu` 保持零破坏性契约兼容。
- **零 FBO Feedback Loop**：`WaterRenderPass` 仅采样只读 `sceneCopyTarget`（单元 7/8）与交互纹理（单元 9），`UnderwaterPostProcess` 输出至独立 `underwaterResolveTarget`，每次绘制后及时解绑纹理单元。
