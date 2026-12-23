# 蜂鸟示例（feather-bird）移植中的引擎 / 图形库缺失项清单

- **状态**：持续记录（2026-12-22 首版；2026-12-23 缺口升级与示例接入更新）
- **相关文档**：[示例 README](../../apps/examples/feather-bird/README.md) · [AI 开发交接](HANDOFF.md) · [ADR-0107](../adr/0107-feather-material-and-custom-vertex-streams.md) / [ADR-0108](../adr/0108-gpu-skinning-128-joints.md) / [ADR-0109](../adr/0109-gltf-ext-texture-webp-and-branch-glb.md) · [ADR-0110–0125](../adr/) · [URE-MEMO-001 长期记忆](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)
- **范围**：`apps/examples/feather-bird` 对照参考工程 `codevember-2026/12`（Theo Tillberg）移植过程中，发现的 Seven Engine（`@ure/*`）与 `@ure/graphics` 能力缺口、双后端差异和需要后续升级的证据。
- **原则**：每条记录保留「参考工程需求 / 引擎现状与证据 / 当前处理 / 升级与验收」；已解决项保留为证据，并单独标明示例是否已接入（**示例待接入** 表示引擎能力已可用但示例尚未采用，**未解决** 表示仍需引擎升级）。
- **状态图例**：已解决 = 引擎能力落地并有契约测试；示例待接入 = 引擎已支持、示例保留既有回退/未改 UI；未解决 = 仍缺失。

## 0. 当前移植覆盖面（2026-12-23）

已移植并在浏览器双后端验证：

- **鸟体**：84 骨 rig、放样身体、全套羽毛几何与 `shadingModel: 'feather'`（ADR-0107）、128 骨蒙皮（ADR-0108）、硬质部件（喙/舌/眼/眼睑/瞬膜/腿爪）、5 套羽色与 0.55s 平滑过渡、全部 13 个行为层（`Posture / Breath / Gaze / Blink / Ruffle / Tail / Wings / Mouth / Preen / Startle / Forage / Hop / Flee`）。
- **场景与渲染**：`branch.glb`（`EXT_texture_webp`，ADR-0109；经 `buildGltfResources`，ADR-0115）、程序化树枝回退、森林 HDR IBL + 360° 程序化散景背景球（ADR-0121 unlit 扩展钩子）、4× MSAA HDR 后处理（ACES/Reinhard/None；引擎已支持 AgX/Neutral/物理 DOF，示例待接入）、引擎线图元 + `SceneOverlayRenderPass` 实时双场景 Reveal（ADR-0111）、后台 `prewarmColorScene()`（ADR-0110）、`H` 真实裁剪平面与线框覆写（ADR-0113）、`sway`/眼睛/森林 `MaterialShaderExtension`（ADR-0112）、多方向补光/轮廓光（ADR-0123）。
- **生态内容**：主动投食种子（`seeds`）、小虫与苍蝇（`insects` + ambient fly）、浮尘/落绒/远风种子（`ambient`，浮尘 `bokeh` 散景、落绒 `depthWrite`/`alphaCutoff`，ADR-0121）、树枝弹簧与花枝拨动（`sway`：彩色模式真实顶点弯曲 + 阴影同步；线稿层仍用 `matrixFor` 对齐）、树皮苔藓茸毛与细毛（`branch-extras.ts` + `sway.createBranchFuzzExtension` 的 14 层壳，ADR-0112）、翅膀飞行拖影（`wingBlur` 扇形网格）、眼球 1D 虹膜贴图 + `eye-glint` 扩展。
- **空间音频**：`@ure/audio` 纯程序化 PCM 声景（ADR-0114）——森林环境、3 种啾鸣、翅膀嗡鸣 + 飞行多普勒、理羽/惊跳/啄击/小虫嗡鸣、空气吸收与背向头部遮蔽、总线 `ambient/voice/sfx/ui`；`M`/声音按钮/设置开关、暂停与可见性联动。
- **交互与工作台**：原版鼠标交互（近喙鸣叫、近脚跳步、扫花枝、点击投食、移动跟随、近虫注视）、镜头约束/手持晃动/`B` 转身、`Space/R/F/G/C/B/M/D/P/H/W/S/L/E/U` 快捷键、设置面板（14 行：相机/画面/鸟/声音/工作台，localStorage 记忆）、半分钟 `D` 演示、暂停、`?clean`、`?still`、`?procbranch`、`?nopost`、`?nofuzz`、`?skin`、`?drawing`、`?nointro`、`?do=...`。

剩余缺口/未接入项见下方标注与 §10 汇总。

---

## 1. 渲染与后处理

### GAP-R01 “线稿 + 彩色”双场景 Reveal 后处理管线（已解决）

- **优先级**：高（已解决，2026-12-22，[ADR-0111](../adr/0111-custom-render-pass-and-dual-scene-reveal.md)）
- **原问题**：`ForwardRenderer` 缺少在 `postprocess` 前后插入/移除自定义 `RenderPass` 与瞬态目标申请入口，且后处理不支持第二套离屏线稿目标与 `reveal` 实时混合；示例被迫使用 2D Canvas 冻结快照（WebGPU `toDataURL`）并冻结相机。
- **已做升级**：
  - `@ure/renderer-core`：`RenderGraph`、`ForwardRenderer` 与 `GraphicsSession` 公开 `insertPassBefore` / `insertPassAfter` / `removePass` / `getPass` / `getPasses`；`RenderPassContext` 新增 `activeOverlay` 与 `acquireTransientTarget`；新增 `PostProcessOverlayInput`（`handles.ts`）与可复用 `SceneOverlayRenderPass`（`overlay-pass.ts`）。
  - `@ure/renderer-webgl2` & `@ure/renderer-webgpu`：后处理合成着色器双端对齐支持 `overlay` 采样（WebGL2 `TEXTURE4` + MSAA `resolveGlFramebuffer`，WebGPU `@binding(7)` + `Settings` 尾部 4 `vec4f`）、5 / 25 / 50 CSS-px 程序化毫米方格纸（统一左上角 CSS 像素坐标）与 `reveal` 交叉淡入。
  - `apps/examples/feather-bird`：启用后处理时在 `postprocess` 前挂载 `SceneOverlayRenderPass`，`reveal = 0` 纯实时线稿（跳过彩色提交），`0 < reveal < 1` 双场景实时同步淡入且不冻结相机、消除 `#intro` 2D 快照与 `toDataURL()`；`?nopost`（无后处理）仍保留 2D 回退。
