# AGENTS.md — Universal Realtime Engine (URE) AI 工程协作指南

本文件为所有参与本仓库开发的 AI Coding Agent 与工程师提供高信噪比上下文。开始任何修改前，请先阅读本文件与 [URE-TD-001.md](./docs/architecture/URE-TD-001.md)。

长期设计、开发、验收与维护遵循 [URE-PLAN-001](./docs/architecture/URE-PLAN-001.md)。开始一轮工作时按[迭代手册](./docs/development/agent-iteration.md)核对范围、契约与证据。用户指定的任务或在途专项优先。通用维护任务从[任务队列](./docs/development/engine-tasks.json)选择，运行 `node tools/engine-plan.mjs --next` 可只读查看首选项、依赖和在途工作。队列不授予 Git 操作或发布权限。

**2026-12-19 交接**　从 [Seven Graphics 当前进度与接手任务](./docs/graphics/HANDOFF.md) 恢复（**P0–P11 全阶段闭环 + ADR-0097..0105 全套引擎与 `@ure/geometry` / `@ure/graphics` 升级 + 实体 CSG + `URE-0039` 接入 `@ure/example-three-body` (`https://ure-three-body.pages.dev`) + `@ure/example-nuc13-explorer` 机箱拆解展品 (`https://ure-nuc13-explorer.pages.dev`) + 三体地表大气修正 + 官网上新 (`https://ure-engine.pages.dev`)；队列 39 项 `Eligible 0`；本地领先远端 6 个提交待推送**），按任务队列复核历史证据。

Seven Graphics 专项从[研发路线与交接](./docs/graphics/README.md)进入。[P0 分层与交接](./docs/graphics/P0-boundaries.md)定义实验边界，`pnpm check:graphics` 可重放契约反例。先区分已验证的数值、尚待验证的 GPU 行为和架构提案。实验编号与队列任务号分别记录，首项为 [G001 / URE-0015](./docs/graphics/G001-ggx.md)。

2026-12-14 至 2027-01-12 的通用维护安排见[首期 30 天完善计划](./docs/development/engine-plan-2026-12.md)。期满后按队列和复审结果重新排期。

---

## 1. 核心架构目标

1. **高性能优先**：热路径零隐式对象分配、零 `EventBus` 逐实体广播、优先 `Float32Array` / `out` 参数 / `ObjectPool`。
2. **全尺寸设备兼容**：所有布局、相机、渲染与输入逻辑基于 `ViewportMetrics`（逻辑尺寸、受控 DPR、物理像素、安全区、横竖屏）与 `QualityProfile`，严禁假设固定分辨率或直接耦合 `window`。
3. **极低耦合与可替换性**：模块之间仅通过强类型 `ModuleToken<T>` 与稳定公共契约交互；物理、渲染、音频、资源、地形、动画等系统必须支持内部子组件独立升级或整体替换，跨系统同步由独立 Adapter 承担。
4. **AI 友好结构**：一文件一职责（建议 100–300 行，超过 400 行需评估拆分）、扁平目录、无头可测试、黑盒契约测试、全自动化门禁。

---

## 2. 仓库地图与允许的依赖 DAG

> 规则：依赖必须严格单向，禁止循环依赖，禁止跨包深路径导入（只能从包根 `@ure/*` 导入）。

