# AGENTS.md — Universal Realtime Engine (URE) AI 工程协作指南

本文件为所有参与本仓库开发的 AI Coding Agent 与工程师提供高信噪比上下文。开始任何修改前，请先阅读本文件与 [URE-TD-001.md](./docs/architecture/URE-TD-001.md)。

长期设计、开发、验收与维护遵循 [URE-PLAN-001](./docs/architecture/URE-PLAN-001.md)。开始一轮工作时按[迭代手册](./docs/development/agent-iteration.md)核对范围、契约与证据。用户指定的任务或在途专项优先。通用维护任务从[任务队列](./docs/development/engine-tasks.json)选择，运行 `node tools/engine-plan.mjs --next` 可只读查看首选项、依赖和在途工作。队列不授予 Git 操作或发布权限。

**2026-12-19 交接**　从 [Seven Graphics 当前进度与接手任务](./docs/graphics/HANDOFF.md) 恢复（**P0–P11 全阶段闭环 + ADR-0097..0105 全套引擎与 `@ure/geometry` / `@ure/graphics` 升级 + 实体 CSG + `URE-0039` 接入 `@ure/example-three-body` (`https://ure-three-body.pages.dev`) + `@ure/example-nuc13-explorer` 机箱拆解展品 (`https://ure-nuc13-explorer.pages.dev`) + 三体地表大气修正 + 官网上新 (`https://ure-engine.pages.dev`)；队列 39 项 `Eligible 0`**），按任务队列复核历史证据。

Seven Graphics 专项从[研发路线与交接](./docs/graphics/README.md)进入。[P0 分层与交接](./docs/graphics/P0-boundaries.md)定义实验边界，`pnpm check:graphics` 可重放契约反例。先区分已验证的数值、尚待验证的 GPU 行为和架构提案。实验编号与队列任务号分别记录，首项为 [G001 / URE-0015](./docs/graphics/G001-ggx.md)。

2026-12-14 至 2027-01-12 的通用维护安排见[首期 30 天完善计划](./docs/development/engine-plan-2026-12.md)。期满后按队列和复审结果重新排期。

2026-12-23 补充：蜂鸟示例 [apps/examples/feather-bird](./apps/examples/feather-bird/README.md)（`pnpm demo:feather-bird`，`http://127.0.0.1:5188/`）已在 12-22 全场景移植基础上接入 ADR-0110..0125 的新引擎能力：`prewarm()` 异步管线预热与实时双场景 `SceneOverlayRenderPass` Reveal（ADR-0110/0111）、`MaterialShaderExtension`（树枝逐顶点弯曲 + 阴影、林冠背景球、眼睛高光，ADR-0112）、真实局部裁剪平面与 `SubmissionOverrideBuilder` 的 `H` 头部剖切（ADR-0113）、`@ure/audio` 纯程序化空间声景（ADR-0114）、`buildGltfResources`（ADR-0115）、billboard 散景/深度写（ADR-0121）、多方向光（ADR-0123）。引擎侧另完成 `AgX`/`Khronos PBR Neutral`/白平衡/Lift-Gamma-Gain/物理薄透镜 DOF（ADR-0122）、聚光/点光方形图集阴影（ADR-0124）、原生 3D 纹理与体素 IBL（ADR-0125，`ibl-probe` 接入）、线框/线统计（ADR-0116）、`captureFrame`（ADR-0117）、`alphaMap`/`useVertexAlpha`（ADR-0118）、`AsyncAssetParser`（ADR-0119）与 `@ure/graphics/advanced`（ADR-0120）。移植缺口清单 [feather-bird-port-gaps.md](./docs/graphics/feather-bird-port-gaps.md) 已更新为已解决/剩余边界；`fuzzShells` 已迁 14 层壳；仍为示例侧近似或待接入：`wingBlur` 尚未改用 `alphaMap`/顶点 alpha、设置面板仍为 ACES/Reinhard/None + `dofMaxBlur`（未暴露 AgX/Neutral/物理光圈）、`?nopost` 仍走 2D 抓帧回退、`AsyncAssetParser` / `@ure/graphics/advanced` 未迁入示例，以及图标轮盘、手机 gyro/tilt、`MeshSurfaceSampler`、`?wire`/`?bones`、跨后端截图回归。WebGPU unlit 不再误乘 `COLOR_0`。全部改动位于 `dev/nuc13-engine-fixes` 且未提交（含既有 NUC13 / pelican-ride 在途改动），勿回退或清理；验证基线见 [HANDOFF](./docs/graphics/HANDOFF.md) 顶部（本轮续作 ADR-0126..0129 后 194 files / 558 tests 全通过）。