- **验证证据**：`packages/renderer-core/tests/render-pass-and-overlay.contract.test.ts` 与 `packages/renderer-webgpu/tests/overlay-reveal.contract.test.ts`（含激活 `overlay` 且 `prewarm()` 后 `renderFrame()` **0** 次额外同步 `createRenderPipeline`）；示例开场双后端实测。

### GAP-R02 公开管线预热 / 异步编译 API（已解决）

- **优先级**：高（已解决，2026-12-22，[ADR-0110](../adr/0110-pipeline-prewarm-and-async-compilation.md)）
- **原问题**：`WebGPUBackend` 在首次提交某材质/布局组合时同步 `device.createRenderPipeline`，headless WebGPU（SwiftShader）首次切换彩色场景时主线程曾阻塞约 9s；`ForwardRenderer` 无 `prewarm/compileAsync`，`?drawing` 首次按 `W` 仍可能卡顿。
- **已做升级**：
  - `@ure/renderer-core`：`packages/renderer-core/src/prewarm-types.ts` 与 `prewarm.ts` 新增 `PrewarmSceneInput` / `PrewarmResult` / `BackendPrewarmPlan`、`IRenderBackend.prewarmPipelines?()`、`ForwardRenderer.prewarm()` 与 `GraphicsSession.prewarm()`（含无方法后端回退、隐藏对象纳入、disposed/context-lost/AbortSignal 取消保护）。
  - `@ure/renderer-webgpu`：`packages/renderer-webgpu/src/pipeline-prewarm.ts` 基于 `GPUDevice.createRenderPipelineAsync` 并发预编译主网格、阴影、粒子/条带、天空与后处理阶段（复用各 pass 完全一致的描述符与缓存键，支持飞行中去重、缺失 API 同步回退及设备丢失/恢复隔离）。
  - `@ure/renderer-webgl2`：补充 `prewarmPipelines()` 只读对齐钩子（内置程序在 `initialize()` 已急切编译）。
  - `apps/examples/feather-bird`：新增 `stage.prewarmColorScene()`，开场线稿展示与 `?drawing` 后台并发预热全部彩色管线（含隐藏动态物体）；预热成功后 `revealWarmup` 由 8 帧收紧至 2 帧，失败/进行中仍保留 `colorFrames < 3` 零缩放 warm-up 回退；主流程等待 `prewarmColorScene()` 后再开始 Reveal。
- **验证证据**：`packages/renderer-core/tests/prewarm.contract.test.ts`、`packages/renderer-webgpu/tests/pipeline-prewarm.contract.test.ts`（含预热后真实 `renderFrame()` 触发 **0** 次额外同步 `createRenderPipeline` 的缓存键一致性校验）。

### GAP-R03 局部裁剪平面与材质/提交临时覆写（已解决）

- **优先级**：中（已解决，2026-12-22，[ADR-0113](../adr/0113-local-clipping-planes-and-material-overrides.md)）
- **参考需求**：原版 `H`（Head wire）用 `renderer.localClippingEnabled` + `Material.clippingPlanes`：沿 `neck2 → head` 定义切面，羽毛保留切面以下（`keepBody`），头部件切到白色线框材质并只保留切面以上（`keepHead`）；同时按 pass 临时替换材质/隐藏对象。
- **已做升级（ADR-0113）**：
  - `@ure/renderer-core`：新增 `clipping.ts`（最多 `MAX_CLIPPING_PLANES = 4` 个世界空间 Hesse 裁剪平面、`setClippingPlaneFromNormalAndPoint` 原地更新零分配、`packClippingPlanes` 20 floats）、`submission-override.ts`（零 GC `SubmissionOverrideBuilder` 与 `applyMaterialOverrides`）；`Material` 新增 `clippingPlanes` 与 `clipShadows`（默认 `true`），`clone()` 深拷贝平面数组。
  - `@ure/renderer-webgpu`：新增 `wgsl-clipping.ts`，接入 `pbr / lit-basic / unlit / terrain / feather / shadow-depth`（严格位于纹理采样与 `fwidth` 之后），`Slot.hasClip` 跟踪并在复用时精确清零 `clipMeta` 防残留；阴影 pass 复用 `fs_shadow_dissolve`。
  - `@ure/renderer-webgl2`：新增 `gl-clipping.ts`，接入全部 6 个内置片元/阴影着色器，并在 `uploadDrawUniforms` 的 `unlit` 提前返回前统一上传。
  - `apps/examples/feather-bird`：`BirdHandle` 新增 `bonePosition()`；`H` 模式沿 `neck2 → head` 实时构造正反双平面，裁剪鸟体/皮肤保留切面以下，`SubmissionOverrideBuilder` 过滤实体头部件并提交全部 6 个鸟体部件的深度测试白色线框（保留切面以上），关闭 `H` 立即清零恢复。
- **验证证据**：`packages/renderer-core/tests/clipping-and-overrides.contract.test.ts`、`packages/renderer-webgpu/tests/clipping-planes.contract.test.ts`、`packages/renderer-webgl2/tests/clipping-planes.contract.test.ts` 与 WebGPU / WebGL2 浏览器 `H` 开关截图实测。

### GAP-R04 线图元只有底层能力，缺少线稿级支持（已解决 · ADR-0116）

- **优先级**：中（已解决，2026-12-23，[ADR-0116](../adr/0116-material-wireframe-and-line-stats.md)）
- **原问题**：`@ure/geometry` 有 `createWireframeIndices()` 但未接入材质/渲染器，`Material` 无 `wireframe` 开关，线稿模式下 `stats` 不统计线段数。
- **已做升级（ADR-0116）**：
  - `@ure/geometry`：新增 `createWireframeMesh()`（保留顶点属性、蒙皮与包围盒）与 `countMeshLineSegments()`。
  - `@ure/renderer-core`：`Material` 新增 `wireframe` 开关；`RendererResourceTracker` 懒缓存并随设备丢失自动重建、随 `destroyMesh` 级联释放去重线网格；`FrameRenderStats` 新增 `lines` 并在主 pass / `SceneOverlayRenderPass` / `DebugRenderPass` 中统计。双后端零改动自动支持。
  - **示例接入**：`scene/sketch.ts` 仍手工 `buildLineMesh` 生成共享蒙皮线网格以精确控制线稿；HUD 未单列 `lines`。
