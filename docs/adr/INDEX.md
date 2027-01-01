# ADR 索引

> 本文件由 `node tools/check-adrs.mjs --write-index` 自动生成，勿手改。状态规范见 [ADR-0140](./0140-governance-convergence-and-tier0.md)。

- 总计：**149** 篇编号 ADR
- Accepted：**147** · Proposed：**0** · Deprecated：**0** · Superseded：**2**

| 编号 | 状态 | 标题 |
| :--- | :--- | :--- |
| [ADR-0001](./0001-math-conventions.md) | `Accepted` | 自研 `@ure/math` 模块与空间/矩阵数学约定 |
| [ADR-0002](./0002-monorepo-conventions.md) | `Accepted` | Monorepo 工程结构、包命名空间与依赖边界规范 |
| [ADR-0003](./0003-ai-native-low-coupling-and-responsive-architecture.md) | `Accepted` | 面向高性能、多尺寸设备兼容、低耦合可扩展与 AI 强代码能力的架构规范 |
| [ADR-0004](./0004-m1-rendering-and-subsystem-boundaries.md) | `Accepted` | M1 子系统扁平依赖 DAG、渲染后端解耦边界与分阶段交付策略 |
| [ADR-0005](./0005-physics-architecture-and-pluggable-pipeline.md) | `Accepted` | 自研低耦合物理引擎 `@ure/physics` 架构与可插拔管线契约 |
| [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md) | `Accepted` | M2 PBR 材质、阴影贴图、模块化着色器与后处理接口架构 |
| [ADR-0007](./0007-animation-architecture-and-skinning-pipeline.md) | `Accepted` | 自研低耦合骨骼动画系统 `@ure/animation` 与双路蒙皮架构 |
| [ADR-0008](./0008-terrain-and-sky-environment-architecture.md) | `Accepted` | 通用分块地形系统 `@ure/terrain` 与程序化大气天空管线架构 |
| [ADR-0009](./0009-particles-instancing-and-advanced-postprocess.md) | `Accepted` | 低耦合粒子系统 `@ure/particles`、GPU Instancing、Transform Feedback 与 Bloom/FXAA 后处理管线 |
| [ADR-0010](./0010-asset-pipeline-ktx2-debug-profiling-and-audio.md) | `Accepted` | M6 资源管线（KTX2 / glTF 优化）、`@ure/debug` 调试剖析与 `@ure/audio` 空间音频架构 |
| [ADR-0011](./0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md) | `Accepted` | M7 WebGPU 后端原型、Worker 后台计算管线与移动端自适应优化架构 |
| [ADR-0012](./0012-ecs-architecture-heightfield-collider-and-collision-events.md) | `Accepted` | 轻量稀疏集 ECS (`@ure/ecs`)、地形高度场碰撞体与碰撞/触发器生命周期事件架构 |
| [ADR-0013](./0013-animation-fsm-terrain-los-and-world-overlay-mask.md) | `Accepted` | 动画状态机、地形通视场（Viewshed）、动态纹理增量更新与世界空间投影遮罩 |
| [ADR-0014](./0014-scene-snapshot-and-optical-refraction-pipeline.md) | `Accepted` | 场景背景抓帧、可采样深度与通用透镜式光学折射管线（阶段 A） |
| [ADR-0015](./0015-singularity-field-and-screen-space-distortion-pipeline.md) | `Accepted` | 物理奇点引力场、粒子力场采样与半分辨率屏幕空间光学扭曲管线（阶段 B） |
| [ADR-0016](./0016-planar-refraction-shields-heatwaves-and-soft-particles.md) | `Accepted` | 深度感知光学表面（面折射与护盾气泡）、多模式屏幕空间扭曲（热浪/冲击波）与软粒子管线 |
| [ADR-0017](./0017-fluid-and-water-rendering-system.md) | `Accepted` | 通用流体与水体渲染系统（`@ure/water` + GPU Gerstner 水面管线 + 焦散/泡沫/岸边交互与水下视角） |
| [ADR-0018](./0018-hiz-temporal-screen-space-reflections.md) | `Accepted` | 基于 Hi-Z 深度金字塔与历史帧稳定的屏幕空间反射（SSR）管线 |
| [ADR-0019](./0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md) | `Accepted` | Unified Screen-Space Data Pipeline, Lightweight Render Graph, Transparent Sorting & GPU Pass Profiling (Phase 1) |
| [ADR-0020](./0020-csm-contact-shadows-volumetric-fog-and-decals.md) | `Accepted` | Cascaded Shadow Maps (CSM), Contact Shadows, Volumetric Fog / Sun Shafts & Depth-Projected Box Decals (Phase 2) |
| [ADR-0021](./0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md) | `Accepted` | Temporal Anti-Aliasing (TAA), L2 Spherical Harmonics Light Probe GI & Cinematic HDR Post-Processing (Phase 3) |
| [ADR-0022](./0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md) | `Accepted` | Composable VFX Subsystem (`@ure/vfx`), Subsurface Scattering, Surface Dissolve/Hologram, Arcane Portals & Volumetric Sky Clouds (Phase 4) |
| [ADR-0023](./0023-natural-world-dynamics-grass-cloth-and-wind-trees.md) | `Accepted` | Natural World Dynamics — Global Wind Field, PBD Cloth, GPU-Instanced Interactive Grass & Hierarchical Wind Trees (Phase 5) |
| [ADR-0024](./0024-nextgen-particles-ribbons-and-elemental-vfx.md) | `Accepted` | Next-Gen Stylized Particle Pipeline, Camera-Facing HDR Ribbons, and Elemental VFX (Ice / Fire / Lightning) |
| [ADR-0025](./0025-dota2-terrain-splat-stylized-materials-and-gtao.md) | `Accepted` | 4-Layer Height-Blended Terrain Material, Stylized PBR Material Kit & Half-Res Bilateral GTAO (Phase 7) |
| [ADR-0026](./0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md) | `Accepted` | 32-Light UBO (Point + Spot), Dual-LUT 3D Color Grading & Day/Night Cycle, and Generic GPU Instanced Meshes (Phase 8) |
| [ADR-0027](./0027-navigation-world-hud-and-web-audio-backend.md) | `Accepted` | 零 GC 寻路避障子系统 `@ure/nav`、世界空间血条飘字与 Web Audio 空间音频后端（Phase 9） |
| [ADR-0028](./0028-moba-tactical-input-and-interaction-framework.md) | `Accepted` | 可复用 MOBA / RTS 语义输入与战术交互框架（`@ure/input`） |
| [ADR-0029](./0029-webgpu-parity-lab.md) | `Accepted` | 双后端画面对照与 WebGPU 调试线管线 |
| [ADR-0030](./0030-webgpu-forward-mesh.md) | `Accepted` | WebGPU 静态网格与基础 PBR |
| [ADR-0031](./0031-webgpu-lights-and-shadows.md) | `Accepted` | WebGPU 动态光源与方向光阴影 |
| [ADR-0032](./0032-webgpu-instancing-and-skinning.md) | `Accepted` | WebGPU 网格实例化、线性混合蒙皮与投影 |
| [ADR-0033](./0033-webgpu-terrain.md) | `Accepted` | WebGPU 四层地形、悬崖投影与视差遮蔽 |
| [ADR-0034](./0034-webgpu-sky-and-textures.md) | `Accepted` | WebGPU 多级纹理、法线贴图与程序化天空 |
| [ADR-0035](./0035-webgpu-hdr-postprocess.md) | `Accepted` | WebGPU HDR 合成与抗锯齿 |
| [ADR-0036](./0036-webgpu-snapshots-refraction-particles.md) | `Accepted` | WebGPU 场景抓帧、透镜折射与软粒子 |
| [ADR-0037](./0037-webgpu-optical-effects.md) | `Accepted` | WebGPU 平面水面、护盾与屏幕空间扭曲 |
| [ADR-0038](./0038-webgpu-ocean.md) | `Accepted` | WebGPU 动态海洋与水下合成 |
| [ADR-0039](./0039-webgpu-decals.md) | `Accepted` | WebGPU 深度投影贴花与战术指示 |
| [ADR-0040](./0040-webgpu-cascade-overlay-and-ocean.md) | `Accepted` | WebGPU 瀑布、世界遮罩与海洋示例回退 |
| [ADR-0041](./0041-webgpu-surface-mrt.md) | `Accepted` | WebGPU 表面附件与贴花混合 |
| [ADR-0042](./0042-webgpu-hiz.md) | `Accepted` | WebGPU 保守深度金字塔 |
| [ADR-0043](./0043-webgpu-temporal-ssr.md) | `Accepted` | WebGPU 屏幕空间反射与时域合成 |
| [ADR-0044](./0044-webgpu-wet-surfaces-and-showcase.md) | `Accepted` | WebGPU 湿润表面与反射示例 |
| [ADR-0045](./0045-webgpu-gtao.md) | `Accepted` | WebGPU 半分辨率 GTAO |
| [ADR-0046](./0046-webgpu-contact-and-volumetric-fog.md) | `Accepted` | WebGPU 接触阴影与体积雾 |
| [ADR-0047](./0047-webgpu-taa.md) | `Accepted` | WebGPU 时域抗锯齿、相机运动矢量与 CAS 锐化 |
| [ADR-0048](./0048-webgpu-dof.md) | `Accepted` | WebGPU 线性 HDR 景深 |
| [ADR-0049](./0049-webgpu-probe-gi.md) | `Accepted` | WebGPU 球谐光照探针 |
| [ADR-0050](./0050-webgpu-stylized-pbr.md) | `Accepted` | WebGPU 风格化 PBR 材质 |
| [ADR-0051](./0051-webgpu-mesh-parallax.md) | `Accepted` | WebGPU 普通网格视差遮蔽 |
| [ADR-0052](./0052-webgpu-subsurface.md) | `Accepted` | WebGPU 网格次表面散射 |
| [ADR-0053](./0053-webgpu-dissolve.md) | `Accepted` | WebGPU 网格溶解和同步阴影 |
| [ADR-0054](./0054-webgpu-hologram.md) | `Accepted` | WebGPU 网格全息投影 |
| [ADR-0055](./0055-webgpu-portal.md) | `Accepted` | WebGPU 传送门折射 |
| [ADR-0056](./0056-webgpu-ribbons.md) | `Accepted` | WebGPU 相机朝向 HDR 条带与共享深度 |
| [ADR-0057](./0057-webgpu-particle-fx.md) | `Accepted` | WebGPU 速度拉伸与元素粒子 |
| [ADR-0058](./0058-webgpu-vfx-showcase.md) | `Accepted` | WebGPU 特效广场与双后端交互验收 |
| [ADR-0059](./0059-webgpu-dynamic-mesh.md) | `Accepted` | WebGPU 动态网格与布料投影 |
| [ADR-0060](./0060-webgpu-foliage-wind.md) | `Accepted` | WebGPU 风动树木与同步投影 |
| [ADR-0061](./0061-webgpu-interactive-grass.md) | `Accepted` | WebGPU 实例化交互草地 |
| [ADR-0062](./0062-webgpu-nature-showcase.md) | `Accepted` | WebGPU 自然示例与共享云影 |
| [ADR-0063](./0063-webgpu-atmosphere-showcase.md) | `Accepted` | WebGPU 大气示例、画质切换与台阶拾取 |
| [ADR-0064](./0064-webgpu-ibl-probe.md) | `Accepted` | WebGPU 解析 IBL 展示台与能力面板 |
| [ADR-0065](./0065-webgpu-elevation-arena.md) | `Accepted` | WebGPU 地形竞技场、视野迷雾与地形拾取 |
| [ADR-0066](./0066-webgpu-playground-and-device-recovery.md) | `Accepted` | Playground 主场景后端选择与 WebGPU 设备恢复 |
| [ADR-0067](./0067-webgpu-world-and-app-recovery.md) | `Accepted` | 第七世界后端选择与应用恢复 |
| [ADR-0068](./0068-webgpu-pass-timing.md) | `Accepted` | 可选 WebGPU 硬件计时 |
| [ADR-0069](./0069-mesh-recovery.md) | `Accepted` | 动态网格恢复与写入确认 |
| [ADR-0070](./0070-terrain-edit-invalidation.md) | `Accepted` | 高度图编辑与分块缓存同步 |
| [ADR-0071](./0071-terrain-submissions.md) | `Accepted` | 应用侧地形上传与句柄生命周期 |
| [ADR-0072](./0072-sphere-box-sweep.md) | `Accepted` | 快速球体与静态盒体的可选扫掠 |
| [ADR-0073](./0073-spatial-hash-storage.md) | `Accepted` | 空间哈希广相的存储与去重 |
| [ADR-0074](./0074-disposal-during-initialization.md) | `Accepted` | 初始化中释放实例 |
| [ADR-0075](./0075-planar-two-bone-ik.md) | `Accepted` | 平面双骨逆向运动学 |
| [ADR-0076](./0076-procedural-seascape.md) | `Accepted` | 正交与侧视镜头的程序化海天背景 |
| [ADR-0077](./0077-singularity-sky.md) | `Superseded by ADR-0078` | 奇点天空与背景引力透镜 |
| [ADR-0078](./0078-null-geodesics-and-viscous-disk.md) | `Accepted` | Schwarzschild 光线积分与黏性薄盘 |
| [ADR-0079](./0079-kerr-torus-and-transfer.md) | `Accepted` | Kerr 固定背景、三维磁流体与辐射输运 |
| [ADR-0080](./0080-paper-pigment-and-coastal-water.md) | `Accepted` | 纸面合成、湿颜料与正交海面 |
| [ADR-0081](./0081-graphics-contracts.md) | `Superseded by ADR-0143` | 分离图形算法契约、着色器编译与硬件执行 |
| [ADR-0082](./0082-webgpu-black-hole.md) | `Accepted` | WebGPU 黑洞引力透镜与吸积盘 |
| [ADR-0083](./0083-webgpu-lit-basic.md) | `Accepted` | WebGPU 基础光照材质 |
| [ADR-0084](./0084-webgpu-mesh-topology.md) | `Accepted` | WebGPU 网格图元与可选顶点属性 |
| [ADR-0085](./0085-webgpu-packed-vertices.md) | `Accepted` | WebGPU 整数顶点属性与动态更新 |
| [ADR-0086](./0086-packed-position-bounds.md) | `Accepted` | 整数位置包围体与设备恢复 |
| [ADR-0087](./0087-dynamic-texture-recovery.md) | `Accepted` | 动态纹理更新与设备恢复 |
| [ADR-0088](./0088-webgpu-texture-retry.md) | `Accepted` | WebGPU 纹理创建失败与设备恢复重试 |
| [ADR-0089](./0089-webgpu-target-retry.md) | `Accepted` | 渲染目标创建失败后的资源回收与重试 |
| [ADR-0090](./0090-standalone-graphics-entry.md) | `Accepted` | Seven Graphics 独立图形入口（创建、绘制、恢复与释放） |
| [ADR-0091](./0091-lightweight-core-graphics-path.md) | `Accepted` | Seven Graphics 轻量化核心渲染路径（必需资源与可选通道分离） |
| [ADR-0092](./0092-hdr-cubemap-ibl-and-multiscatter.md) | `Accepted` | HDR 环境立方体、GGX 预过滤、BRDF LUT 与多次散射 IBL（P7） |
| [ADR-0093](./0093-capability-selection-and-replayable-optimization.md) | `Accepted` | 能力驱动的候选实现批量选择与可重放回滚 |
| [ADR-0094](./0094-webgpu-compute-ibl-production-pipeline.md) | `Accepted` | 生产级 WebGPU Compute IBL 烘焙与能力门控自动接入 |
| [ADR-0095](./0095-compressed-textures-and-capability-selection.md) | `Accepted` | 硬件压缩纹理上传（BC7 / ASTC / ETC2）与能力门控选型 |
| [ADR-0096](./0096-standalone-graphics-library-package.md) | `Accepted` | 独立轻量图形门面包 `@ure/graphics`（JS / TS 双兼容与子路径按需导出） |
| [ADR-0097](./0097-particle-shader-specialization-and-half-res-particles.md) | `Accepted` | 粒子着色器管线特化与双后端半分辨率透明粒子通道 |
| [ADR-0098](./0098-anisotropy-polygon-offset-and-geometry-ops.md) | `Accepted` | 纹理各向异性过滤、材质深度偏移与 `@ure/geometry` 基础建模工具集 |
| [ADR-0099](./0099-alpha-mask-shadows-transparent-instancing-srgb-and-bvh.md) | `Accepted` | 双后端 Alpha-Mask 阴影裁剪、透明实例化排序、硬件 sRGB 纹理、ShadowMaterial 与 `@ure/geometry` 曲线/BVH |
| [ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md) | `Accepted` | 离屏 HDR MSAA（4×）、MRT/深度 Resolve、`alphaToCoverage` 与尺度无关接触阴影 |
| [ADR-0101](./0101-geometry-attributes-primitives-and-spatial-ops.md) | `Accepted` | `@ure/geometry` 扩展顶点属性、参数化体素、拓扑工具与空间加速升级 |
| [ADR-0102](./0102-core-material-parity-msaa-and-graphics-sdk.md) | `Accepted` | Core 渲染路径对齐（材质/MSAA）与 `@ure/graphics` 门面补齐 |
| [ADR-0103](./0103-gltf-extensions-det-cull-flip-pbr-ext-and-vertex-attribs.md) | `Accepted` | glTF 扩展解析、运行期负缩放剔除翻转、顶点属性与 PBR 扩展 |
| [ADR-0104](./0104-compute-particles-and-instanced-emissive.md) | `Accepted` | WebGPU Compute 粒子管线与 `InstancedMesh` 每实例热辐射通道（`URE-0039`） |
| [ADR-0105](./0105-solid-csg-boolean-operations.md) | `Accepted` | `@ure/geometry` 实体 CSG 布尔运算内核（双精度迭代 BSP） |
| [ADR-0106](./0106-graphics-session-contract-hardening.md) | `Accepted` | NUC13 压力样本驱动的 `GraphicsSession` 契约加固 |
| [ADR-0107](./0107-feather-material-and-custom-vertex-streams.md) | `Accepted` | 程序化羽毛材质模型与通用自定义顶点流 |
| [ADR-0108](./0108-gpu-skinning-128-joints.md) | `Accepted` | GPU 蒙皮骨骼上限提升至 128（WebGL2 统一缓冲 + WebGPU 统一缓冲） |
| [ADR-0109](./0109-gltf-ext-texture-webp-and-branch-glb.md) | `Accepted` | glTF `EXT_texture_webp` 纹理解析与蜂鸟示例 `branch.glb` / 加载线稿 |
| [ADR-0110](./0110-pipeline-prewarm-and-async-compilation.md) | `Accepted` | 公共管线预热 API 与 WebGPU 异步管线编译 |
| [ADR-0111](./0111-custom-render-pass-and-dual-scene-reveal.md) | `Accepted` | 公开自定义 `RenderPass` 编排与双场景实时 Overlay / Reveal 管线 |
| [ADR-0112](./0112-material-shader-extensions.md) | `Accepted` | 用户材质着色器扩展（`MaterialShaderExtension`） |
| [ADR-0113](./0113-local-clipping-planes-and-material-overrides.md) | `Accepted` | 局部世界空间裁剪平面与材质/提交临时覆写（`GAP-R03`） |
| [ADR-0114](./0114-spatial-audio-buses-doppler-and-procedural-generators.md) | `Accepted` | 空间音频总线、多普勒效应、空气吸收/背向遮蔽与自定义程序化 PCM 生成器 |
| [ADR-0115](./0115-gltf-gpu-resource-builder.md) | `Accepted` | 通用 glTF → GPU 资源构建器（`GAP-A01`） |
| [ADR-0116](./0116-material-wireframe-and-line-stats.md) | `Accepted` | 材质线框开关（`Material.wireframe`）、线网格工具与线图元统计（`GAP-R04` / `GAP-Q02`） |
| [ADR-0117](./0117-cross-backend-frame-capture.md) | `Accepted` | 跨后端帧抓取与异步像素回读接口（`captureFrame`） |
| [ADR-0118](./0118-material-alpha-map-and-vertex-alpha.md) | `Accepted` | 材质独立透明贴图（`alphaMap`）与可选顶点 Alpha（`useVertexAlpha`） |
| [ADR-0119](./0119-async-worker-asset-parsing.md) | `Accepted` | 后台线程池异步资产解析（`AsyncAssetParser` / GLB & KTX2） |
| [ADR-0120](./0120-graphics-capability-layering.md) | `Accepted` | `@ure/graphics` 能力分层与 `@ure/graphics/advanced` 高级子路径 |
| [ADR-0121](./0121-billboard-dof-bokeh-and-depth-write.md) | `Accepted` | 粒子 Billboard 景深散景（Bokeh）、可选深度写入与 Unlit 片元扩展钩子 |
| [ADR-0122](./0122-postprocess-agx-neutral-grading-and-physical-dof.md) | `Accepted` | AgX / Khronos PBR Neutral Tone Mapping, White-Balance RGB, Lift/Gamma/Gain Grading & Physical DOF |
| [ADR-0123](./0123-multi-directional-lighting.md) | `Accepted` | Multi-Directional Lighting (Key + up to 3 Extra Directional Lights) |
| [ADR-0124](./0124-local-spot-and-point-light-shadows.md) | `Accepted` | Dynamic Spot & Point Light Shadows (4×4 Square Atlas) |
| [ADR-0125](./0125-texture3d-and-voxel-ibl-occlusion.md) | `Accepted` | Native 3D Textures & Voxelized IBL Directional Occlusion |
| [ADR-0126](./0126-webgl2-lazy-shader-compilation-and-parallel-prewarm.md) | `Accepted` | WebGL2 内置着色器延迟编译与 `KHR_parallel_shader_compile` 并行预热 |
| [ADR-0127](./0127-render-lod-and-static-batching.md) | `Accepted` | 离散 LOD 选择与静态网格合批 |
| [ADR-0128](./0128-multiscale-hdr-bloom-pyramid.md) | `Accepted` | 多级 HDR Bloom 金字塔 |
| [ADR-0129](./0129-camera-motion-blur.md) | `Accepted` | 深度重投影相机运动模糊 |
| [ADR-0130](./0130-instanced-vat-skinning.md) | `Accepted` | GPU 实例化骨骼动画纹理蒙皮（Bone-Palette VAT） |
| [ADR-0131](./0131-animation-keyframe-events.md) | `Accepted` | 通用动画关键帧事件系统 |
| [ADR-0132](./0132-world-hud-and-minimap-module.md) | `Accepted` | 无头世界空间血条飘字与战争迷雾小地图模块 |
| [ADR-0133](./0133-surface-sampling-and-instanced-strands.md) | `Accepted` | 表面面积加权采样 `MeshSurfaceSampler` 与双后端 GPU 实例化微卡片/丝状毛发管线 |
| [ADR-0134](./0134-terrain-splat-aspect-shore-wetness-and-lit-water.md) | `Accepted` | Terrain Splat Aspect, Shoreline Wetness, Lit River Water & River Cobble Preset |
| [ADR-0135](./0135-dual-biome-terrain-atlas-and-painterly-material-library.md) | `Accepted` | Dual-Biome `4×2` Terrain Splat Atlas & Image-Faithful Painterly PBR Material Library |
| [ADR-0136](./0136-river-flow-advection-canopy-occlusion-and-graphics-facade-expansion.md) | `Accepted` | Obstacle-Deflected River Flow Advection, Canopy Occlusion, Submerged Light Scattering & `@ure/graphics` Facade Expansion |
| [ADR-0137](./0137-instanced-material-shader-extensions.md) | `Accepted` | 实例化网格 `MaterialShaderExtension` WebGL2 对齐与 `extModel` 顶点钩子 |
| [ADR-0138](./0138-dielectric-water-specular-and-local-debug-views.md) | `Accepted` | 介电水体 Fresnel 加权镜面、夜间体积可读性与本地九视图诊断层 |
| [ADR-0139](./0139-moba-audio-events-mixer-spatial-reverb-and-dynamic-music.md) | `Accepted` | MOBA 级游戏音频事件、7 总线混音、优先级声部池、空间混响与动态音乐 |
| [ADR-0140](./0140-governance-convergence-and-tier0.md) | `Accepted` | 治理收敛、任务/覆盖解耦与 Tier 0 出口标准 |
| [ADR-0141](./0141-graphics-alpha-single-package-distribution.md) | `Accepted` | `@seven-engine/graphics` Alpha 单包自包含分发与零 `workspace:*` 产物 |
| [ADR-0142](./0142-renderer-core-subpath-boundaries-and-example-quarantine.md) | `Accepted` | `@ure/renderer-core` 子路径边界拆分与单示例契约隔离 |
| [ADR-0143](./0143-core-full-boundary-and-p4-shader-parity.md) | `Accepted` | Core/Full 双层产品边界与 P4 着色器单源化/漂移门禁复审 |
| [ADR-0144](./0144-complete-async-pipeline-prewarm.md) | `Accepted` | Full-Pass Async Pipeline Prewarm Coverage (Water, Grass, Decals, GTAO, Half-Res Particles, Distortion Warp, Debug Lines) |
| [ADR-0145](./0145-render-queue-material-sorting-and-per-cascade-shadow-culling.md) | `Accepted` | RenderQueue Material/Pipeline Sorting, Per-Cascade Shadow Frustum Culling & Zero-Alloc Draw Command Reuse |
| [ADR-0146](./0146-webgpu-single-encoder-and-dynamic-uniform-ring.md) | `Accepted` | WebGPU Single-Encoder Frame Submission, Explicit Pipeline Layouts & Dynamic Uniform Ring |
| [ADR-0147](./0147-webgl2-scene-ubo-and-texture-state-caching.md) | `Accepted` | WebGL2 Shared `SceneBlock` UBO, Sampler-Unit Caching & Texture State Cache |
| [ADR-0148](./0148-polar-viewshed-fast-path-and-audio-runtime-alloc-elimination.md) | `Accepted` | 极坐标视野求解器零分配快速路径与音频热路径零分配 |
| [ADR-0149](./0149-refraction-shader-extensions.md) | `Accepted` | Optical Refraction Shader Extensions (`isRefractive`) |