2026-12-23 续作补充：新增 ADR-0126..0133（WebGL2 内置 shader 懒编译 + `KHR_parallel_shader_compile` 并行预热、`RenderSubmissionItem.lods` 离散 LOD 与 `buildStaticBatches` 静态合批、4-tap tent 渐进多级 HDR Bloom、深度重投影相机运动模糊、双后端 GPU 实例化 VAT 骨骼蒙皮、通用动画关键帧事件、无头世界 HUD 与战争迷雾小地图、`MeshSurfaceSampler` + `samplePixelBuffer` 与双后端零模板 VBO GPU 实例化微卡片/丝状毛发）；`feather-bird` 已迁至 `SurfaceStrandBatch`（云雾林苔藓垫 `10,500` 根 + 裸皮剔除）并完成基于实拍微距照片的蜂鸟脚爪精细修正（`bird.feet.mat` 角质半高光），关闭 `GAP-A02`；全仓门禁通过（`203 files / 574 tests`、`check:graphics` 58 pass / 1 skip / 0 fail、`check:arch` / `typecheck` / `lint` 0 错误），已更新官网、重新部署 Cloudflare Pages 并并入 `codex/webgpu-iteration`。

2026-12-23 Seven World 新专项启动（分支 `dev-7w`）：`codex/webgpu-iteration`（`daf35ae`）已收口官网 13 个线上场景（`#12 羽毛蜂鸟`、`#13 NUC 13 机箱拆解`）及 `ure-nuc13-explorer` 的 `MiniMax M4` 官方命名重部署（`tools/deploy-cloudflare.mjs` 已同步收录 `nuc13-explorer`）。现基于 `daf35ae` 创建并切换至 **`dev-7w`** 分支正式启动 **Seven World** 长期 MOBA 研发专项，建立活文档体系 [docs/seven-world/README.md](./docs/seven-world/README.md)（含 [01-design-blueprint.md](./docs/seven-world/01-design-blueprint.md) 与 [02-v1-architecture-and-data-model.md](./docs/seven-world/02-v1-architecture-and-data-model.md)，以 `[Invariant]` / `[Baseline]` / `[Hypothesis]` 分级并维护调优追踪表）。已拍板 4 项基线：① 现代敏捷手感 + 近战移速/草丛补偿 + 硬控 ≤ `1.8 s` 与连控递减 + 壁撞（Wall Slam）+ 主动反制装；② 底层规则参数化支持 1v1–5v5，V1 默认 **3v3** 主验证模式；③ **零复用旧 `apps/the-seven-world` 地图与 `.glb` 模型**，规划在独立目录 `apps/seven-world/` 从零渐进式构建 `MapBlueprint` 单一数据源 Stage 0 参数化白模场景（不污染 `@ure/*` 引擎包）；④ 改良死亡消费制（禁回城，破塔/抢符印开 `10 s` 战场空投买装不回血）+ 4 格精简装备（最多 2 主动槽）与 Ⅰ/Ⅱ/Ⅲ 阶标签驱动强化职责彻底分离。当前零代码改动，下一执行项：**M0**（新建 `apps/seven-world/` 五层目录骨架 + `MapBlueprint` → 地形/导航/视野/白模网格编译器 + 镜头/移动/调试视图）。