| Package                | 路径                       | 允许依赖的内部包                                                                                                                  | 禁止事项                                                            |
| ---------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `@ure/math`            | `packages/math`            | `[]`（零依赖底座）                                                                                                                | 禁止 DOM / WebGL2 / Node 专属 API                                   |
| `@ure/core`            | `packages/core`            | `[]`（零第三方运行时依赖）                                                                                                        | 禁止 WebGL2 / Renderer / Physics 具体实现 / UI 框架                 |
| `@ure/ecs`             | `packages/ecs`             | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Scene / Renderer / Physics / DOM 与具体游戏业务            |
| `@ure/geometry`        | `packages/geometry`        | `[@ure/math]`                                                                                                                     | 禁止绑定材质/Shader/WebGL2/DOM                                      |
| `@ure/scene`           | `packages/scene`           | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Renderer/Physics 具体实现与游戏业务规则                    |
| `@ure/camera`          | `packages/camera`          | `[@ure/math, @ure/core]`                                                                                                          | 禁止直接依赖 DOM/Scene/Renderer                                     |
| `@ure/input`           | `packages/input`           | `[@ure/math, @ure/core]`                                                                                                          | 禁止暴露 DOM 事件到核心模拟与业务，禁止依赖 Renderer                |
| `@ure/physics`         | `packages/physics`         | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Scene / Renderer / Geometry / DOM；全管线接口化            |
| `@ure/nav`             | `packages/nav`             | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Scene / Renderer / Terrain / Physics / DOM；零 GC 寻路避障 |
| `@ure/animation`       | `packages/animation`       | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Scene / Renderer / Assets / DOM；零分配姿态与蒙皮          |
| `@ure/terrain`         | `packages/terrain`         | `[@ure/math, @ure/core, @ure/geometry]`                                                                                           | 禁止依赖 Scene / Renderer / Physics / DOM；精确高度与 LOD           |
| `@ure/water`           | `packages/water`           | `[@ure/math, @ure/core, @ure/geometry]`                                                                                           | 禁止依赖 Scene / Renderer / Physics / DOM；Gerstner 与涟漪          |
| `@ure/dynamics`        | `packages/dynamics`        | `[@ure/math, @ure/core, @ure/geometry]`                                                                                           | 禁止依赖 Scene / Renderer / Physics / DOM；风场、布料、草地、树木   |
| `@ure/particles`       | `packages/particles`       | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Scene / Renderer / Physics / DOM；零 GC SoA 粒子           |
| `@ure/audio`           | `packages/audio`           | `[@ure/math, @ure/core]`                                                                                                          | 禁止依赖 Renderer / Scene / DOM；可插拔空间音频后端                 |
| `@ure/debug`           | `packages/debug`           | `[@ure/math, @ure/core]`                                                                                                          | 禁止成为其他系统前置依赖，禁止依赖 Renderer / Physics 实现          |
| `@ure/assets`          | `packages/assets`          | `[@ure/math, @ure/core, @ure/geometry]`                                                                                           | 禁止耦合 WebGL2/DOM，输出后端无关 CPU 资产数据                      |
| `@ure/renderer-core`   | `packages/renderer-core`   | `[@ure/math, @ure/core, @ure/geometry]`                                                                                           | 禁止引用 WebGL2/WebGPU/DOM、Scene 或 Physics 实现                   |
| `@ure/vfx`             | `packages/vfx`             | `[@ure/math, @ure/core, @ure/geometry, @ure/renderer-core]`                                                                       | 禁止引用 WebGL2/DOM/Scene/Physics，纯数据可组合特效编排             |
| `@ure/renderer-webgl2` | `packages/renderer-webgl2` | `[@ure/core, @ure/renderer-core]`                                                                                                 | 唯一允许调用 WebGL2 API 的渲染后端，仅通过令牌暴露                  |
| `@ure/renderer-webgpu` | `packages/renderer-webgpu` | `[@ure/core, @ure/renderer-core]`                                                                                                 | 唯一允许调用 WebGPU API 的渲染后端原型，仅通过令牌暴露              |
| `@ure/graphics`        | `packages/graphics`        | `[@ure/math, @ure/core, @ure/geometry, @ure/camera, @ure/assets, @ure/renderer-core, @ure/renderer-webgl2, @ure/renderer-webgpu]` | 独立轻量图形门面库（JS/TS 兼容、子路径 Tree-Shake、零三方依赖）     |

_(随 M1–M7 推进，每新增一个包必须同步更新本表与 `tools/check-architecture.mjs` 中的依赖白名单。)_

---

## 3. 不可破坏的架构不变量（Invariants）

