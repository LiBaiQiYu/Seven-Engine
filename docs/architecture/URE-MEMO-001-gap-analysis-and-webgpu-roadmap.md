# URE-MEMO-001 · 能力缺口与 WebGPU 迭代路线

> **用途**：长期记忆文档。新会话接手渲染、WebGPU 或工程质量任务时，先读本文 + [AGENTS.md](../../AGENTS.md) + [URE-TD-001](./URE-TD-001.md) + [URE-PLAN-001](./URE-PLAN-001.md)，避免重复调研。
>
> **2026-12-27 · Seven World 火焰与水体渲染升级（ADR-0137..0138，分支 `dev-7w`，未提交）**
>
> - **环境火焰（ADR-0137）**：`apps/seven-world/src/render/flame/` 7 模块落地 4 类 `FlameProfile`、单网格 300 三角形双壳程序化 GLSL/WGSL 火焰、6 分块实例化、192 火星 / 64 烟雾 SoA 池与 8 灯距离优先点光池（替代 28 火盆灯、修复 33 灯超限）；WebGL2 实例化 `MaterialShaderExtension` 补齐 `u_ext` / `extModel` 与缓存预热，与 WebGPU 对齐。交付 [seven-world-flame-system.md](../development/seven-world-flame-system.md) / [ADR-0137](../adr/0137-instanced-material-shader-extensions.md)。
> - **介电水体修复（ADR-0138）**：实机 A/B 确认 Seven World 河面金黄金属箔主因为动态点光 GGX 未乘 Fresnel F0 反而乘 `(0.38 + 0.62 * fresnel)`（约 19× 抬升）+ `specularRoughness = 0.088` + 高频法线过强；双后端统一 `waterFresnelSchlick` / `evaluateWaterSpecularFresnelGGX`（Metallic=0、IOR 1.333、F0≈0.02），多尺度波法线斜率限幅/距离衰减、斜率/距离驱动 Roughness、动态灯水平近水足迹散射、有界 `nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2)`（仅放大环境项、非 Emissive）；新增公共 `WaterDebugView` / `WATER_DEBUG_VIEWS` / `parseWaterDebugView` 九视图（`?waterDebug=` / `setWaterDebugView`；WebGL2 `u_waterDebugView`，WebGPU 复用 `riverC.z` 下标 286，默认 `final`，零新增 Pass/Draw Call）。交付 [seven-world-water-rendering.md](../development/seven-world-water-rendering.md) / [ADR-0138](../adr/0138-dielectric-water-specular-and-local-debug-views.md)。
> - **验证（2026-12-27）**：`check:arch` 0 error（`water-shader.ts` 447 行，诊断拆入 `water-debug-chunk.ts`）、`typecheck`、`lint`、`check:graphics` 59/59、`seven-world:build` 通过；新增 4 个水体测试文件，水体 6 文件 12 tests 与扩展回归 12 文件 44 tests 全通过；全量 `pnpm test` 219 文件通过 / 2 既有失败（657/2 tests：`phase7-terrain-materials-gtao` 33.75 与 `webgl2-backend` `lodFade`）；同条件无头 A/B 帧间隔中位 6.3 ms（P95 12.5–12.6 ms）、Draw Calls 白昼 130 / 月夜 107 不变；WebGL2/WebGPU 实机无新增 Shader 错误，23 张水体截图归档。
>
> **2026-12-23 · ADR-0126..0133 收口、官网 13 场景同步与 Seven World 专项启动（分支 `dev-7w`）**
>
> - **引擎收口与发布（`c9411c8..daf35ae`）**：ADR-0126..0133 已全部完成并通过全仓门禁（`203 files / 574 tests`、`check:graphics` 58 pass / 1 skip / 0 fail、`check:arch` / `typecheck` / `lint` 0 错误），并入 `codex/webgpu-iteration` 并推送远端；官网扩容至 13 个线上实时场景（`#12 羽毛蜂鸟`、`#13 NUC 13 机箱拆解`），`ure-nuc13-explorer` 已以官方写法 `MiniMax M4` 重部署。
> - **Seven World 长期专项启动（分支 `dev-7w`，基于 `daf35ae`）**：建立活文档体系 [docs/seven-world/README.md](../seven-world/README.md)（`01-design-blueprint.md`、`02-v1-architecture-and-data-model.md`），定调为「立体战术大乱斗（单路立体起步 → 三路 MOBA）」；明确**不复用旧 `apps/the-seven-world` 地图与 `.glb` 模型**，规划独立目录 `apps/seven-world/` 从零渐进式构建 `MapBlueprint` 单一数据源 Stage 0 参数化白模场景。严守 `packages/@ure/*` 零 MOBA 业务污染边界（仅当实测暴露通用缺口如增量 Viewshed、局部导航修复、地面预警贴花批渲染时反向走 ADR 演进引擎）。当前零代码改动，下一阶段为 **M0**。
>
> **2026-12-23 · 缺口升级与四阶段渲染交付（ADR-0110..0125，分支 `dev/nuc13-engine-fixes`，未提交）**
>
> - **总体**：12-22 蜂鸟全场景移植暴露的视觉/材质/资产/音频/门面缺口已按 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) 批量落地引擎能力，示例 `apps/examples/feather-bird` 接入预热门面/实时双场景 Reveal、裁剪平面、`MaterialShaderExtension`、`buildGltfResources`、`@ure/audio` 空间声景、billboard 散景/深度写与多方向光；缺口清单 §10 记录详细验证与仍未接入项。
> - **渲染与后处理**：[ADR-0110](../adr/0110-pipeline-prewarm-and-async-compilation.md) 公共 `prewarm()` + WebGPU 异步管线编译；[ADR-0111](../adr/0111-custom-render-pass-and-dual-scene-reveal.md) 自定义 `RenderPass` + `SceneOverlayRenderPass` 实时双场景 Reveal；[ADR-0112](../adr/0112-material-shader-extensions.md) `MaterialShaderExtension`（GLSL/WGSL 注入、阴影同步）；[ADR-0113](../adr/0113-local-clipping-planes-and-material-overrides.md) 裁剪平面与提交覆写；[ADR-0116](../adr/0116-material-wireframe-and-line-stats.md) `Material.wireframe` / 线统计；[ADR-0117](../adr/0117-cross-backend-frame-capture.md) `captureFrame`；[ADR-0118](../adr/0118-material-alpha-map-and-vertex-alpha.md) `alphaMap` / `useVertexAlpha`；[ADR-0121](../adr/0121-billboard-dof-bokeh-and-depth-write.md) billboard DOF 散景 / `depthWrite` / `alphaCutoff` / unlit 片元钩子；[ADR-0122](../adr/0122-postprocess-agx-neutral-grading-and-physical-dof.md) `AgX` / `Khronos PBR Neutral`、线性白平衡、Lift/Gamma/Gain 与物理 DOF；[ADR-0123](../adr/0123-multi-directional-lighting.md) 主光 + 最多 3 盏额外方向光；[ADR-0124](../adr/0124-local-spot-and-point-light-shadows.md) 聚光/点光 4×4 图集局部阴影；[ADR-0125](../adr/0125-texture3d-and-voxel-ibl-occlusion.md) 原生 3D 纹理与体素 IBL（`ibl-probe` 转原生）。
> - **资产 / 音频 / 图形门面**：[ADR-0115](../adr/0115-gltf-gpu-resource-builder.md) 通用 glTF→GPU 资源构建器；[ADR-0119](../adr/0119-async-worker-asset-parsing.md) `AsyncAssetParser` 后台解析与 `loadGlbAsync`/`loadKtx2Async`；[ADR-0120](../adr/0120-graphics-capability-layering.md) `@ure/graphics/advanced` 高级入口；[ADR-0114](../adr/0114-spatial-audio-buses-doppler-and-procedural-generators.md) 空间音频总线、多普勒、空气吸收/背向遮蔽与程序化 PCM 生成器。
> - **示例暴露的剩余边界**（详见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) §10）：`fuzzShells` 仍为 hair cards（扩展接口已支持 14 层壳）；`wingBlur` 未改用 `alphaMap`/顶点 alpha；设置面板仍为 ACES/Reinhard/None + `dofMaxBlur`（未接入 AgX/Neutral/物理光圈）；`?nopost` 仍走 2D 抓帧（未接 `captureFrame`）；`AsyncAssetParser` 与 `@ure/graphics/advanced` 尚未在示例采用；`MeshSurfaceSampler`、跨后端截图/语义回归（GAP-Q01）、手机 gyro/tilt、`?wire`/`?bones` 与移动端 `URE-0009` 真机仍保留。
> - **验证（2026-12-23）**：`tsc -b` / `tsc -p tsconfig.tests.json` / 示例 tsc / `eslint .` / `pnpm check:arch` / `pnpm check:graphics`（58 pass, 1 skip）/ `vitest run`（**187 files / 538 tests** 全通过）/ 示例生产构建全部通过；修复旧契约测试对新 uniform 尺寸与 WebGL2 mock 方法的假设并调高并发集成测试超时。headless Chrome WebGL2/WebGPU：开场实时 Reveal、`nointro`/`drawing`/resize、投食/放虫/hop/flee、`H` 真实剖切、设置（14 行含声音）、暂停、演示均无 console error；完整场景约 `329,190 tris / 26 draws`，线稿模式 HUD `0 tris / 12 draws`（`lines` 独立统计）。
>
> **2026-12-22 · Feather 蜂鸟全场景移植与图形缺口记忆（分支 `dev/nuc13-engine-fixes`，未提交）**
>
> - **示例**：`apps/examples/feather-bird`（`pnpm demo:feather-bird`，`http://127.0.0.1:5188/`）完成参考工程 `codevember-2026/12`（Theo Tillberg）的整只程序化蜂鸟 + 完整场景交互移植，**不使用 Three.js**，WebGL2 / WebGPU 双后端同一提交路径。详见[示例 README](../../apps/examples/feather-bird/README.md) 与 [HANDOFF 2026-12-22 增量交接](../graphics/HANDOFF.md)。
> - **已接入的引擎能力**：[ADR-0107](../adr/0107-feather-material-and-custom-vertex-streams.md) `shadingModel: 'feather'` + `CUSTOM_0..7` 顶点流；[ADR-0108](../adr/0108-gpu-skinning-128-joints.md) `MAX_GPU_SKIN_JOINTS = 128`（WebGL2 `SkinPalette` std140 UBO / WebGPU 统一缓冲）；[ADR-0109](../adr/0109-gltf-ext-texture-webp-and-branch-glb.md) `@ure/assets` 支持 `EXT_texture_webp`，示例加载 `branch.glb` 并用引擎线图元（`topology: 'lines'`，4× MSAA）实时渲染开场线稿。本轮另修复 WebGPU unlit 误乘 `COLOR_0` 顶点色，与 WebGL2 对齐（`packages/renderer-webgpu/src/wgsl-pbr.ts` + `unlit-parity.contract.test.ts`）。
> - **已移植示例内容**：84 骨 rig + 全套放样羽毛/硬质部件；13 个行为层（`Posture/Breath/Gaze/Blink/Ruffle/Tail/Wings/Mouth/Preen/Startle/Forage/Hop/Flee`）；`seeds/insects/ambient/sway/branch-extras/wingBlur/eye-texture`；设置面板（localStorage 记忆）、半分钟演示、暂停、`B` 转身、`H` 头部线框近似、全部快捷键与 `?drawing/?nopost/?procbranch/?nofuzz/?skin/?still/?clean/?demo/?do` 参数。示例侧近似：fuzz hair cards、sway 提交矩阵剪切、开场线稿抓帧遮罩 + 8 帧预热、`H` 头部件白线叠加、眼睛 1D 虹膜贴图。
> - **缺口长期清单（升级前必读）**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)，含现象、证据、当前降级与验收标准。高优先级：GAP-R01（线稿 + 彩色双场景 Reveal pass / 自定义后处理 pass 注册）、GAP-R02（Renderer 管线预热 / 异步管线编译）、GAP-M01（材质 shader 注入点：fuzzShells / sway / eye / wingBlur 等）、GAP-Q01（跨后端截图 diff 与行为级回归）。（2026-12-23 注：R01/R02/R03/R04/R05/R06/R07/M01/M03/A01/A03/D02/G01 等已由 ADR-0110..0125 落地，见上方 12-23 块与 gaps 文档 §10；剩余以文档为准。）其余：裁剪平面与材质 override、线图元/线框开关/线统计、跨后端抓帧与异步回读、Neutral/AgX/白平衡/lift-gamma/物理光圈、`alphaMap`/顶点 alpha、环境顶点动画、billboard DOF 散景、通用 glTF GPU 资源构建器、MeshSurfaceSampler、`@ure/graphics` 能力分层、stats 线图元口径、SkeletonHelper。
> - **验证基线（2026-12-22）**：`tsc -b` / `tsc -p tsconfig.tests.json` / 示例 tsc / `eslint .` / `pnpm check:arch` / `pnpm check:graphics`（58 pass, 1 skip）/ `vitest run`（159 files / 470 tests）/ 示例生产构建全部通过；改动文件 Prettier 通过。headless Chrome 双后端回归无 console error（开场淡入、`?drawing`、`nointro`/resize、投食/放虫/追食、hop、flee、wingBlur 可见、转身、调色、设置、暂停、演示）；完整场景约 `337,222 tris / 27 draws`，线稿约 `2 tris / 13 draws`（stats 不统计线图元，见 GAP-Q02）。所有改动未提交。
>
> **2026-12-16 · Seven Graphics 专项交接**
>
> - [研发路线与接手命令](../graphics/README.md)覆盖 P0–P8 和 G001–G010。优先稳定数学语义、行为契约和独立验证，允许编译工具及硬件实现分别演进。保留双后端。[ADR-0081](../adr/0081-graphics-contracts.md) 仍为提案，尚未选择编译器或发布独立图形包。
> - [P0 / URE-0016](../graphics/P0-boundaries.md) 记录分层、升级、回退与接手证据。`pnpm check:graphics` 检查 G001 v1 的 CPU 报告及采集路径条件，已接入 `verify`。该阶段与下方历史 WebGPU Phase 0、队列优先级相互独立。
> - 首项 [G001 / URE-0015](../graphics/G001-ggx.md) 已在 Intel 上读回 WebGL2 和 WebGPU 各 90,167 点。粗糙度 0.2 时峰值约 16，投影积分约 0.48594，应为 1。[原始数据与判据](../graphics/G001-ggx.md)可重放。同机 [URE-0017](../development/ure-0017-lattice.md) 在 TAA 前定位到浮点哈希差异。生产格点改用整数混合，各端 65,536 点与 CPU 逐位一致，659 步画面对照通过。[URE-0018](../development/ure-0018-taa-history.md) 补齐同尺寸附件更换时的 WebGL2 历史与相机重置。[URE-0019](../development/ure-0019-ggx.md) 修正 GGX 后 r=0.2 的峰值约 198.944，积分约 0.999999，[URE-0020](../development/ure-0020-specular-aa.md) 几何滤波在 Intel 移动光源测试中将最差相邻帧峰值跳变从 113 降至 27，[URE-0021](../development/ure-0021-specular-hdr-ref.md) 建立独立 Float64 线性 HDR 多采样参考与双端无损读回/硬件 GPU 计时（7 组用例 1,155 帧实测：中近距与平移线性辐射误差 `0.41–0.63`、`hdrRmse` 降 `8–258×`、双端显示差 `≤ 0.28/255`、单次 `512²` GPU 增量 `+8.2/+9.7 µs`，同时量化远景强光 `ldrArea50` 扩张 `1.1 → 3.7 px`；维持 `2v` 默认并暂不加质量开关）。接手见 [AI 开发交接](../graphics/HANDOFF.md)。当前状态查[队列](../development/engine-tasks.json)，URE-0009 真机验收独立保留。
> - [P2 Graphics Lab / URE-0022](../development/ure-0022-graphics-lab.md) 已在 `apps/examples/studio-compare/lab.html` 落地四路同步对照（CPU Float64 / Three.js r180 / Seven WebGL2 / Seven WebGPU）、差异热力图、像素探针与 `pnpm test:graphics-lab` 自动采集，保留原 `index.html` 双视图收音机。**P3 进行中**：[G002 / URE-0023](../graphics/G002-fresnel.md) 建立 Schlick 菲涅耳契约并统一 WebGPU 具名五次多项式（Intel 双端 41,050 点最大误差 `2.78e-7`、端间 `5.96e-8`）；[G003 / URE-0024](../graphics/G003-smith.md) 归档旧可分离 Schlick-GGX 掠射崩塌反例并将双端直接光 PBR/清漆升级至高度相关 Smith GGX `visibilitySmithGGX`（4,032 点相对误差 `1.84e-7`、P2 Lab 金属球对 Three.js 超 10 占比降 10 倍 `0.168%→0.017%`）；[G004/G005 / URE-0025](../graphics/G004-G005-brdf-lambert.md) 归档旧半金属 `kD` 偏绿反例并将双端直接光/IBL/GI/地形升级至 glTF 2.0 无色电介质 `fDiel` 混合（48 通道相对误差 `2.42e-5`、P2 Lab 阶梯对 Three.js 超 10 降 12.6 倍 `6.311%→0.499%`，PSNR `+5.83 dB`）；[G006 / URE-0026](../graphics/G006-srgb.md) 归档旧 `pow(1/2.2)` / `pow(2.2)` 暗部偏差反例并将双端输出编码与贴图解码升级至 IEC 61966-2-1 分段 sRGB（RTX 4080 双端 12,336 点编码 `<= 1.86e-7`、解码 `2.88e-7`、往返与端间 `3.58e-7`，P2 Lab 灰阶对 Three.js 降至 `0/255`、`99.99 dB`）；[G007 / URE-0027](../graphics/G007-normal-matrix.md) 归档旧版实例化 `scaleSq` 剪切偏转 `61.93°–88.22°` 及奇异 `NaN` 反例并将双端升级至精确逆转置 `normalMatrixFromMat3`（RTX 4080 双端 90 浮点正交 `<= 5.47e-8`、角度 `<= 3.4e-6°`、端间 `1.19e-7`）；[G008 / URE-0028](../graphics/G008-projection.md) 归档旧线性深度远平面 `9.76e-4` 灾难性抵消反例并将双端升级至无抵消 `(n*f)/(f*(1-z)+n*z)`（RTX 4080 双端 768 点相对误差 `1.43e-7`、端间 `2.03e-7`）；[G009 / URE-0029](../graphics/G009-tonemap.md) 统一双端具名 Reinhard/ACES 并加入 `65504.0` 极端 HDR 防溢出保护（RTX 4080 双端 3,156 点 Reinhard `1.00e-7`、ACES `<= 1.85e-7`、端间 `1.79e-7`）；[G010 / URE-0030](../graphics/G010-white-furnace.md) 完成白炉测试契约与双端 60 点实测（生产单次散射误差 `<= 2.60e-6`，`r=1` 符合 `1-ln(2)` 解析极限，Turquin 多次散射补偿恢复 `1.000` 误差 `1.19e-7`，**P3 阶段全部闭环**）。
> - **[P4 / URE-0031](../graphics/P4-shader-compilers.md)（编译工具选择，P4 闭环）**：在 NVIDIA RTX 4080 WebGL2/WebGPU 双端实测对比手写 GLSL/WGSL、`WGSL + Naga 31.0.1` 与 `Slang 2026.24.1`（256 点 G001–G009 数学核心 + 带 UBO/贴图 PBR 材质 + `workgroupBarrier` 反例），三路可行路径均达成零 `NaN` 与 `0/255` 材质一致，并固化 Slang 直出不支持 `glsl_300_es` / WebGL2 ANGLE 编译失败及 Naga 拒绝 ES 3.00 Compute 同步反例；**选型结论**：P5–P6 维持手写双端为默认基线（gzip `2,021 B`），选定 **WGSL + Naga 离线 AOT**（`5.33 MB`、`15.2 ms`、gzip `2,699 B`）为唯一单源候选，暂不采用 Slang（`116.97 MB`、无原生 ES 3.00、两段式转译慢 `20.9×`）。
> - **[P5 / URE-0032](../graphics/P5-standalone-entry.md)（独立图形入口，P5 闭环，[ADR-0090](../adr/0090-standalone-graphics-entry.md)）**：在既有 `@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 中提炼脱离 `Engine` 生命周期的 `createGraphicsSession` / `GraphicsSession` 与 `webgl2BackendCandidate` / `webgpuBackendCandidate` 独立入口（创建、有序候选回退与审计、尺寸/画质同步、绘制/校验绘制、原后端丢失恢复、初始化取消与幂等释放），并优化 `openWebGpuSession` 在调用 `canvas.getContext('webgpu')` 前完成设备申请防止污染画布；69,872 三角形调频收音机与 P2 Graphics Lab 已脱离 `Engine` 运行，Intel(R) Graphics (`0x0000A7AA`) 双端五项验收（独立 GL2 vs Engine GL2、独立 GPU vs GL2、WebGL2 恢复、WebGPU 自动恢复、同画布回退）均达 `0/255`，13/13 既有应用构建与 `core-0.1` 兼容无回归。
> - **[P6 / URE-0033](../graphics/P6-lightweight.md)（轻量化，P6 闭环，[ADR-0091](../adr/0091-lightweight-core-graphics-path.md)）**：为 7 个基础与渲染包声明 `"sideEffects": false`，并新增并行 Core Profile（`CoreRenderer` / `createCoreGraphicsSession` / `WebGL2CoreBackend` / `WebGPUCoreBackend` / 共享 `browser-device.ts`），按需延迟编译 1–3 个核心着色器；固定最小 PBR 立方体（Vite 6.4.6 / ES2022 / esbuild / gzip-9）Core WebGL2 降至 `23,211 B`（-82.1% vs Full，小 Three.js r180 `5.1×`）、Core WebGPU 降至 `26,118 B`（-76.1% vs Full，小 Three.js `4.5×`），18 类无关专项模块零渗漏；Intel 真机冷启动 WebGL2 `36.3 s (38 prog) → 327 ms (1 prog)`（快 `111×`）、WebGPU `2.95 s → 322 ms (1 mod)`（快 `9.2×`），最小立方体与 69,872 三角形收音机全项 `0/255` 一致且零校验错误。
> - **[P7 / URE-0034](../graphics/P7-hdr-ibl.md)（HDR 与环境光，P7 闭环，[ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md)）**：在 `@ure/assets` 新增 Radiance `.hdr`（RGBE）编解码，在 `@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu` 补齐 `rgba16f` 与原生 6 面 Mipmap Cubemap 契约（含设备丢失自动重建）、100% 可 Tree-Shake CPU 烘焙器（GGX 预过滤 + L2 SH + 高度相关 Smith BRDF LUT）与 Fdez-Agüera (2019) 多次散射 IBL 能量补偿；Intel(R) Graphics (`0x0000A7AA`) 实测白炉 `r=1` 单次 `83/255` → 多次双端恢复 `255/255`（`maxDiff = 0`），材质球/69,872 三角形收音机/海岸场景 Core 双端全项 `0/255`、Full 双端 `1/255`/`1/255`/`0.0013% >10`、零校验错误，P6 Core WebGL2 包体 `24,629 B` gzip 零渗漏。
> - **[P8 / URE-0035](../graphics/P8-capability-selection.md)（持续优化与能力选择，[ADR-0093](../adr/0093-capability-selection-and-replayable-optimization.md)）**：在 `@ure/renderer-core` 新增零依赖、100% Tree-Shakeable 的 `selectBestCandidate` / `replaySelectionLedger` / `SelectionLedger` 能力门控与自动回滚契约；NVIDIA RTX 4080 实测 `128×6×6`（`131,040` 纹素）HDR IBL 预过滤 WebGPU Compute Shader 墙钟 `2.40 ms`（硬件 `timestamp-query` `0.131 ms`）相对 CPU LKG `154.40 ms` 提速 **`64.3×`**（RMSE `2.68e-4`、白炉误差 `1.19e-7`、零校验错误），故意偏置反例被拒、WebGL2 档案安全选中 LKG、故障回滚场景确定性回滚至 `cpu-ibl-baker-v1`，离线重放拒绝篡改与放宽预算。
> - **[P9 / URE-0036](../graphics/P9-compute-ibl.md)（生产级 WebGPU Compute IBL 与 `ibl-probe` 实景升级，[ADR-0094](../adr/0094-webgpu-compute-ibl-production-pipeline.md)）**：在 `@ure/renderer-webgpu` 新增 100% Tree-Shakeable 的 `bakeHdrEnvironmentWebGPU` 与接入 P8 `SelectionLedger` 的 `bakeHdrEnvironmentAuto`（WebGPU 走 GPU Compute，WebGL2 能力门控走 CPU LKG，异常自动回滚）；升级 `apps/examples/ibl-probe` 接入真实 `128×6×6` HDR 立方体多次散射 IBL，`hdr` 与 `env` 行均转 🟢 原生（参考 7 项升级为 `🟢4 🟡1 🔴2`），RTX 4080 上 `pnpm test:ibl` 双后端桌面/紧凑视口全通过（帧间隔中位 `6.2–6.3 ms`）。
> - **[P10 / URE-0037](../graphics/P10-compressed-textures.md)（硬件压缩纹理管线，[ADR-0095](../adr/0095-compressed-textures-and-capability-selection.md)）**：扩展 `TextureFormat` 支持 `bc7` / `astc-4x4` / `etc2-rgba8`，接入 P8 `SelectionLedger` 能力门控格式选型，并在 WebGL2（`compressedTexImage2D`）与 WebGPU（`bc7-rgba-unorm` / `astc-4x4-unorm` / `etc2-rgba8unorm` + 自动特性申请）落地硬件上传；NVIDIA RTX 4080 实测 KTX2 → BC7（`4.0×` 显存压缩）双端对 RGBA8 及端间对照全项 **`0/255`**、零 WebGPU 校验错误。
> - **[P11 / URE-0038](../graphics/P11-standalone-graphics-sdk.md)（独立轻量库 `@ure/graphics`，[ADR-0096](../adr/0096-standalone-graphics-library-package.md)）**：新增零三方依赖、纯 JS/TS 双兼容顶层门面包 `packages/graphics`（5 个按需子路径 + Three.js 风格极简 API + 纯 JS 运行时校验 `validate.ts` + 零构建起步模板 `hello-js.html` + 5 份浏览器单文件 ES2022 产物 `37.3–52.2 KB` gzip-9），RTX 4080 纯 JS 零构建 HTML 与纯 Node ESM 直接导入实测均通过（`auto=webgpu` `0/255`、`webgpu vs webgl2` `0.000% >10`、零校验错误）。
> - **2026-12-18 · 粒子系统 5 项新能力与 Heliosphere 粒子太阳（`20b4e4d`）**：补齐 `@ure/particles` 的 `sphereShell` 球壳发射、逐粒子各向异性 Quad、确定性 `prewarm`、声明式预设 JSON，以及 WebGL2 + WebGPU 双后端**贴法线切平面粒子（`billboardMode: 'aligned'` / `surfaceAligned: true`）**；配套落地单太阳演示 `pnpm demo:sun`（`apps/examples/vfx-showcase/sun.html`）与 3 张全原创 138.8 KB 贴图（`assets/heliosphere/`，零第三方素材）。当前门禁：`check:graphics` 59/59、`pnpm test` 128 files / 380 tests 全绿。下方历史命令与测试成绩按原版本理解。
>
> **2026-12-16 · 鹈鹕骑行与引擎历史基线**
>
> - **鹈鹕骑行纪元** 已接入 [五章交互示例](../../apps/examples/pelican-ride/README.md)。运行 `pnpm demo:ride`，端口 5184，默认优先 WebGPU，`?backend=webgl2` 可切换，`?era=rock|ink|brass|coast|orbit` 选择单章。开发入口在 `apps/examples/pelican-ride/src`（早期概念版 `pelican-chronicle` 已清理移除）。文档 MP4 由 Git LFS 管理，播放前可运行 `git lfs pull`，运行示例无需样片。
> - **引擎增量** 见 ADR-0075 至 0080。平面双骨 IK、程序海天、奇点光线积分、Kerr 环面与辐射近似、纸面后处理、二维湿颜料场、正交海面渐隐均有对应实现。详见[能力核对](../../apps/examples/pelican-ride/docs/capabilities.md)。当前为实时视觉模拟，飞船由分镜与引力场共同控制，未验证科研精度。
> - **验证** 21 个引擎包，80 篇 ADR，107 个测试文件共 319 项通过。`pnpm build`、`pnpm demo:ride:build`、`pnpm verify`、`pnpm test:ride` 与 `pnpm bench` 均通过。WebGL2 和 WebGPU 最差超容差像素比例 0.2268%。本机 Chrome NVIDIA 1280×720 五章短时采样约 65–67 FPS，录制采用 30 Hz 固定步进。
> - **未闭环** 继续保留 URE-0009。桌面竖屏检查不能替代物理移动设备与第二款 GPU 验收。后续重点检查海面远端与船体采样、墨迹回跳和恢复、跨设备帧时间。
>
> **2026-12-15 交接（历史基线）**：
>
> - **代码与验证基线**：分支 `codex/webgpu-iteration`，21 个 `@ure/*` 核心包，94 个测试文件 / 270 条自动化测试全绿，74 篇 ADR（`ADR-0001`–`ADR-0074`），已接入本地干净环境校验 `pnpm check:clean` 与 GitHub Actions 工作流（`.github/workflows/engine-checks.yml`）。
> - **WebGPU 双后端对等（第 1–40 轮，ADR-0029–0068）**：Playground、8 个独立示例与《第七世界》共 10 个应用入口均支持默认 WebGL2、显式 `?backend=webgpu`、可选 `&gpuTiming=1` 硬件通道计时、启动失败回退与运行期设备丢失恢复。详细进度见 [迁移进度与下一步](./webgpu-progress.md#交接与恢复)。
> - **工程可靠性与性能专项（URE-0001–URE-0014，已完成 13/14 项）**：
>   - 已闭环：`URE-0001` 动态网格恢复（ADR-0069）、`URE-0002/0003` 地形编辑 CPU/GPU 一致性（ADR-0070/0071）、`URE-0004` 可选球盒扫掠（ADR-0072）、`URE-0005` CPU 交错基线与历史锁重放、`URE-0006` 空间哈希零稳态分配（ADR-0073）、`URE-0007` 双实例隔离与初始化取消安全释放（ADR-0074）、`URE-0008` 干净环境与旧消费者兼容校验、`URE-0010` 2D/2.5D/3D 维度实验室、`URE-0011` 第七世界安全区同步与右键跟随修正、`URE-0012` 120 刚体持续活动（`0.4337 ms` / P99 `1.2175 ms`）与自然休眠（`0.0159 ms` / P99 `0.0249 ms`，第 156 步全休眠）独立负载分组、`URE-0013` 第七世界 40 轮首帧分段复测（确认冷缓存 WebGL2 `9.71 s` 为 ANGLE D3D11 着色器编译，热缓存降至 `1.29–1.40 s` 反超 WebGPU `1.74–1.75 s`）、`URE-0014` 独立无历史新会话隔离副本五态重放。
>   - 唯一待验阻塞项：`URE-0009`（需物理中端/高端移动真机与第二款浏览器实际选用的桌面 GPU，按 [device-field-guide.md](../development/device-field-guide.md) 补齐）。
> - **仍存在的渲染底层缺口**：HDR 环境立方体（`.hdr` / cubemap / GGX 预过滤 / BRDF LUT）、3D 纹理体素化与 IBL 阴影、可插拔材质 Shader 注入点，以及 WebGL2 冷启动着色器编译优化（可独立评估 `KHR_parallel_shader_compile` 或延迟编译）。下文保留初始缺口调研基线，当前实现与验收结果以 [engine-tasks.json](../development/engine-tasks.json) 及各专项记录为准。（2026-12-23 注：环境立方体/多次散射 IBL 已由 P7 / [ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md) 补齐；材质着色器注入已由 [ADR-0112](../adr/0112-material-shader-extensions.md) 落地；3D 纹理/体素 IBL 已由 [ADR-0125](../adr/0125-texture3d-and-voxel-ibl-occlusion.md) 落地；仍待接入示例或无跨后端视觉回归的项见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) §10。）
>
> **初始基线（2026-12 调研起点）**：22 个包 / 289 个源文件 / 约 49k LOC / 66 个测试文件（203 个测试）/ 28 篇 ADR / 无 CI。
>
> **状态标记**：`缺失` = 完全没有；`有壳` = 有契约或骨架、实现为空或单路径；`近似` = 用别的机制凑出观感；`原生` = 真正实现。

---

## 1. 参考基准（外部 demo）

| demo                                | 内容                                                                            | 拆解                         |
| ----------------------------------- | ------------------------------------------------------------------------------- | ---------------------------- |
| `#MX2Z99#185` Particle Sun          | 3 个 additive 粒子系统叠出太阳 + NPE 节点图编辑器                               | 粒子部分可行，编辑器无对应物 |
| `#H2BUJ1#20` Animated voxel shadows | `IblShadowsRenderPipeline`：体素化 + 体素追踪 + 屏幕空间阴影 + 每 2 帧更新      | 整条链缺失                   |
| `#8R5SSE#587` IBL Shadows Demo      | 同上完整版：HDR cubemap 环境、天空盒地面投影、阴影 remanence 累积、debug passes | 整条链缺失                   |

**仓库里已有探针**：[apps/examples/ibl-probe](../../apps/examples/ibl-probe/src/probe-panel.ts) 对 `#8R5SSE#587` 做过"零引擎改动"复现，自评 7 项参考特性 = 🟢 2 原生 / 🟡 2 近似 / 🔴 3 缺失。本文与该探针结论一致，**不要重复做归零尝试**。

---

## 2. 两个新 demo 暴露的缺失链

Babylon 的两个 demo 是同一管线，真正卡住的是一条从资产到 GI 的完整链路：

```
.hdr / 6 面图  →  cubemap 纹理  →  GGX 预过滤 mip 链  →  BRDF LUT
      ↓                                                    ↓
 3D 纹理体素化  →  体素追踪（方向遮蔽）  →  屏幕空间阴影  →  历史帧累积（remanence）
      ↓                                                    ↓
            材质侧 shader 注入（addShadowReceivingMaterial）
```

对照 URE 现状，这条链上**只有最后一格在"近似"层面存在**（GTAO 提供屏幕空间 AO，CSM 提供直射阴影），前面每一格都是断的：

| 链路环节                               | 现状                                                | 状态           | 证据                                                      |
| -------------------------------------- | --------------------------------------------------- | -------------- | --------------------------------------------------------- |
| HDR 环境贴图（.hdr / RGBE）            | 无解析器                                            | 缺失           | `@ure/assets/src` 只有 glTF/KTX2                          |
| cubemap 纹理                           | `IRenderBackend` 只有 2D 纹理，全仓无 `samplerCube` | 缺失           | [handles.ts](../../packages/renderer-core/src/handles.ts) |
| 环境预过滤（GGX mip、irradiance 卷积） | 无；只有解析半球近似                                | 缺失           | ibl-probe `env` 行                                        |
| BRDF LUT                               | 无                                                  | 缺失           | 同上                                                      |
| 3D 纹理 + 体素化                       | 无 3D 纹理、无体素 pass                             | 缺失           | `TextureFormat` 仅 rgba8/rgb8/depth24                     |
| 体素追踪 / CDF                         | 无                                                  | 缺失           | 同上                                                      |
| 屏幕空间 IBL 可见性                    | 无；GTAO 只统计 AO 不追踪可见性                     | 近似           | ibl-probe `ssibl` 行                                      |
| 阴影历史累积（remanence）              | 无；TAA 只做抗锯齿                                  | 缺失           | —                                                         |
| 天空盒地面投影                         | 无 `BackgroundMaterial` 等价物                      | 近似           | ibl-probe `ground` 行                                     |
| 材质 shader 注入                       | **无注入点**：33 个固定 program                     | 缺失（结构性） | `renderer-webgl2/src/gl-programs.ts`                      |
| 反射可见性                             | Hi-Z + 时域 SSR 已可用（参考 demo 无此能力）        | 原生           | ADR-0018                                                  |

**结论**：这两个 demo 不是"缺一个特性"，而是缺 **环境贴图体系 + 体素/计算型 GI + 材质可扩展性** 三块地基。其中"材质 shader 注入"是结构性障碍——现有每个新光照特性都必须改内建 shader，这决定了 WebGPU 迁移不能只做后端替换。

---

## 3. 缺口总表

量级：`S` < 1 天，`M` 1–3 天，`L` > 3 天。

### 3.1 渲染（P0，阻断类）

| 缺口                            | 现状                                                        | 影响                               | 量级 |
| ------------------------------- | ----------------------------------------------------------- | ---------------------------------- | ---- |
| 无 MSAA                         | `FramebufferDesc` 无 samples；antialias 只作用于 backbuffer | 开后处理即失去硬件 AA              | M    |
| 无压缩纹理上传                  | `TextureFormat` 仅 rgba8/rgb8/depth24；KTX2 只能转 RGBA8    | 显存 ×4，移动端 OOM                | M    |
| 无各向异性过滤                  | 探测到 `EXT_texture_filter_anisotropic` 但从未使用          | 斜视地面糊                         | S    |
| 无 sRGB 纹理格式                | 无 `SRGB8_ALPHA8`，shader 用 `pow(2.2)` 近似                | PBR 色偏                           | S    |
| 无 cubemap / 3D 纹理 / 纹理数组 | 单一 2D 纹理契约                                            | 环境贴图、体素、LUT 阵列全部不可做 | M    |
| 无材质 shader 注入              | 33 个固定 program，无插件点                                 | 每个新光照特性都要改核心           | L    |
| 点光/聚光无阴影                 | `ShadowTechnique` 只有单图/CSM                              | 室内/夜景失真                      | L    |
| LOD / 遮挡剔除                  | 离散 LOD 已落地（ADR-0127）；遮挡剔除仍仅 CPU AABB 视锥     | 大场景过绘制                       | M    |
| HDR 仅 RGBA16F                  | 无 32F 回退                                                 | 长链精度不足                       | S    |

### 3.2 渲染（P1，能力类）

morph target、静态 GPU 合批 / indirect draw、PBR 缺 sheen/anisotropy/iridescence/transmission、着色器变体与预编译、蒙皮 48 骨 uniform 上限（无 joint texture）、无 OIT、粒子整批在透明之后、bloom 多级已完成（ADR-0128）、motion blur 已完成（ADR-0129）、WebGPU 后端空实现。（2026-12-23 注：静态 CPU 合批 `buildStaticBatches` 与离散 LOD 已落地 ADR-0127；WebGPU 仍缺 compute 候选化的 GTAO/剔除/Bloom 与 drawIndirect。）

### 3.3 模拟与玩法

| 缺口                                                    | 现状                                                    | 量级 |
| ------------------------------------------------------- | ------------------------------------------------------- | ---- |
| 碰撞体只有 sphere/box/capsule/plane/heightfield，无 CCD | [colliders.ts](../../packages/physics/src/colliders.ts) | L    |
| 只有 `DistanceConstraint`，无角色/车辆控制器            | —                                                       | L    |
| 动画无混合树/IK/根运动/帧事件/morph                     | `AnimationPlayer` 仅 play/crossFadeTo                   | L    |
| 导航只有栅格，无 NavMesh/off-mesh link                  | `nav-grid.ts`                                           | L    |
| 地形无流式加载；编辑后 chunk 缓存不失效                 | `terrain-chunk.ts` 缓存 key 无 revision                 | M    |
| 水面固定 4 波 Gerstner，无浮力适配器                    | `gerstner.ts`                                           | M    |
| 粒子纯 CPU；transform-feedback 路径未进帧               | `gl-transform-feedback.ts` 仅测试引用                   | M    |
| 物理单线程；`WorkerComputePool` 零引用                  | —                                                       | L    |

### 3.4 平台与工程

无 CI；`apps/*` 不在 typecheck 范围（根 `tsconfig.json` 只 references packages）；glTF 无 KHR 扩展/Draco/meshopt；无编辑器/HUD/typedoc；音频仅 StereoPanner；资产无取消/重试/内存上限；无覆盖率阈值；无 headless 渲染。

### 3.5 延续项（粒子 demo）

- **已全部补齐（2026-12-18，`20b4e4d`）**：`@ure/particles` + 双后端（WebGL2 / WebGPU）已落地 **球壳发射（`sphereShell` + `radialVelocity`）**、**逐粒子各向异性 Quad（直打 GPU `params.zw`）**、**确定性 Prewarm（`prewarm()` / `prewarmSeconds`）**、**声明式粒子预设 JSON（`parseParticlePresetJson` / `instantiateParticlePreset` / `createSunPresetJson`）**，以及**贴法线切平面朝向粒子（`billboardMode: 'aligned'` / `surfaceAligned: true`）**，并交付全原创单太阳演示 `pnpm demo:sun`（`apps/examples/vfx-showcase/sun.html`，`assets/heliosphere/` 共 3 张 138.8 KB 原创贴图）。

---

## 4. WebGPU 迭代路线

> **已有计划，不要另立门户**：仓库内已有提交过的 [webgpu-primary-migration-plan.md](../development/webgpu-primary-migration-plan.md)（Stage 1–6，含工时与验收标准）。**排期以该文档为准**；本节只是"能力缺口"视角的垂直切片，两者大致对应：Phase 0 ↔ Stage 1，Phase 1 ↔ Stage 2，Phase 2 / 3 ↔ Stage 3–4，Phase 4 ↔ Stage 6。

### 前置判断

1. **不要先重写 WebGL2**。两后端并行是 ADR-0004/0011 的承诺，先补抽象再做第二实现。
2. **先做后端口径一致化**，再做特性：现在 `setPipelineState` 在 WebGL2 里是"绑 program + 状态"，WebGPU 里是"绑 pipeline"，语义必须先在 `renderer-core` 收敛。
3. **compute 是新能力，不是移植**。粒子、体素化、SSAO 都应该以 compute 为一等公民重新设计，而不是把 GLSL 逐行翻成 WGSL。

### Phase 0 · 后端无关抽象（必须先做，约 1–2 周）

- [ ] `TextureDesc` 增加 `dimension: '2d' | 'cube' | '3d'`、`mipLevels`、`usage`（sampled / storage / attachment）
- [ ] `TextureFormat` 增加 `rgba16f`、`rgba32f`、`srgb8-alpha8`、`depth32f`、`bc7`、`astc`、`etc2`
- [ ] 定义统一的 pipeline key：`{ shaderId, vertexLayout, blend, depthTest/depthWrite, targetFormats, sampleCount, topology }`
- [ ] 定义 binding layout 描述符（group / binding / 类型），由 `renderer-core` 生成，WebGL2 侧映射为 uniform location，WebGPU 侧映射为 bind group layout
- [ ] 统一 uniform 块布局（std140/std430 兼容），消除"逐 uniform 调用"假设
- [ ] `IRenderBackend` 增加 `dispatch(compute)`、`drawIndexedIndirect`、`writeBuffer`
- [ ] RenderGraph pass 显式声明读/写资源与 usage，用于推导 barrier / load-op / clear
- [ ] 能力查询 `CapabilityRegistry` 增加 `compute`、`storageBuffers`、`indirectDraw`、`timestampQuery`、`float32Filterable`

**验收**：同一个 render graph 在 mock backend 上跑通，且两个真实后端都只通过上述抽象出图。

### Phase 1 · WebGPU 功能对等（主战场）

- [ ] 真实 render pipeline 创建与缓存（`createRenderPipelineAsync` + 预热，对应 `KHR_parallel_shader_compile`）
- [ ] bind group 与 uniform / storage buffer 真实绑定；`setPipelineState`、`clearTarget` 落地
- [ ] sampler / 纹理（2D + sRGB）上传与绑定
- [ ] 深度比较采样器（PCF 阴影）
- [ ] MSAA（sampleCount + resolve）
- [ ] 补齐缺失的 draw 命令：instanced mesh / grass / ribbons / instanced shadow casters / decals / sky / debug lines
- [ ] 完整后处理链（当前只有全屏三角空实现）
- [ ] `timestamp-query` 接入 `getGpuPassTimings`（含降级）
- [ ] context lost / restored 后资源重建
- [ ] WGSL 与 GLSL 共享 chunk（光照/编码/阴影采样），避免双份算法漂移

**验收**：playground 的 PBR + CSM + 粒子 + postFX 在 WebGPU 下与 WebGL2 视觉一致（同一相机、同一帧，允许 ±1/255）。

### Phase 2 · 资产与图像地基（解锁 IBL 链）

- [ ] HDR 解析器（`.hdr` RGBE 至少，`.exr` 可选）
- [ ] cubemap 纹理 + equirect → cubemap 转换
- [ ] GGX 预过滤 mip 链 + irradiance 卷积 + BRDF LUT（离线烘焙进 KTX2 优先，运行时次之）
- [ ] 压缩纹理上传（BC7 / ASTC / ETC2）+ 选型策略（按设备能力挑容器）
- [ ] 天空盒地面投影（`BackgroundMaterial` 等价物）
- [ ] 环境旋转与强度作为第一等参数进入 `RenderEnvironment`

**验收**：`ibl-probe` 的 `hdr` 行从 🔴 转 🟢，金属反射里能看见实景。

### Phase 3 · Compute（WebGPU 真正的增量）

- [ ] compute pipeline + storage buffer + 原子操作基础设施
- [ ] 体素化 pass（triplanar 写入 3D 纹理，atomicMax）
- [ ] 体素追踪（方向遮蔽 + CDF 构建 + 空间模糊）
- [ ] 屏幕空间阴影追踪 + 历史帧累积（remanence）
- [ ] GPU 粒子（替代 CPU SoA 的逐帧打包）
- [ ] GTAO / SSAO / bloom 下采样链迁 compute
- [ ] 水体 / 地形 LOD 剔除迁 GPU（配合 Phase 4 的 indirect）

**验收**：`ibl-probe` 的 `voxel` 与 `ssibl` 两行转 🟢；体素化在 6^3 分辨率下 ≤ 1.5ms（中端独显）。

### Phase 4 · GPU 驱动渲染（长期）

- [ ] indirect draw / multi-draw
- [ ] GPU 视锥与遮挡剔除（Hi-Z 复用现有金字塔）
- [ ] bindless / 纹理数组（材质表）
- [ ] subgroups（可选，需能力探测）
- [ ] 静态合批与网格合并工具

**验收**：draw call 与物体数解耦；1 万实例场景 CPU 提交时间 < 2ms。

---

## 5. 明确非目标

- 不做 WebGL1 降级。
- 不为 WebGPU 单独维护一套算法：WGSL/GLSL 必须共享 chunk 或由同一 IR 生成。
- 不把 `@ure/renderer-core` 变成 WebGPU 类型容器（保持零 GPU API 引用）。
- 体素 GI 不做实时全动态（接受"每 N 帧更新 + 历史累积"）。
- 不在本阶段做 GPU 骨骼（joint texture）与 OIT，除非有具体项目需求。

## 6. 风险

| 风险                 | 说明                                                                     | 应对                                                      |
| -------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------- |
| feature 可用性       | `timestamp-query`、`subgroups`、`float32-filterable` 在移动端/旧驱动缺失 | 全部走能力探测 + 明确降级路径                             |
| 双后端测试成本       | 现有 203 个测试几乎都是 mock backend 或 CPU 逻辑                         | Phase 1 起补真实浏览器冒烟（Playwright），先只跑 3 个场景 |
| shader 双写漂移      | GLSL 33 个 program / WGSL 3 个                                           | Phase 1 强制 chunk 共享 + 一致性测试                      |
| Safari / 移动 WebGPU | 支持面窄于 Chromium                                                      | WebGL2 保留为默认后端，WebGPU 按能力启用                  |

## 7. 变更纪律

- 涉及后端边界、纹理契约、管线抽象的改动必须新增 `docs/adr/NNNN-*.md`。
- 每次改动跑 `pnpm verify`；涉及热路径跑 `pnpm bench`。
- 新增包/依赖边必须同步 AGENTS.md 的 DAG 表与 `tools/check-architecture.mjs`。

## 8. 外部参照：Babylon.js 的双后端做法（已核实）

Babylon 的"WebGL2 + WebGPU 兼容"不是一套代码两端跑，而是四件套叠加：

- **引擎工厂回退链**：`EngineFactory.CreateAsync` → `WebGPUEngine.IsSupportedAsync` → `Engine`（WebGL2）→ `NullEngine`；三者共同继承 `AbstractEngine`，公共逻辑只写一次。
- **编译产物抽象**：`IPipelineContext` 定义 `isAsync` / `isReady` / `setFloat` / `setMatrix` / `dispose` 等，WebGL 与 WebGPU 各有一份实现；材质只面向 `Effect` 与 context，从不直接碰 `WebGL2RenderingContext` 或 `GPUDevice`。
- **双 shader 源**：`ShaderLanguage { GLSL, WGSL }`，`ShaderStore` 同时有 `ShadersStore` 与 `ShadersStoreWGSL`；关键 shader 直接写 WGSL，其余走转译。
- **shader 改写 + 转译管线**（最值得看的一段）：`WebGPUShaderProcessorGLSL` 先把 GLSL **改写成 Vulkan 风格 GLSL**——给 sampler 补 `layout(set = N, binding = M)`、把 `sampler2D` 拆成 `texture2D` + `sampler` 再用 `#define name textureSampler(...)` 还原、把散装 uniform 自动打包进合成的 `LeftOver` UBO、`gl_FragColor → glFragColor`、`gl_InstanceID → gl_InstanceIndex`、Y 翻转与 z 由 `[-1,1]` 转 `[0,1]`、`dFdy` 取反；随后 glslang 编成 SPIR-V，再由 **twgsl**（Google Tint 的 WASM 封装，CDN 上的 `twgsl.js` / `twgsl.wasm`）转成 WGSL。转译的坑也留在代码里：`DisableUniformityAnalysis` 会往生成代码前插 `diagnostic(off, derivative_uniformity)`（`BABYLON.WebGPUTintWASM.DisableUniformityAnalysis = true` 就是这个）。
- **绑定组布局自动推导**：`_addTextureBindingDescription` / `_addSamplerBindingDescription` / `_addBufferBindingDescription` 在改写 shader 的同时收集 texture/sampler/buffer 的 set+binding 与 stage visibility，`_preCreateBindGroupEntries` 预建 entry——即 bind group layout 由 shader 源码反射得到，而非手写。
- **能力门控**：`engine.getCaps()`、`isWebGPU`、feature 级静态 `IsSupported`（如 `IblShadowsRenderPipeline.IsSupported`）——不支持就整条管线不创建，而不是运行期崩。
- **材质注入点**：`MaterialPluginBase` 提供 `getCustomCode(shaderType, shaderLanguage)` / `getUniforms(shaderLanguage)` / `prepareDefines` / `bindForSubMesh(UniformBuffer)` / `isCompatible(shaderLanguage)`；IBL 阴影"让所有 PBR 材质接收阴影"就是靠插件注入，而不是改引擎 shader。
- **资源统一**：`RenderTargetWrapper` 把 2D / cube / 3D / array 渲染目标统一，`UniformBuffer` 统一 std140 打包；`ComputeShader` / `StorageBuffer` 是 WebGPU-only 且走能力门控。

**战略信号**：Babylon 另外分出了 **Babylon Lite**——WebGPU-only、classless、纯数据 + 函数、极度 tree-shakable，且用「同一场景两引擎渲染 + 像素 MAD 阈值（中位 0.05）在 CI 里做门禁」来保视觉一致。这等于官方承认"一套代码长期兼容两端"成本很高。

**可借鉴（按本文路线归位）**：

- Phase 0：抄 `IPipelineContext` 式「编译产物接口」；抄引擎工厂回退链；抄 `RenderTargetWrapper` 的维度 / usage 统一；抄 `UniformBuffer` 统一打包（替换逐 uniform 调 location）。
- Phase 1：抄 `MaterialPluginBase` 注入点，解决"33 个固定 program"的结构性问题；但改进为「插件只声明语义注入点，语言由引擎生成」，不复制 Babylon 让插件按语言各写一份的负担。
- Phase 1：把 twgsl 只当**迁移期工具**——用它将现有 33 个 GLSL program 转出 WGSL 做对等基线，不作为长期运行时依赖。
- Phase 2–4：抄 feature 级 `IsSupported` + 能力位，补细粒度降级路径。
- **最该抄的一条**：像素 parity 门禁（同一场景两后端各渲一帧，MAD 阈值 + 固定种子 + CI），这同时补上本仓库"无 CI / 无视觉回归"的空白。

**不可照搬**：双份 shader 长期双维护（人力成本）、为兼容再养一条 WebGPU-only 引擎线、以及把插件兼容性做成"按语言各写一遍"的不对称设计。