- **遗留边界**：原生线段宽度受硬件限制仍为 1px；若后续需跨 DPI 屏幕空间粗线可独立叠加扩边 Pass。
- **验证证据**：`packages/renderer-core/tests/wireframe-and-stats.contract.test.ts`。

### GAP-R05 缺少跨后端帧抓取 / 异步回读 API（已解决 · ADR-0117；示例待接入）

- **优先级**：中（已解决，2026-12-23，[ADR-0117](../adr/0117-cross-backend-frame-capture.md)）
- **原问题**：`IRenderBackend`/`ForwardRenderer` 缺少统一帧抓取与离屏回读接口，WebGL2 与 WebGPU 不得不走不同截图路径。
- **已做升级（ADR-0117）**：
  - `@ure/renderer-core`：新增 `capture-types.ts`（`FrameCaptureRegion`/`FrameCaptureOptions`/`FrameCaptureResult` 统一左上角原点 top-down RGBA8 语义 + `normalizeCaptureRegion`/`flipRowsRgba8InPlace`/`floatToUnorm8`/`halfFloatToUnorm8`），`IRenderBackend.captureFrame?`、`ForwardRenderer.captureFrame`、`GraphicsSession.captureFrame` 与 `MockRenderBackend` 确定性回读（`mock-capture.ts`）。
  - `@ure/renderer-webgl2`：新增 `gl-capture.ts`（自动 MSAA resolve、HDR float 转 RGBA8、坐标换算与垂直翻转、恢复原绑定 FBO）。
  - `@ure/renderer-webgpu`：新增 `gpu-capture.ts`（`copyTextureToBuffer` + 256B 对齐 staging 缓冲，`rgba16float` / `bgra8unorm` / `rgba8unorm` 解包，canvas 与单采样 colorTexture 开启 `COPY_SRC`）。
  - **示例待接入**：`?nopost` 的无后处理 Reveal 回退与页面主题色采样尚未改用 `captureFrame`，仍按 `stage.backendId` 走 `drawImage`/`toDataURL`。
- **验证证据**：`packages/renderer-core/tests/frame-capture.contract.test.ts`、`packages/renderer-webgl2/tests/frame-capture.contract.test.ts`、`packages/renderer-webgpu/tests/frame-capture.contract.test.ts`。

### GAP-R06 后处理参数与色调映射覆盖不足（引擎 API 已解决 · ADR-0122；示例待接入）

- **优先级**：中（引擎已解决，2026-12-23，[ADR-0122](../adr/0122-postprocess-agx-neutral-grading-and-physical-dof.md)）
- **原问题**：`PostProcessConfig` 仅 `none/reinhard/aces`；无白平衡/独立 lift-gamma、物理光圈景深与自定义 grade shader。
- **已做升级（ADR-0122）**：新增 `AgX` / `Khronos PBR Neutral` 色调映射（CPU 参考 `evalToneMapAgx` / `evalToneMapNeutral` + 双后端 GLSL/WGSL 实现）、线性 `whiteBalance` RGB、`lift` / `gradeGamma` / `gain` 分离调色（WebGPU `Settings` 扩展至 112 floats；WebGL2 新 uniform）、物理薄透镜 `dofAperture` / `dofFocalLengthMm` 与 `resolvePhysicalDofParams`；保留 `toneMapReinhard`/`toneMapAces` 原文满足 G009 提取。
- **示例待接入**：设置面板仍映射 `ACES / Reinhard / None` 与 `dofMaxBlur`（`(v/85)*14` 上限 14），尚未暴露 AgX/Neutral、白平衡、lift/gamma/gain、物理光圈与焦距；示例 `setDofAperture` 仍走艺术化 `dofMaxBlur`。
- **验证证据**：`packages/renderer-core/tests/post-grade.contract.test.ts`、`packages/renderer-webgl2/tests/stage1-4.contract.test.ts`、`packages/renderer-webgpu/tests/stage1-4.contract.test.ts`、`dof/taa` 契约测试。

### GAP-R07 单方向光 + 点光，缺少原版的补光/轮廓光组合（已解决 · ADR-0123）

- **优先级**：低（已解决，2026-12-23，[ADR-0123](../adr/0123-multi-directional-lighting.md)）
- **已做升级（ADR-0123）**：新增 `MAX_EXTRA_DIRECTIONAL_LIGHTS = 3`、`createDirectionalLight` 与 `RenderEnvironment.directionalLights`（双后端 `LightsBlock` / `ForwardLights` 同步扩展）；`apps/examples/feather-bird/src/scene/stage.ts` 已将 `bird.fill`、`bird.rim` 从点光升级为方向光（强度匹配 `0.77` / `2.2`）。
- **验证证据**：`packages/renderer-webgl2/tests/stage1-4.contract.test.ts`、`packages/renderer-webgpu/tests/stage1-4.contract.test.ts` 与示例双后端截图。

---

## 2. 材质与着色器可扩展性

### GAP-M01 没有用户材质着色器注入点（onBeforeCompile 等价物）（引擎已解决 · ADR-0112）

- **优先级**：高（核心能力已落地，2026-12-22，[ADR-0112](../adr/0112-material-shader-extensions.md)）
- **参考需求**：原版通过 `material.onBeforeCompile` 注入：
  - `fuzzShells`：14 层沿法线外推顶点位移 + 3D 噪声丝纹片元 alpha-to-coverage（`env/branch.ts`）。
  - `sway`：所有树枝材质顶点着色器加悬臂弯曲 + 花枝/花苞滞后（`env/sway.ts`）。
  - `eyeMaterial`：虹膜径向 cosine 色带 + 视线反射树冠天空缺口（`bird/parts.ts`）。
  - 其它：自定义纸面、后处理 grade。