1. **数学约定（[ADR-0001](./docs/adr/0001-math-conventions.md)）**：右手坐标系、Y 轴向上、列主序矩阵（`Float32Array`）、弧度制、单位四元数 `(x, y, z, w)`。
2. **零全局可变单例**：引擎实例状态全部归属 `Engine` / `EngineContext`，允许同进程同时运行多个隔离的 `Engine` 实例（便于并发测试与多视口）。
3. **严格 TypeScript**：禁止 `any`、禁止无依据的类型断言、禁止用 `// @ts-ignore` 或跳过测试来掩盖问题。
4. **冷热路径分离**：`EventBus` 仅用于生命周期、状态切换、配置变更等低频事件；每帧高频数据使用连续数组、引用视图或直接系统调用。
5. **模块边界不可穿透**：Physics 不依赖 Renderer/Scene；Renderer 不依赖 Physics/具体 WebGL2 类型（Renderer Core 与 WebGL2 Backend 分离）；Core 不依赖任何上层系统或 UI 框架。
6. **无头确定性**：非 GPU 绘制逻辑必须可通过注入 `Clock`、`SeededRandom`、`ManualFrameDriver` 在 Node/Vitest 下 100% 确定性运行。
7. **ADR 机制**：凡涉及核心模块职责、公共 API、数据存储布局、渲染/物理/后端边界或第三方核心依赖变更，必须新增 `docs/adr/NNNN-*.md`。

---

## 4. 变更与重构标准流程

1. **读边界再动手**：先读目标包的 `README.md`、公共入口 `src/index.ts` 及关联 ADR。
2. **契约先行**：若扩展或重构子系统内部实现（如更换物理 BroadPhase 或 Solver），先保持/完善公开契约与 `*.contract.test.ts`，再替换内部实现。
3. **小步提交、全量校验**：每次改动后必须运行一键门禁命令并确认全部通过：
   ```bash
   pnpm verify
   ```
   （包含：`check:arch` 架构边界检查 + `check:graphics` 图形契约 + `typecheck` + `lint` + `format:check` + `test`）
4. **性能敏感改动**：修改 `@ure/math`、时间循环、物理、渲染提交等热点路径时，必须运行 `pnpm bench` 对比性能基线，确认无明显退化。

---

## 5. 文档与规范索引