2026-12-24 Seven World M0–M2 里程碑交接（分支 `dev-7w`）：已完成三个本地检查点并保持 **`packages/@ure/*` 零业务污染、旧 `apps/the-seven-world/` 零复用**：**`632dd1c`（M0+）** 落地独立五层应用 `apps/seven-world/`（`pnpm seven-world:dev`，`http://127.0.0.1:5190/`）、`MapBlueprint` 单一数据源编译器、LoL 嚎哭深渊 `-45°` 视角与同步旋转小地图、海克斯传送门四段动态回退，以及零模拟耦合的 `VistaBlueprint` 四层深渊远景视差骨架（`far = 1600 m`、`-68 m` 深延桥墩与 3 层雾面）；**`9441bbb`（M1）** 落地 30Hz 确定性 `SimWorld` 战斗内核（`StatBlock` 四段管线、`ModifierContainer` 硬控 `≤ 1.8 s` + 连控递减 + 两级驱散、7 步 `CombatResolver` 防递归 + 高地仰攻失误、`Q/W/E/R/D` 原语含地面/空中弹道阻挡、壁撞 Wall Slam、延迟 AOE、跨崖折跃与护盾净化、走 A 取消后摇、血条/飘字/技能栏 HUD），同步修复桥墩顶面共面 Z-fighting（下沉 `0.25 m` 并外移）并将地图扩至 **`332 × 120` / 可玩 `288 m`**（含二塔 `outer_2`、14 座建筑、8 片草丛及基地后方 `+14 m` 泉水/商店庭院 `±137, 0` 与 `±140.5, +10.5`）；**`b961994`（M2）** 落地完整单局推进闭环（`options.matchLoop: true`，默认 `false` 零回归 M1 靶桩）：`@ure/nav` `FlowField` + `RvoCrowdSolver` 双向兵线、`StructureSystem`（DAG 无敌锁、`0.35x` 偷塔减伤、仇恨优先级、激光锁敌、破塔 `+250g` + `10 s` 空投窗口）、`ObjectiveSystem`（浅滩潮汐符印）、`EconomySystem`（`Lv.3 → 18`、4 格/最多 2 主动槽 `C/F` 商店 `B`、改良死亡消费制）、胜负结算与 `restartMatch`。验证基线：3 个集成测试文件 **22 tests 全通过**（[seven-world-m0.test.ts](./tests/integration/seven-world-m0.test.ts) 10/10、[seven-world-m1-combat.test.ts](./tests/integration/seven-world-m1-combat.test.ts) 7/7、[seven-world-m2-match.test.ts](./tests/integration/seven-world-m2-match.test.ts) 5/5），`build` / `check:arch` / `typecheck` / `lint` 全 0 错误。

2026-12-27 Seven World M3–M4 + ADR-0134..0136 + 环境美术精修 V3 交接（分支 `dev-7w`）：在 `9dcf208`（M3）基础上完成 **M3 Exit / M4**（14 件装备、AP/bonusAD 缩放与实时 Tooltip、`62 s` 潮汐符印团队护盾、`@ure/water` 河道与空间音效、20×3v3 批跑脚本 [run-seven-world-batch.ts](./tools/run-seven-world-batch.ts)）、三项双后端引擎升级（[ADR-0134](./docs/adr/0134-terrain-splat-aspect-shore-wetness-and-lit-water.md) 地形宽高比/岸边湿润带/动态光阴影受光河水、[ADR-0135](./docs/adr/0135-dual-biome-terrain-atlas-and-painterly-material-library.md) 双阵营 `4×2` 地形图集与 13 套手绘感 PBR 程序材质、[ADR-0136](./docs/adr/0136-river-flow-advection-canopy-occlusion-and-graphics-facade-expansion.md) 障碍偏转河道流场 `WaterFlowField` / 冠层遮蔽 / 水下光散射与 `@ure/graphics` 门面扩充），以及 **Seven World `env-assets` 管线与 V1–V3 环境美术精修**：解耦 `GameplayBrushVolume` 与 `BrushVisualProfile`、新建 5 阶圆润悬崖过渡与 `GroundCoverSystem`、更新红方植被体系与 4 层峡谷云海、重构 **V3**（神符水面光效收敛 ~55%、双后端黑体熔岩流 [volcanic-lava-system.ts](./apps/seven-world/src/render/env-assets/volcanic-lava-system.ts) 与贴山锚定玄武岩竖向岩脊 + 同步峡谷雾、暖石板/冷岩壁淡紫灰雾全局校色、潮湿粗糙度变化、岩层台阶与水流冲刷痕、移除河心悬空断桥 `span_c` 且红方铁链严格锚定 `x >= 48`）。验证基线：`pnpm check:arch` / `pnpm typecheck` 0 错误，6 个 Seven World 集成测试文件 **49/49 通过**，`pnpm seven-world:build` `2.64s`，WebGL2 冒烟与 WebGPU 全 7 场景（白昼/神符激活/神符消失/熔岩近景/熔岩标准视角/战争迷雾/黄昏/月夜）实机验收 0 控制台或着色器错误（`FPS 61–160`）。已知无关既有失败：`packages/renderer-webgl2/tests/webgl2-backend.contract.test.ts`（`lodFade`）。下一阶段：**M5**（3v3 蓝红阵营平衡调优、`hero_controller` 胜率修复、补拍最终版迷雾开启图与 `volcanic-lava-system.ts` 拆分）。