- **已落地能力（ADR-0112）**：
  - `@ure/renderer-core` 新增 `MaterialShaderExtension` / `createShaderExtension` / `cloneShaderExtension`（固定 `8×vec4` = 32-float `uniforms: Float32Array`、`glsl`/`wgsl` 显式钩子 `vertexHeader`/`vertexTransform`/`fragmentHeader`/`fragmentSurface`、`affectsShadow` 开关）。
  - `@ure/renderer-webgpu` 与 `@ure/renderer-webgl2` 同步完成着色器模板注入（含阴影深度 pass、PBR `F0` 重算与 `LightsBlock` UBO 绑定）、按 `ext.id` 缓存编译、uniform 热更新零重编译及 `prewarm()` 异步预热对齐。
  - `Material.clone()` 深拷贝 `uniforms` 同时复用 `id`，避免冗余着色器变体。
- **当前示例状态（`apps/examples/feather-bird`）**：
  - `sway` → 已迁移为真实每顶点二次悬臂弯曲 + 花枝/花苞四元数滞后（`scene/sway.ts` + `scene/stage.ts`，`affectsShadow: true`，双后端阴影同步弯曲）；`matrixFor()` 仅保留给线稿层兼容。
  - 眼睛 → `eyeMaterial` 挂载 `feather-bird.eye-glint` 扩展，双后端程序化生成树冠天空间隙反射 + 角膜主/补高光（`affectsShadow: false`）。
  - 林冠背景球 → `scene/forest.ts` 挂载 `feather-bird.forest-backdrop` 片元扩展（48 光斑 + 3D 噪声 + 时间抖动，双后端同源常量）；同时用于 360° 背景与 unlit 片元钩子验证。
  - `fuzzShells` → 已迁移为 14 层壳：`scene/branch-extras.ts` 的 `createBranchFuzzShells` 裁剪 `perch` 网格（`x > -3.25`）并由 14 个克隆材质共享上传，`sway.createBranchFuzzExtension`（`feather-bird.branch-fuzz`，ADR-0112）合并枝条悬臂变形 + 法线外推 + 丝绒/苔藓片元裁切（`alphaMode: mask` + `alphaToCoverage`）。旧 hair cards 采样已移除。
- **验证状态**：`renderer-core` / `renderer-webgpu` / `renderer-webgl2` 的 `shader-extension.contract.test.ts` 覆盖单 `id` 缓存编译、uniform 零重编译热更新、阴影同步与 `prewarm()` 零同步管线编译。

### GAP-M02 `unlit` 与 PBR 的顶点色/扩展流语义曾经双后端不一致（已修）

- **优先级**：高（已解决，保留记录）
- **问题**：WebGPU unlit 经 `surface()` 路径乘入 `COLOR_0` 顶点 tint 与 gradient，导致线稿复用带顶点色的鸟体部件（喙/眼睑/脚爪/瞬膜）变黑；WebGL2 unlit 忽略顶点色。
- **已做修复**：`packages/renderer-webgpu/src/wgsl-pbr.ts` 中 unlit 分支在应用 tint 前单独返回，仅 `baseColor × baseColorMap + emissive`；新增 `packages/renderer-webgpu/tests/unlit-parity.contract.test.ts`。
- **后续建议**：定义 glTF `KHR_materials_unlit + COLOR_0` 的明确契约（是否乘顶点色），双后端统一实现并加入跨后端着色器语义测试；不要只靠单一 shader 字符串断言。

### GAP-M03 `Material` 透明/alpha 表达力不足（已解决 · ADR-0118；示例待接入）

- **优先级**：中（引擎已解决，2026-12-23，[ADR-0118](../adr/0118-material-alpha-map-and-vertex-alpha.md)）
- **原问题**：`Material` 缺少独立 `alphaMap`（绿通道）和 `unlit` / `lit-basic` 路径可选的 `useVertexAlpha`，wingBlur 等材质无法分离颜色纹理、滚动条纹与顶点 alpha 包络。
- **已做升级（ADR-0118）**：
  - `@ure/renderer-core`：`Material` 新增 `alphaMap`（默认 `null`）与 `useVertexAlpha`（默认 `false`），`clone()` 完整复制。
  - `@ure/renderer-webgl2`：`uploadDrawUniforms` 在 `unlit` 提前返回前绑定 `u_alphaMap`（单元 `12`）与 `u_useVertexAlpha`；`gl-passes.ts` 对全部非 feather 网格上传 `u_hasVertexColor`；`unlit` / `lit-basic` / `pbr`（含 triplanar）在 `u_alphaCutoff` discard 前采样 `alphaMap.g`。
  - `@ure/renderer-webgpu`：将 `WGSL_PBR_HELPERS` 抽离至 `wgsl-common.ts`；在 `@binding(22)/(23)` 绑定 `alphaMap`/`alphaSampler` 并复用 `u.transition.w` 位标志 `128u`（`alphaMap`）与 `256u`（`useVertexAlpha`），同时保持 `unlit-parity.contract.test.ts` 与 `pbr` 不重复乘 `COLOR_0.a`。
- **示例待接入**：`bird/wingBlur.ts` 仍把包络与条纹烘入 128×32 RGBA 纹理并整层淡入，尚未改用 `alphaMap`/`useVertexAlpha`，`tilt`/扇面抖动未复刻。
- **验证证据**：`packages/renderer-core/tests/alpha-map.contract.test.ts`、`packages/renderer-webgl2/tests/alpha-map.contract.test.ts`、`packages/renderer-webgpu/tests/alpha-map.contract.test.ts` 及 `unlit-parity.contract.test.ts`。

---

## 3. 场景动态、粒子与插值

### GAP-D01 缺少通用顶点动画 / 环境弹簧组件（部分已缓解 · ADR-0112）

- **优先级**：中
- **参考需求**：`env/sway.ts` 全局 cantilever 弯曲（2 个弹簧）、花枝/花苞二级滞后（Lag）、指针拨动、`bird.mind` 的 perch push/load 耦合，且鸟的 rider 跟随树枝位移。
- **引擎现状**：仍无通用 spring-bone / 弹簧环境组件，但 [ADR-0112](../adr/0112-material-shader-extensions.md) 已打通每材质顶点着色器注入点；`feather-bird` 已借此把树枝主干、花枝与毛发从线性剪切矩阵升级为真实每顶点二次悬臂弯曲与四元数滞后（含阴影同步弯曲）。
- **当前处理**：`scene/sway.ts` 通过 `createBranchSwayExtension()` / `writeUniforms()` 更新 `u_ext[0..5]`，彩色提交使用 `worldMatrix: IDENTITY`；`matrixFor()` 仅保留给线稿叠加层。
- **建议升级**：如需跨示例复用，可进一步沉淀通用 `SwayField` 参数/组件封装；验收：树枝轮廓曲率与花苞滞后和参考工程逐帧接近。