- 总体技术架构：[docs/architecture/URE-TD-001.md](./docs/architecture/URE-TD-001.md)
- 能力缺口与 WebGPU 路线（长期记忆，接手渲染任务先读）：[docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)
- ADR 列表：[docs/adr/](./docs/adr/)
  - [ADR-0001](./docs/adr/0001-math-conventions.md) — 自研 Math 与空间/矩阵约定
  - [ADR-0002](./docs/adr/0002-monorepo-conventions.md) — Monorepo、命名空间与依赖规范
  - [ADR-0003](./docs/adr/0003-ai-native-low-coupling-and-responsive-architecture.md) — 高性能、多尺寸兼容、低耦合与 AI-Native 工程规范
  - [ADR-0004](./docs/adr/0004-m1-rendering-and-subsystem-boundaries.md) — M1 扁平依赖 DAG、渲染后端解耦边界与分阶段策略
  - [ADR-0005](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md) — 自研低耦合物理引擎 `@ure/physics` 架构与可插拔管线契约
  - [ADR-0006](./docs/adr/0006-m2-pbr-shadows-and-postprocess-architecture.md) — M2 PBR 材质、点光源、方向光 PCF 阴影与后处理管线架构
  - [ADR-0007](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md) — 自研低耦合骨骼动画系统 `@ure/animation` 与双路蒙皮架构
  - [ADR-0008](./docs/adr/0008-terrain-and-sky-environment-architecture.md) — 通用分块地形系统 `@ure/terrain` 与程序化大气天空管线架构
  - [ADR-0009](./docs/adr/0009-particles-instancing-and-advanced-postprocess.md) — 低耦合粒子系统 `@ure/particles`、GPU Instancing、Transform Feedback 与 Bloom/FXAA 后处理管线
  - [ADR-0010](./docs/adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md) — M6 资源管线（KTX2 / glTF 优化）、`@ure/debug` 调试剖析与 `@ure/audio` 空间音频架构
  - [ADR-0011](./docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md) — M7 WebGPU 后端原型、Worker 后台计算管线与移动端自适应优化架构
  - [ADR-0012](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md) — 轻量稀疏集 ECS `@ure/ecs`、地形高度场碰撞体与碰撞/触发器生命周期事件架构
  - [ADR-0013](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md) — 动画状态机、地形通视场（Viewshed）、动态纹理增量更新与世界空间投影遮罩架构
  - [ADR-0014](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md) — 场景背景抓帧、可采样深度与通用透镜式光学折射管线（阶段 A）
  - [ADR-0015](./docs/adr/0015-singularity-field-and-screen-space-distortion-pipeline.md) — 物理奇点引力场、粒子力场采样与半分辨率屏幕空间光学扭曲管线（阶段 B）
  - [ADR-0016](./docs/adr/0016-planar-refraction-shields-heatwaves-and-soft-particles.md) — 深度感知光学表面（面折射/护盾气泡）、多模式屏幕空间扭曲（热浪/冲击波）与软粒子管线
  - [ADR-0017](./docs/adr/0017-fluid-and-water-rendering-system.md) — 通用流体与水体渲染系统（`@ure/water`、Gerstner 动态波形、焦散、泡沫、岸边交互与水下视角）
  - [ADR-0018](./docs/adr/0018-hiz-temporal-screen-space-reflections.md) — 基于 Hi-Z 深度金字塔与历史帧稳定的屏幕空间反射（SSR）管线
  - [ADR-0019](./docs/adr/0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md) — 统一屏幕空间数据管线（SceneColorPyramid）、轻量 RenderGraph、瞬态目标池、透明排序与硬件 GPU Pass 剖析（Phase 1）
  - [ADR-0020](./docs/adr/0020-csm-contact-shadows-volumetric-fog-and-decals.md) — 级联阴影（2×2 Atlas CSM）、接触阴影、阴影耦合体积光雾与深度投影盒贴花系统（Phase 2）
  - [ADR-0021](./docs/adr/0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md) — 时域抗锯齿（TAA / Motion Vectors / CAS）、L2 球谐光照探针 GI 与电影级 HDR 后处理（Phase 3）
  - [ADR-0022](./docs/adr/0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md) — 可组合 VFX 子系统 `@ure/vfx`、次表面散射（SSS）、表面溶解/全息、空间传送门与程序化体积云（Phase 4）
  - [ADR-0023](./docs/adr/0023-natural-world-dynamics-grass-cloth-and-wind-trees.md) — 自然动态生态子系统 `@ure/dynamics`：统一风场、PBD 布料、GPU 实例化交互草地与三层级风动树木（Phase 5）
  - [ADR-0024](./docs/adr/0024-nextgen-particles-ribbons-and-elemental-vfx.md) — 次世代风格化粒子管线（Dual-Blend 侵蚀 / 3D 速度拉伸 / Curl Noise）、相机朝向 HDR 条带与冰/火/雷元素 VFX（Phase 6）
  - [ADR-0025](./docs/adr/0025-dota2-terrain-splat-stylized-materials-and-gtao.md) — 四层高度混合地形材质、三平面悬崖投影、风格化单位/道具 PBR 与半分辨率双边 GTAO（Phase 7）
  - [ADR-0026](./docs/adr/0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md) — 32 盏动态点/聚光灯 UBO、双 3D LUT 昼夜平滑调色与通用 GPU 实例化网格管线（Phase 8）
  - [ADR-0027](./docs/adr/0027-navigation-world-hud-and-web-audio-backend.md) — 零 GC 寻路避障子系统 `@ure/nav`（A* / FlowField / RVO）、世界空间血条飘字与 Web Audio 空间音频后端（Phase 9）
  - [ADR-0028](./docs/adr/0028-moba-tactical-input-and-interaction-framework.md) — 可复用 MOBA / RTS 语义输入与战术交互框架（上下文路由、鼠标点击拖拽/边缘滚屏、Attack-Move / Hold / Stop、可变技能施法模式与 Dota 2 / LoL 预设）
  - [ADR-0029](./docs/adr/0029-webgpu-parity-lab.md) — 双后端画面对照与 WebGPU 调试线管线
  - [ADR-0030](./docs/adr/0030-webgpu-forward-mesh.md) — WebGPU 静态网格与基础 PBR
  - [ADR-0031](./docs/adr/0031-webgpu-lights-and-shadows.md) — WebGPU 动态光源、单图与级联方向光阴影
  - [ADR-0032](./docs/adr/0032-webgpu-instancing-and-skinning.md) — WebGPU 实例化、蒙皮与投影
  - [ADR-0033](./docs/adr/0033-webgpu-terrain.md) — WebGPU 四层地形、悬崖投影与视差遮蔽
  - [ADR-0034](./docs/adr/0034-webgpu-sky-and-textures.md) — WebGPU 多级纹理、法线贴图、天空与体积云
  - [ADR-0035](./docs/adr/0035-webgpu-hdr-postprocess.md) — WebGPU HDR 合成、Bloom、双 LUT 与 FXAA
  - [ADR-0036](./docs/adr/0036-webgpu-snapshots-refraction-particles.md) — WebGPU 场景抓帧、透镜折射与软粒子
  - [ADR-0037](./docs/adr/0037-webgpu-optical-effects.md) — WebGPU 平面水面、护盾、热浪与冲击波
  - [ADR-0038](./docs/adr/0038-webgpu-ocean.md) — WebGPU 动态海洋与水下合成
  - [ADR-0039](./docs/adr/0039-webgpu-decals.md) — WebGPU 深度投影贴花与战术指示
  - [ADR-0040](./docs/adr/0040-webgpu-cascade-overlay-and-ocean.md) — WebGPU 瀑布、世界遮罩与海洋示例回退
  - [ADR-0041](./docs/adr/0041-webgpu-surface-mrt.md) — WebGPU 表面附件与贴花混合
  - [ADR-0042](./docs/adr/0042-webgpu-hiz.md) — WebGPU 保守深度金字塔与调试视图
  - [ADR-0043](./docs/adr/0043-webgpu-temporal-ssr.md) — WebGPU 屏幕空间反射与时域合成
  - [ADR-0044](./docs/adr/0044-webgpu-wet-surfaces-and-showcase.md) — WebGPU 湿润表面与反射示例
  - [ADR-0045](./docs/adr/0045-webgpu-gtao.md) — WebGPU 半分辨率 GTAO 与双边滤波
  - [ADR-0046](./docs/adr/0046-webgpu-contact-and-volumetric-fog.md) — WebGPU 接触阴影与体积雾
  - [ADR-0047](./docs/adr/0047-webgpu-taa.md) — WebGPU 时域抗锯齿、相机运动矢量与 CAS 锐化
  - [ADR-0048](./docs/adr/0048-webgpu-dof.md) — WebGPU 线性 HDR 景深
  - [ADR-0049](./docs/adr/0049-webgpu-probe-gi.md) — WebGPU 球谐光照探针
  - [ADR-0050](./docs/adr/0050-webgpu-stylized-pbr.md) — WebGPU 风格化 PBR 材质
  - [ADR-0051](./docs/adr/0051-webgpu-mesh-parallax.md) — WebGPU 普通网格视差遮蔽
  - [ADR-0052](./docs/adr/0052-webgpu-subsurface.md) — WebGPU 网格次表面散射
  - [ADR-0053](./docs/adr/0053-webgpu-dissolve.md) — WebGPU 网格溶解和同步阴影
  - [ADR-0054](./docs/adr/0054-webgpu-hologram.md) — WebGPU 网格全息投影
  - [ADR-0055](./docs/adr/0055-webgpu-portal.md) — WebGPU 传送门折射
  - [ADR-0056](./docs/adr/0056-webgpu-ribbons.md) — WebGPU 相机朝向 HDR 条带与共享深度
  - [ADR-0057](./docs/adr/0057-webgpu-particle-fx.md) — WebGPU 速度拉伸与元素粒子
  - [ADR-0058](./docs/adr/0058-webgpu-vfx-showcase.md) — WebGPU 特效广场与双后端交互验收
  - [ADR-0059](./docs/adr/0059-webgpu-dynamic-mesh.md) — WebGPU 动态网格与布料投影
  - [ADR-0060](./docs/adr/0060-webgpu-foliage-wind.md) — WebGPU 风动树木与同步投影
  - [ADR-0061](./docs/adr/0061-webgpu-interactive-grass.md) — WebGPU 实例化交互草地
  - [ADR-0062](./docs/adr/0062-webgpu-nature-showcase.md) — WebGPU 自然示例与共享云影
  - [ADR-0063](./docs/adr/0063-webgpu-atmosphere-showcase.md) — WebGPU 大气示例、画质切换与台阶拾取
  - [ADR-0064](./docs/adr/0064-webgpu-ibl-probe.md) — WebGPU 解析 IBL 展示台与能力面板
  - [ADR-0065](./docs/adr/0065-webgpu-elevation-arena.md) — WebGPU 地形竞技场、视野迷雾与地形拾取
  - [ADR-0066](./docs/adr/0066-webgpu-playground-and-device-recovery.md) — Playground 主场景后端选择与 WebGPU 设备恢复
  - [ADR-0067](./docs/adr/0067-webgpu-world-and-app-recovery.md) — 第七世界后端选择与应用恢复
  - [ADR-0068](./docs/adr/0068-webgpu-pass-timing.md) — WebGPU 可选硬件计时与异步读回
  - [ADR-0069](./docs/adr/0069-mesh-recovery.md) — 动态网格顶点更新所有权与设备恢复语义
  - [ADR-0070](./docs/adr/0070-terrain-edit-invalidation.md) — 地形高度编辑版本失效与局部重建
  - [ADR-0071](./docs/adr/0071-terrain-submissions.md) — 地形块渲染提交对象身份跟踪与旧句柄驱逐
  - [ADR-0072](./docs/adr/0072-sphere-box-sweep.md) — 可选高速球体-静态盒体连续扫掠检测
  - [ADR-0073](./docs/adr/0073-spatial-hash-storage.md) — 空间哈希广相扁平存储与零稳态分配
  - [ADR-0074](./docs/adr/0074-disposal-during-initialization.md) — 异步初始化阶段取消与安全释放语义
  - [ADR-0075](./docs/adr/0075-planar-two-bone-ik.md) — 平面双骨逆向运动学
  - [ADR-0076](./docs/adr/0076-procedural-seascape.md) — 正交与侧视镜头的程序化海天背景
  - [ADR-0077](./docs/adr/0077-singularity-sky.md) — 奇点天空与背景引力透镜
  - [ADR-0078](./docs/adr/0078-null-geodesics-and-viscous-disk.md) — Schwarzschild 光线积分与黏性薄盘
  - [ADR-0079](./docs/adr/0079-kerr-torus-and-transfer.md) — Kerr 固定背景、三维磁流体与辐射输运
  - [ADR-0080](./docs/adr/0080-paper-pigment-and-coastal-water.md) — 纸面合成、湿颜料与正交海面
  - [ADR-0081](./docs/adr/0081-graphics-contracts.md) — 分离图形算法契约、着色器编译与硬件执行（提案）
  - [ADR-0082](./docs/adr/0082-webgpu-black-hole.md) — WebGPU 黑洞引力透镜与吸积盘
  - [ADR-0083](./docs/adr/0083-webgpu-lit-basic.md) — WebGPU 基础光照材质
  - [ADR-0084](./docs/adr/0084-webgpu-mesh-topology.md) — WebGPU 网格图元与可选顶点属性
  - [ADR-0085](./docs/adr/0085-webgpu-packed-vertices.md) — WebGPU 整数顶点属性与动态更新
  - [ADR-0086](./docs/adr/0086-packed-position-bounds.md) — 整数位置包围体与设备恢复
  - [ADR-0087](./docs/adr/0087-dynamic-texture-recovery.md) — 动态纹理更新与设备恢复
  - [ADR-0088](./docs/adr/0088-webgpu-texture-retry.md) — WebGPU 纹理创建失败与设备恢复重试
  - [ADR-0089](./docs/adr/0089-webgpu-target-retry.md) — 渲染目标创建失败后的资源回收与重试
  - [ADR-0090](./docs/adr/0090-standalone-graphics-entry.md) — Seven Graphics 独立图形入口（创建、绘制、恢复与释放）
  - [ADR-0091](./docs/adr/0091-lightweight-core-graphics-path.md) — Seven Graphics 轻量化核心渲染路径（必需资源与可选通道分离）
  - [ADR-0092](./docs/adr/0092-hdr-cubemap-ibl-and-multiscatter.md) — HDR 立方体环境贴图、GGX 预过滤、BRDF LUT 与多次散射 IBL
  - [ADR-0093](./docs/adr/0093-capability-selection-and-replayable-optimization.md) — 能力驱动的候选实现批量选择与可重放回滚
  - [ADR-0094](./docs/adr/0094-webgpu-compute-ibl-production-pipeline.md) — 生产级 WebGPU Compute IBL 烘焙与能力门控自动接入
  - [ADR-0095](./docs/adr/0095-compressed-textures-and-capability-selection.md) — 硬件压缩纹理上传（BC7 / ASTC / ETC2）与能力门控选型
  - [ADR-0096](./docs/adr/0096-standalone-graphics-library-package.md) — 独立轻量图形门面包 `@ure/graphics`（JS / TS 双兼容与子路径按需导出）
  - [ADR-0097](./docs/adr/0097-particle-shader-specialization-and-half-res-particles.md) — 粒子着色器管线特化与双后端半分辨率透明粒子通道
  - [ADR-0098](./docs/adr/0098-anisotropy-polygon-offset-and-geometry-ops.md) — 各向异性过滤、多边形偏移与几何建模运算扩展
  - [ADR-0099](./docs/adr/0099-alpha-mask-shadows-transparent-instancing-srgb-and-bvh.md) — Alpha Mask 阴影、透明实例化网格、sRGB 贴图管线与网格 BVH
  - [ADR-0100](./docs/adr/0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md) — 离屏 HDR 4× MSAA、`alphaToCoverage` 与尺度感知接触阴影
  - [ADR-0101](./docs/adr/0101-geometry-attributes-primitives-and-spatial-ops.md) — `@ure/geometry` 扩展顶点属性、参数体素、曲线/轮廓、OBB、凸包与 TLAS
  - [ADR-0102](./docs/adr/0102-core-material-parity-msaa-and-graphics-sdk.md) — Core 材质对齐、MSAA 与 `@ure/graphics` 层级/轨道控制器升级
  - [ADR-0103](./docs/adr/0103-gltf-extensions-det-cull-flip-pbr-ext-and-vertex-attribs.md) — glTF PBR 扩展解析、负缩放剔除翻转与双端 `TANGENT` / `COLOR_0` / `TEXCOORD_1` 对齐
  - [ADR-0104](./docs/adr/0104-compute-particles-and-instanced-emissive.md) — WebGPU Compute 万级粒子模拟管线与 `InstancedMesh` 每实例热辐射通道（`URE-0039`）
  - [ADR-0105](./docs/adr/0105-solid-csg-boolean-operations.md) — `@ure/geometry` 双精度迭代 BSP 实体 CSG 布尔运算内核