2026-12-27 环境火焰系统 + 水体渲染修复交接（分支 `dev-7w`，基线 `6c0484d`，全部改动未提交且与既有火焰/水体改动共存，勿回退或清理）：① **环境火焰系统**：新增独立 `apps/seven-world/src/render/flame/` 7 模块（4 类 `FlameProfile`、单网格 187 顶点/300 三角形双壳程序化 GLSL/WGSL 火焰、6 空间分块实例化、192 火星 / 64 烟雾零 GC SoA 池、8 盏距离优先点光池替代原 28 盏火盆灯与 33 灯超限），WebGL2 实例化 `MaterialShaderExtension` / `extModel` 钩子对齐 WebGPU；交付见 [seven-world-flame-system.md](./docs/development/seven-world-flame-system.md) 与 [ADR-0137](./docs/adr/0137-instanced-material-shader-extensions.md)，6 张火焰截图。② **水体渲染修复**：实机 A/B 定位金黄金属箔高光主因为动态点光 GGX 未乘介电 Fresnel `F0` 且乘 `(0.38 + 0.62 * fresnel)`（约 19× 非物理抬升），叠加 `specularRoughness = 0.088` 与过强高频法线；双后端（WebGL2/WebGPU）落地 `waterFresnelSchlick` / `evaluateWaterSpecularFresnelGGX`（Metallic=0、IOR=1.333、F0≈0.02）、多尺度法线斜率限幅/距离衰减、随斜率/距离变化 Roughness、水平近水足迹动态灯散射与有界 `nightScatterLift`（`1–2.2×` 仅放大天空/月光环境项，不增 Emissive）；新增本地九视图诊断层 `WaterDebugView`（`?waterDebug=` / `ArenaRenderer.setWaterDebugView()`；WebGL2 `u_waterDebugView`、WebGPU 复用 288-float UBO `riverC.z` 下标 286，默认 `final`，零新增 Pass/Draw Call）。Seven World 参数：`specularRoughness 0.088→0.15`、`sunGlitterIntensity 0.032→0.55`、`normalScale 1.45→1.0`、法线贴图 strength `2.25→1.5`、`normalDetailStrength 0.72→0.58`、`normalDetailScaleB 1.56→1.4`。交付见 [seven-world-water-rendering.md](./docs/development/seven-world-water-rendering.md) 与 [ADR-0138](./docs/adr/0138-dielectric-water-specular-and-local-debug-views.md)，23 张水体截图（含修复前后/9 场景/9 诊断视图/双后端）。验证基线：`check:arch`（0 error，`water-shader.ts` 447 行）、`typecheck`、`lint`、`check:graphics`（59/59）、`seven-world:build` 通过；水体 6 文件 12 tests + 扩展回归 12 文件 44 tests 全通过；全量 `pnpm test` **219 文件通过 / 2 文件失败（657 tests 通过 / 2 失败）**，失败仍为既有无关项 `phase7-terrain-materials-gtao.test.ts`（`borderDiffSum / 64 = 33.75`）与 `webgl2-backend.contract.test.ts`（`lodFade`）；同条件无头 A/B 帧间隔中位 `6.3 ms`（P95 `12.5–12.6 ms`）前后一致，Draw Calls 白昼 130 / 月夜 107 不变，WebGL2/WebGPU 实机无新增 Shader 错误。当前下一阶段仍为 **M5**（3v3 平衡、`hero_controller` 胜率）；水体残留边界：夜间补偿上限 2.2×、前向灯池 8 盏、解析天空反射无 SSR、Debug 经后处理 LUT/Bloom。