### GAP-D02 缺少 billboard 粒子的景深协同与逐粒子裁剪特性（已解决 · ADR-0121）

- **优先级**：低（已解决，2026-12-23，[ADR-0121](../adr/0121-billboard-dof-bokeh-and-depth-write.md)）
- **原问题**：`InstancedBillboardBatch` 无法感知 DOF 参数放大为散景圆盘，也无法写入深度或做 `alphaCutoff` 裁剪。
- **已做升级（ADR-0121）**：
  - `@ure/renderer-core`：`InstancedBillboardBatch` 新增 `bokeh`、`bokehMinPixels`、`depthWrite`、`alphaCutoff`；`BackendPrewarmBillboardEntry` 同步透传 `depthWrite`。
  - `@ure/renderer-webgl2` & `@ure/renderer-webgpu`：双端支持顶点着色器 CoC 散景盘展开 + 面积能量守恒衰减、可选 `depthWrite`（含管线缓存键与预热对齐）及 `alphaCutoff` discard；WebGPU 将 uniform 打包抽离至 `billboard-uniforms.ts`（68 floats）。
  - `apps/examples/feather-bird`：`ambient.ts` 浮尘启用散景光环贴图与 `bokeh: true, bokehMinPixels: 1.4`；落绒/预热批次启用 `depthWrite: true, alphaCutoff: 0.12`。
- **验证证据**：`packages/renderer-webgl2/tests/billboard-dof-and-unlit-ext.contract.test.ts` 与 `packages/renderer-webgpu/tests/billboard-dof-and-unlit-ext.contract.test.ts`。

### GAP-D03 缺少跟随镜头/指针的 `ambient` 结构或通用粒子系统工具（未解决）

- **优先级**：低
- **参考需求**：原版 `ambient.ts` 管理 40 个浮尘池、落绒、随机飞过的苍蝇、过境种子；`seeds/insects` 是独立逻辑系统并喂给鸟的 food 列表。
- **引擎现状**：`@ure/particles` 是 SoA CPU/GPU 粒子缓冲（ADR-0009/0024/0097），偏向 billboard 特效，不提供“场景级 food/spatial query/hover agent”这类行为级抽象；示例自建 `seeds/insects/ambient` 并用 submission + billboard batch 混合渲染。
- **当前处理**：`scene/seeds.ts` 单 mesh 复用（固体 PBR 顶点色 + 线条 pappus，MAX 6）、`scene/insects.ts`（gnat 身体/双翼，最多 1 只）、`scene/ambient.ts`（浮尘/落绒/苍蝇/过境种子/拨落互动），共享 `Food` 契约喂给鸟 `ForageLayer` 与 `onPick/onSwallow`；`sound.ts` 轮询活跃小虫驱动多普勒源。
- **建议升级**：不一定要进引擎核心；可把“可交互食物/小生物/环境粒子”作为 `@ure/graphics` 或示例模板包组件；验收：复用此示例的契约到其它生态示例。

---

## 4. 资产管线与工具

### GAP-A01 缺少通用 glTF → 引擎 GPU 资源构建器（已解决 · ADR-0115）

- **优先级**：中（已解决，2026-12-23，[ADR-0115](../adr/0115-gltf-gpu-resource-builder.md)）
- **原问题**：`@ure/assets` 的 `parseGlb` 仅输出 CPU 数据，示例 `branch-glb.ts` 手写 WebP 解码/上传/材质构建，只取首个 primitive 材质，未完整消费 `normalScale`/`occlusionStrength`/`clearcoat`/`KHR_texture_transform` 且 `dispose()` 未释放纹理。
- **已做升级（ADR-0115）**：
  - `@ure/assets`：扩展 `gltf-parser.ts` 解析 `normalScale`、`occlusionStrength`、`KHR_materials_clearcoat` 及全槽位 `KHR_texture_transform`；新增 `gltf-resource-builder.ts` + `gltf-material-options.ts`（`buildGltfResources`、`toGltfMaterialOptions`），支持多图元拆分、层级世界矩阵、纹理去重与 `srgb`/`linear` 标注、幂等 `dispose()`（零平台类型耦合）。
  - `@ure/graphics`：新增 `createBrowserGltfImageDecoder`、`buildGlbResources` 与 `loadGlbResources` 一行式 `ForwardRenderer` 入口。
  - `apps/examples/feather-bird`：`scene/branch-glb.ts` 已迁移至 `buildGltfResources` + `toGltfMaterialOptions`，删除手写解码/上传/材质代码并接入 GPU 纹理释放。
- **验证证据**：`packages/assets/tests/gltf-resource-builder.test.ts` 与 WebGPU 浏览器 `branch.glb` 加载实测。

### GAP-A02 缺少 MeshSurfaceSampler 等价物与植被/毛发实例采样工具（已解决 · ADR-0133）

- **优先级**：低
- **参考需求**：原版用 `MeshSurfaceSampler` 在 perch 表面采样 16000 根 twig hairs；`fuzzShells` 用 geoprocessing 裁剪子树。
- **引擎现状**：`@ure/geometry` 有 BVH、曲线/参数体、CSG，但无三角面面积加权采样器/网格裁剪复制工具；示例在 `branch-extras.ts` 自写 CDF 采样与卡片生成。
- **当前处理**：`createBranchFuzzShells` 在 `branch-extras.ts` 中裁剪 perch 网格并生成 14 层壳（仍自写网格裁剪，而非通用几何工具）；无 `fineHairs` 独立材质复用（合并进 14 层壳）。
- **建议升级**：提供 `MeshSurfaceSampler`/`samplePointsOnMesh` 与几何裁剪 helper；验收：示例不再重复实现采样与过滤。

### GAP-A03 大网格的渲染前处理成本/预热（引擎已解决 · ADR-0119；示例待接入）

- **优先级**：中（引擎已解决，2026-12-23，[ADR-0119](../adr/0119-async-worker-asset-parsing.md)）
- **原问题**：`AssetManager.loadGlb()` / `loadKtx2()` 仅支持主线程同步解析，缺少后台线程卸载、零拷贝 `Transferable` 回传与取消/分阶段进度协议。
- **已做升级（ADR-0119）**：
  - `@ure/assets`：基于 `@ure/core` 的 `WorkerComputePool` 新增 `worker-parser.ts`（`AsyncAssetParser`、`ASSET_WORKER_TASKS`、`registerAssetWorkerHandlers`、`createAssetWorkerMessageHandler`、`collectGltfTransferables`/`collectKtx2Transferables`），支持 `AssetAbortSignal` 取消、进度回调与无线程环境确定性 inline 回退（零平台耦合）。
  - `AssetManager` 新增可选 `parser` 注入与 `loadGlbAsync` / `loadKtx2Async`（fetch `0→0.5`、parse `0.5→1.0`）。
- **示例待接入**：`scene/branch-glb.ts` 仍在主线程 `fetch` → `parseGlb` → 异步 `buildGltfResources`（webp 解码/材质/纹理上传后续可能仍阻塞）；未改用 `loadGlbAsync`/`AsyncAssetParser`。`?procbranch` 与开场等待 `branchReady` 仍保证程序化回退可用。
- **验证证据**：`packages/assets/tests/worker-parser.test.ts`。

---

## 5. `@ure/graphics` 门面能力

### GAP-G01 `@ure/graphics` 只覆盖核心 PBR/unlit 路径，无法承载高级示例（引擎已解决 · ADR-0120；示例待接入）

- **优先级**：中（引擎已解决，2026-12-23，[ADR-0120](../adr/0120-graphics-capability-layering.md)）
- **原问题**：`@ure/graphics` 仅暴露轻量 Core PBR/unlit 门面，缺乏正式的完整渲染管线入口与分层文档，高级示例只能自行拼接多个内部包。
- **已做升级（ADR-0120）**：
  - 新增 `@ure/graphics/advanced` 子路径（`packages/graphics/src/advanced.ts` 与 `package.json` `exports["./advanced"]`），精选导出 `ForwardRenderer`、`GraphicsSession`、`Material`、`SceneOverlayRenderPass`、裁剪平面、着色器扩展、`SubmissionOverrideBuilder`、`captureFrame` 相关契约、全管线 WebGL2/WebGPU 后端候选、`createWireframeMesh`、`AssetManager`/`AsyncAssetParser`/`buildGlbResources`/`loadGlbResources`。
  - 默认 `@ure/graphics` Core 入口保持轻量零膨胀；更新 `packages/graphics/README.md` 入口分层与选型表。