2026-12-28 Seven World Enigma 音频/施法 UX/部署交接（分支 `dev-7w`，全部未提交改动已收口于本轮提交并推送）：① **第 7 英雄谜团（`hero_enigma`）+ 双后端黑洞透镜 `BlackHoleVisualsLayer` + 视野/战争迷雾升级**（`shadingModel: 'distortion'`、3.2s 引导黑洞可打断、午夜凋零虚空区、`SimVisionZone`、昼夜视野 `20m/13.5m`；测试 `seven-world-enigma-vision.test.ts` 7 tests）。② **`@ure/audio` ADR-0139**：7 总线混音、`AudioEvent` 语义目录与优先级抢占、程序化 PCM 合成库、动态音乐引擎、4 层环境声景、混响区域/遮挡近似、HRTF/Stereo 空间化；`SevenWorldSpatialListener` 严格以镜头目标 + yaw 为监听基准（移除 heroBlend）；修复 `WebAudioBackend` 原生 `AudioContext.listener` 未同步导致 HRTF 左右/方向异常、Panner 启动 20ms 瞬态、非空间声源误入 HRTF 以及切换模式活跃声部不重路由（新增 `packages/audio/src/web-audio-spatial.ts` 与 `web-audio-backend.test.ts` 回归）；交付见 [seven-world-audio-system.md](./docs/development/seven-world-audio-system.md)。③ **引导施法指示器 + 坡地防遮挡 + 释放后范围圈弱化 + Alt 塔范围**：快照新增 `castPhase/castLabel/castRemainingSec/castProgress`，单位头顶/底部读条/技能格同步；新增 [terrain-overlay.ts](./apps/seven-world/src/render/terrain-overlay.ts) 以 `sampleTerrainOverlayY` 与 `TerrainRingMesh`/`TerrainDiscMesh` 贴合坡地（覆盖预览、黑洞、延迟 AOE、zone、符印、冲击波）；瞄准指示器恢复原 Hextech/Arcane 效果；释放后范围环降低透明度并改 `alpha` 混合避免 WebGL2 additive 忽略 alpha；防御塔范围默认隐藏、按住 `AltLeft/AltRight` 临时显示（`TOWER_RANGE_REVEAL_CODES` 扩展点）。交付见 [seven-world-cast-indicators-and-tower-ranges.md](./docs/development/seven-world-cast-indicators-and-tower-ranges.md) 与 5 张截图。④ **部署与官网**：`tools/deploy-cloudflare.mjs` 的 `seven-world` 目标切换为新应用 `@seven-world/v1` / `apps/seven-world/dist`，新增 `pnpm seven-world:deploy`；官网 #04 卡片更新为新版封面 `site/img/seven-world.jpg` 与 Seven World V1 文案，已重新部署 `https://ure-seven-world.pages.dev` 与 `https://ure-engine.pages.dev`。⑤ 验证基线：`pnpm typecheck`、`pnpm lint`（修复既有 `tools/render-seven-world-music.mjs` Node 全局注释后 0 error）、`check:arch`（0 error）、`check:graphics`（59/59）、`pnpm seven-world:build` 通过；`packages/audio` 14 tests + `seven-world-audio.test.ts` 4 tests + 针对性 9 文件 56 tests 通过；全量 `pnpm test` 224 文件通过 / 2 既有失败（684 tests 通过 / 2 失败：`phase7-terrain-materials-gtao`、`webgl2-backend` `lodFade`）；WebGL2/WebGPU 实机验证无新增控制台错误（仅 favicon 404）。⑥ 版本号与加载体验：**当前版本定为 `0.1.0 Alpha`**（`apps/seven-world/package.json` = `0.1.0-alpha`，页面标题、Loader 版本徽章、HUD 与官网 #04 卡片同步）；加载界面升级为未来感全屏启动序列（极光/网格/扫描线、星尘 Canvas、旋转星盘 + SVG 进度环、六阶段 Boot Sequence、遥测面板、玻璃进度面板与平滑退场，最短展示 950ms，`docs/assets/screenshots/seven-world-loader.jpg`）。下一阶段仍为 **M5**（3v3 平衡与 `hero_controller` 胜率）。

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
  - [ADR-0106](./docs/adr/0106-graphics-session-contract-hardening.md) — NUC13 压力样本驱动的 `GraphicsSession` 契约加固（环境优先级、后端无关 IBL、自动裁剪、自适应分辨率与场景拾取）
  - [ADR-0107](./docs/adr/0107-feather-material-and-custom-vertex-streams.md) — 程序化羽毛材质模型 `shadingModel: 'feather'` 与通用 `CUSTOM_0..7` 顶点流（主/阴影铰接形变、Alpha-to-Coverage 羽枝、双后端）
  - [ADR-0108](./docs/adr/0108-gpu-skinning-128-joints.md) — GPU 蒙皮骨骼上限提升至 128（WebGL2 `SkinPalette` std140 UBO + WebGPU 统一缓冲调色板）
  - [ADR-0109](./docs/adr/0109-gltf-ext-texture-webp-and-branch-glb.md) — glTF `EXT_texture_webp` 纹理解析与蜂鸟示例 `branch.glb` 加载、开场纸面线稿淡入（全场景移植收口见示例 README 与缺口清单）
  - [ADR-0110](./docs/adr/0110-pipeline-prewarm-and-async-compilation.md) — 公共管线预热 API 与 WebGPU 异步管线编译（`GAP-R02`）
  - [ADR-0111](./docs/adr/0111-custom-render-pass-and-dual-scene-reveal.md) — 公开自定义 `RenderPass` 编排与双场景实时 Overlay / Reveal 管线（`GAP-R01`）
  - [ADR-0112](./docs/adr/0112-material-shader-extensions.md) — 用户材质着色器扩展 `MaterialShaderExtension`（`GAP-M01`）
  - [ADR-0113](./docs/adr/0113-local-clipping-planes-and-material-overrides.md) — 局部世界空间裁剪平面与材质/提交临时覆写（`GAP-R03`）
  - [ADR-0114](./docs/adr/0114-spatial-audio-buses-doppler-and-procedural-generators.md) — 空间音频总线、多普勒效应、空气吸收/背向遮蔽与自定义程序化 PCM 生成器
  - [ADR-0115](./docs/adr/0115-gltf-gpu-resource-builder.md) — 通用 glTF → GPU 资源构建器（`GAP-A01`）
  - [ADR-0116](./docs/adr/0116-material-wireframe-and-line-stats.md) — 材质线框开关（`Material.wireframe`）、线网格工具与线图元统计（`GAP-R04` / `GAP-Q02`）
  - [ADR-0117](./docs/adr/0117-cross-backend-frame-capture.md) — 跨后端帧抓取与异步像素回读接口（`captureFrame`，`GAP-R05`）
  - [ADR-0118](./docs/adr/0118-material-alpha-map-and-vertex-alpha.md) — 材质独立透明贴图（`alphaMap`）与可选顶点 Alpha（`useVertexAlpha`，`GAP-M03`）
  - [ADR-0119](./docs/adr/0119-async-worker-asset-parsing.md) — 后台线程池异步资产解析（`AsyncAssetParser`，`GAP-A03`）
  - [ADR-0120](./docs/adr/0120-graphics-capability-layering.md) — `@ure/graphics` 能力分层与 `@ure/graphics/advanced` 高级入口（`GAP-G01`）
  - [ADR-0121](./docs/adr/0121-billboard-dof-bokeh-and-depth-write.md) — 粒子 Billboard DOF 散景、`depthWrite` / `alphaCutoff` 与 Unlit 片元扩展钩子（`GAP-D02`）
  - [ADR-0122](./docs/adr/0122-postprocess-agx-neutral-grading-and-physical-dof.md) — `AgX` / `Khronos PBR Neutral` 色调映射、线性白平衡 RGB、Lift/Gamma/Gain 分离调色与物理景深（`GAP-R06`）
  - [ADR-0123](./docs/adr/0123-multi-directional-lighting.md) — 多方向光扩展（主光 + 最多 3 盏补光/轮廓方向光，`GAP-R07`）
  - [ADR-0124](./docs/adr/0124-local-spot-and-point-light-shadows.md) — 聚光与点光动态阴影（4×4 方形图集，最多 8 瓦片）
  - [ADR-0125](./docs/adr/0125-texture3d-and-voxel-ibl-occlusion.md) — 原生 3D 纹理与体素化 IBL 方向遮蔽管线（`ibl-probe` 转原生）