- **示例待接入**：`apps/examples/feather-bird/package.json` 仍直接依赖 `@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 等，尚未改为从 `@ure/graphics/advanced` 导入，也未使用 `@ure/graphics` 的 `SevenGraphics`/`OrbitController`。
- **验证证据**：`packages/graphics/tests/advanced-entry.contract.test.ts`。

### GAP-G02 缺少可复用的镜头/手势控制器完整对齐（未解决）

- **优先级**：低
- **参考需求**：原版 OrbitControls 具备阻尼惯性、单指不旋转（`touches.ONE = null`）、双指捏合缩放、无平移、极角/方位角约束、`B` 切换后方位角区间；另有手机陀螺仪 tilt 视差与设置面板抬起时的 view offset。
- **引擎现状**：`@ure/camera` 有 `OrbitCameraController`（纯输入快照，非 DOM 绑定）与 `@ure/graphics` 的 `OrbitController`（支持鼠标/触摸拖拽、右键/Shift 平移、双指捏合、惯性）；但本示例为直接使用 `ForwardRenderer`，自建了 yaw/pitch/dist + shake + turn-around；未接 gyro tilt、sheet lift view offset、单指禁旋转。
- **当前处理**：`stage.ts` 实现等价约束/缩放/双击复位/手持晃动/`B` 转身；移动端只做点击调色板和基本布局；未做 gyro/tilt 与设置面板 view offset。
- **建议升级**：将 `OrbitController` 的约束、阻尼与触摸手势选项进一步完备（例如一键设置预设区间、禁用单指旋转、俯仰极角夹取），提供纯函数控制器便于低层 ForwardRenderer 示例复用；验收：示例可删掉自写轨道代码。

---

## 6. 双后端一致性与测试基础设施

### GAP-Q01 缺少自动化跨后端视觉回归与语义测试（未解决）

- **优先级**：中
- **证据**：本轮修复的 WebGPU unlit `COLOR_0` 偏差只有通过截图对比才暴露；仓库有大量 mock/契约单测，但没有真实浏览器 WebGL2 vs WebGPU 截图 diff 流程；本地验证依赖临时 CDP 脚本。
- **当前处理**：临时 headless Chrome CDP 脚本进行人工截图与状态检查；`unlit-parity.contract.test.ts` 及本轮新增契约测试覆盖部分着色器/管线语义（uniform 尺寸、缓存键、预热零编译等），但没有像素 diff。
- **建议升级**：统一 `scripts/screenshot`/Playwright E2E 基准（WebGL2 + WebGPU+可能使用 SwiftShader/真实 GPU），对比关键探针图（scene/pick/feather/sketch/overlay reveal/clipping）并输出像素 diff；同时加入着色器行为级语义测试（颜色空间、顶点色、alphaToCoverage、depth）。验收：每个材质/后端改动都能自动检测跨后端偏差。

### GAP-Q02 `stats` 统计口径不覆盖线图元/实例/粒子（线图元已补 · ADR-0116）

- **优先级**：低（`lines` 已由 [ADR-0116](../adr/0116-material-wireframe-and-line-stats.md) 补齐）
- **现状**：`FrameRenderStats.lines` 已统计 `lines` / `line-strip` / `wireframe` 网格与 `debugLines` 线段数；`instancedBillboards` / `grassBlades` / `instancedMeshInstances` 既有计数字段保持不变。示例 HUD 仍显示 `tris / draws`，未展示 `lines`；线稿模式 HUD 为 `0 tris / 12 draws`，实际线图元需读取 `stats.lines`。

---

## 7. 已解决 / 历史记录

- **ADR-0107**：`shadingModel: 'feather'` + `CUSTOM_0..7` 顶点流，双后端实现程序化羽毛（145k 轮廓/扇贝/翼羽/尾羽/3 层绒羽 + 蒙皮）。
- **ADR-0108**：GPU 蒙皮骨骼上限 48 → 128；WebGL2 `SkinPalette` std140 UBO，WebGPU uniform palette。
- **ADR-0109**：`@ure/assets` 支持 glTF `EXT_texture_webp`；示例加载 `branch.glb` + 引擎线图元开场线稿（`SketchLayer`、`buildLineMesh`、4× MSAA、纸面纹理、smoothstep 淡入）；WebGPU unlit `COLOR_0` 对齐修复。
- **ADR-0110–0113**：公共预热/WebGPU 异步管线、自定义 `RenderPass` + `SceneOverlayRenderPass` 实时 Reveal、`MaterialShaderExtension`、裁剪平面与提交覆写。
- **ADR-0114–0119**：空间音频总线/多普勒/程序化 PCM、`buildGltfResources`、`Material.wireframe`/线统计、跨后端 `captureFrame`、`alphaMap`/`useVertexAlpha`、`AsyncAssetParser` 后台解析。
- **ADR-0120–0125**：`@ure/graphics/advanced`、billboard DOF 散景/深度写/unlit 片元钩子、AgX/Neutral/白平衡/Lift-Gamma-Gain/物理 DOF、多方向光、聚光/点光图集局部阴影、原生 3D 纹理与体素 IBL（`ibl-probe` 接入）。
- **已移植行为**：`HopLayer / ForageLayer / FleeLayer / WingBlur / Seeds / Insects / Ambient / Sway / BranchFuzz（近似）/ EyeTexture`、空间声景 `sound.ts`/`sound-clips.ts`，以及设置面板、`B/P/D/H/F/G/M` 等交互和 `?clean/?still/?procbranch/?nofuzz/?skin/?nopost` 等参数。

## 8. 示例 UI 与移动端差异（非引擎阻塞项）

- 原版右下角为圆形动作图标轮盘（点击/长按滑选），当前移植为同功能按钮条（含投食/放虫/飞走/转身/演示/暂停/声音等）；右上角设置面板与全屏/clean 按钮已按原版结构移植。
- 手机陀螺仪 tilt 视差、设置面板打开时的 `camera.setViewOffset` 抬升、`touches.ONE` 单指禁旋转未移植；当前桌面与基本触控可用。
- 原版 `?wire`（bird skin wireframe 调试）与 `?bones`（SkeletonHelper）未移植；引擎侧无内置 SkeletonHelper，需借助 `DebugDraw` 自建。
- 已解决（ADR-0112/0121）：原版 `env/backdrop.ts` 的 360° 程序化散景背景已移植为相机居中的背景球（`apps/examples/feather-bird/src/scene/forest.ts`，unlit 片元扩展钩子；与 `forest-env.ts` 预烘焙 HDR IBL 共享同一组 48 个 `mulberry32(7)` 光斑并关闭重复 sky pass）。

## 9. 收口验证记录（2026-12-22，历史）

- **分支 / 状态**：`dev/nuc13-engine-fixes`，全部改动未提交（工作区同时包含既有 NUC13 / pelican-ride 在途改动，勿回退）；示例入口、操作与参数见 [示例 README](../../apps/examples/feather-bird/README.md)，接手摘要见 [HANDOFF](HANDOFF.md) 顶部。
- **自动门禁（当时）**：`pnpm exec tsc -b`、`pnpm exec tsc -p tsconfig.tests.json --noEmit`、`pnpm exec tsc -p apps/examples/feather-bird/tsconfig.json --noEmit`、`pnpm exec eslint .`、`pnpm check:arch`、`pnpm check:graphics`（58 pass / 1 skip / 0 fail）、`pnpm exec vitest run`（159 files / 470 tests）、`pnpm --filter @ure/example-feather-bird build` 全部通过；改动文件 Prettier 检查通过。
- **集成契约**：`tests/integration/feather-bird.test.ts`（当时 6 用例）覆盖 84 骨 rig、姿态/骨骼求解、羽毛 `CUSTOM_0..7` 打包、palette 矩阵、hop/flee/调色过渡、forage 叼取与吞咽。
- **浏览器回归（当时）**：无头 Chrome WebGL2 + WebGPU 无 console error；`nointro`/`drawing`/resize、开场线稿→smoothstep 淡入、投食吞咽、放虫、hop、`F` 飞走返回、`wingBlur` `approach` 阶段可见、`B` 转身、`C` 调色、`H` 近似头部线框、设置面板（11 行）、暂停、`D` 演示。
- **性能 / 统计（当时）**：完整场景约 `337,222 tris / 27 draws`，线稿约 `2 tris / 13 draws`，headless 约 36–69 FPS。
- **当时后续建议**：先做 GAP-R02 → R01 → M01 → R03 → Q01；以上前五项已在下节落地。

## 10. 缺口升级与验证记录（2026-12-23）

- **引擎/图形库落地（ADR-0110..0125）**：
  - 预热/Reveal：ADR-0110（`prewarm()` / `createRenderPipelineAsync`）、ADR-0111（自定义 `RenderPass` / `SceneOverlayRenderPass` + 双端 overlay 后处理）。
  - 材质/裁剪/透明：ADR-0112（`MaterialShaderExtension`）、ADR-0113（裁剪平面 + `SubmissionOverrideBuilder`）、ADR-0116（`Material.wireframe` / `lines` 统计）、ADR-0118（`alphaMap` / `useVertexAlpha`）。
  - 后处理/灯光/阴影：ADR-0122（AgX / Neutral、白平衡、Lift-Gamma-Gain、物理 DOF）、ADR-0123（多方向光）、ADR-0124（聚光/点光 4×4 图集局部阴影）。
  - 资产/音频/门面：ADR-0114（空间音频总线/多普勒/程序化 PCM）、ADR-0115（glTF GPU 资源构建器）、ADR-0117（`captureFrame`）、ADR-0119（`AsyncAssetParser`）、ADR-0120（`@ure/graphics/advanced`）、ADR-0125（原生 3D 纹理 + 体素 IBL 方向遮蔽；`ibl-probe` `voxel` 项转原生）。
- **性能 / 渲染架构增量（ADR-0126..0129，2026-12-23 续作）**：
  - [ADR-0126](../adr/0126-webgl2-lazy-shader-compilation-and-parallel-prewarm.md)：WebGL2 内置程序懒编译（初始化 0 程序）+ `KHR_parallel_shader_compile` 两阶段并行预热（41 个内置程序，真实 compiled/cached/failed 统计与取消清理）；
  - [ADR-0127](../adr/0127-render-lod-and-static-batching.md)：`RenderSubmissionItem.lods` 离散 LOD 屏幕半径选层 + `FrameRenderStats.lodSelections` + `buildStaticBatches` 静态合批；
  - [ADR-0128](../adr/0128-multiscale-hdr-bloom-pyramid.md)：`PostProcessConfig.bloomLevels` 多级 HDR Bloom 金字塔（双后端，默认 1 保持兼容）；
  - [ADR-0129](../adr/0129-camera-motion-blur.md)：`motionBlur` / `motionBlurSamples` 深度重投影相机运动模糊（双后端，首帧无历史直通）；
  - 示例本轮已将 `fuzzShells` 从 hair cards 改为 14 层壳（`branch-extras.ts` + `sway.ts`），场景约 `687,972 tris / 39 draws`（旧近似 `329,190 / 26`）；WebGL2/WebGPU 线稿模式仍 `0 tris / 12 draws`；
  - 自动门禁：`tsc -b`、tests tsc、示例 tsc、`eslint .`、`check:arch`（53 warnings / 0 error）、`check:graphics`（58 pass / 1 skip / 0 fail）、`vitest run`（**194 files / 558 tests**）、示例 build 全部通过；浏览器双后端 `?nointro`/`?drawing`/resize 与多级 Bloom + 运动模糊临时检查页通过，新 HUD 标签更新为 `Fuzz & moss shells`。
- **示例接入（feather-bird）**：实时双场景 Reveal（`?nopost` 回退保留）、后台 `prewarmColorScene()`、真实 `H` 裁剪 + 覆写、`sway` 顶点扩展（阴影同步）、眼睛 glint 扩展、360° 背景球扩展、`branch-glb.ts` → `buildGltfResources`、`ambient.ts` 散景/深度写/`alphaCutoff`、`bird.fill`/`bird.rim` 方向光、`sound.ts`/`sound-clips.ts` 空间声景及设置/`M` 键/按钮；界面升级为 Seven Engine 风格 HUD，加入原版 GitHub 链接、致谢/用途声明、中/EN 即时双语切换（`?lang=`、localStorage）与移动端适配（单行滑动动作条、底部设置抽屉、致谢卡片、短屏横屏布局）。
- **示例仍待接入/保留**：
  - 设置面板未暴露 AgX/Neutral、白平衡、Lift/Gamma/Gain、物理光圈/焦距（仍 ACES/Reinhard/None + `dofMaxBlur`）；
  - `wingBlur.ts` 未改用 `alphaMap`/`useVertexAlpha`；`fuzzShells` 已切 14 层壳（见 GAP-M01 / 本轮记录）；
  - `?nopost` 仍走 2D 抓帧回退，未用 `captureFrame`；`branch-glb.ts` 未接入 `AsyncAssetParser`；示例未采用 `@ure/graphics/advanced`；
  - 未解决项：GAP-G02（移动端手势/gyro tilt/view offset）、GAP-Q01（跨后端自动截图回归）、GAP-D03（场景生态抽象）、图标轮盘 UI、`?wire`/`?bones`（`GAP-A02` 已由 `ADR-0133` 解决）。
- **自动门禁（2026-12-23，全部通过）**：
  - `pnpm exec tsc -b`、`pnpm exec tsc -p tsconfig.tests.json --noEmit`、`pnpm exec tsc -p apps/examples/feather-bird/tsconfig.json --noEmit`、`pnpm exec eslint .`；
  - `pnpm check:arch`（53 条既有文件体积 warning）、`pnpm check:graphics`（58 pass / 1 skip / 0 fail）；
  - `pnpm exec vitest run`：**187 files / 538 tests 全通过**（补齐 ADR-0125 后旧 WebGL2 mock `texImage3D`、WebGPU 后处理 112-float / 灯光 740-float 断言，并调高本示例并发集成测试超时）；
  - `pnpm --filter @ure/example-feather-bird build` 通过；`ibl-probe` 相关契约测试 `voxel-ibl.contract.test.ts` 等通过。
- **浏览器回归（2026-12-23，headless Chrome WebGL2 + WebGPU，无 console error）**：
  - 开场：实时线稿保持 → 实时 Reveal 交叉淡入（`intro-webgl2/webgpu` 截图确认，无抓帧冻结）；`state`/`drawing`/`nointro`/resize 正常；
  - 功能：投食被吞、放虫/苍蝇、hop/flee、`wingBlur` 可见、转身、调色、`H` 真实头部剖切（WebGL2/WebGPU 截图一致）、设置面板（14 行含声音）、`M` 声音开关、暂停、演示；
  - 统计：完整场景约 `329,190 tris / 26 draws`（开场结束静止；动态系统随活动变化），线稿模式 HUD `0 tris / 12 draws`（`lines` 独立统计），headless 帧率随环境约 30–60 FPS。
- **发布（2026-12-23）**：示例已部署至 **`https://ure-feather-bird.pages.dev`**（Cloudflare Pages 项目 `ure-feather-bird`，已加入 `tools/deploy-cloudflare.mjs` 与 `pnpm demo:feather-bird:deploy`）；官网 **`https://ure-engine.pages.dev`** 已加入「Feather Hummingbird / 羽毛蜂鸟」卡片（`site/img/feather-bird.webp`）并将场景计数更新为 12（`site/index.html`）。浏览器实测线上示例与官网均正常加载（WebGL2 下 `branch.glb`、字体、HUD、双语与统计数据正常，无 console error）。
- **接手优先顺序**：先将 AgX/Neutral/物理 DOF 与 `alphaMap` 接入示例核对画面（两个引擎 API 已就绪、风险最低）→ `?nopost` 接 `captureFrame`、`branch-glb` 接 `AsyncAssetParser`、示例试用 `@ure/graphics/advanced` → 补 `MeshSurfaceSampler` / 移动端手势 / 跨后端截图管线（GAP-Q01）。
