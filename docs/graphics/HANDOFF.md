# Seven Engine · AI 开发交接

## 2026-12-30 增量交接 · `URE-0041` CI 无头 Chromium SwiftShader 冒烟与双端 Parity

- **进度**：`URE-0041` 已完成本地验证并转入 `done`（未提交，基线 `3748809`）；详见 [ure-0041-ci-swiftshader-smoke.md](../development/ure-0041-ci-swiftshader-smoke.md) 与 [changelog-handoff.md](../development/changelog-handoff.md)。
- **关键改动**：WebGPU `formatWebGpuAdapterName()` 诚实标识软件适配器；`tools/browser-check.mjs` 支持跨平台 SwiftShader 启动与 stderr 诊断；P11 保留 v1 归档校验并新增 v2 真机/软件双模式校验；新增 `tools/ci-browser-smoke*`（区分 `env-limitation` vs `regression`）与 CI `browser-smoke` 作业 + 可选 `[self-hosted, gpu]` 槽位。
- **本地实测（Chrome 159）**：SwiftShader `--require-webgpu` 双后端通过（`google swiftshader`, P11 `maxDiff=1`, Playground 6 步 `worst>10=0.0197%`, `hardwareGpuVerified=false`）；RTX 4080 严格模式 P11 通过（`nvidia lovelace`, `maxDiff=7`）。
- **下一步**：推送后复核 GitHub Actions `ubuntu-latest` `browser-smoke` 实跑；队列下一单线任务为 **`URE-0042`**（拆分 `@ure/renderer-core`）。

## 2026-12-28 收口交接 · Tier 0 治理收敛、全绿基线与 `@seven-engine/graphics@0.1.0-alpha`（`URE-0040`）

- **当前基线**：`dev-7w` 与 `main` 均同步于 `bbf631c`（已打标签 `@seven-engine/graphics@0.1.0-alpha`；另有历史标签 `v0.1.0-alpha.1`、`@seven-engine/graphics@0.1.0-alpha.1`），完整项目交接流水见 [changelog-handoff.md](../development/changelog-handoff.md)。
- **Tier 0 治理收敛（`3516b17`，[ADR-0140](../adr/0140-governance-convergence-and-tier0.md)）**：清零 24 张积压 `review` 并解耦至 [device-coverage-matrix.md](../development/device-coverage-matrix.md)；全部编号 ADR 统一 `- **Status:**` 状态头并自动生成 [INDEX.md](../adr/INDEX.md)；17 个应用/站点目标登记 [app-tiers.json](../development/app-tiers.json) 接入 CI `apps-matrix`；`AGENTS.md` 瘦身至 `6,528` bytes；`LICENSE` 恢复官方逐字 Apache-2.0 并补齐 `NOTICE`、`CONTRIBUTING.md`、Issue 模板与 [5 分钟上手指南](../api/graphics-quickstart.md)。
- **全绿 CI 基线（`2060108` + `106993f`）**：`.gitattributes` 补齐 `* text=auto eol=lf` 并保护二进制，清理 37 个真实 Prettier 差异文件（消除 Windows CRLF 假阳性）；根因修复 `sampleWeatheredWood` 板缝断崖（`uBorder`: `33.75 → 3.22`）并对齐 WebGL2 地形 POM `footprint` LOD 淡出契约断言。
- **`URE-0040` 自包含发布包（`9d9ff0f` → `4ec8473` → `bbf631c`，[ADR-0141](../adr/0141-graphics-alpha-single-package-distribution.md)）**：对外 npm scope 定为 **`@seven-engine/graphics@0.1.0-alpha`**（内部 22 个工作区包继续保持 `@ure/*` `private: true`）；产出 `dist/npm/seven-engine-graphics-0.1.0-alpha.tgz`（`779,736 B`，零 `workspace:*`、零运行时依赖、`6` 个共享 chunk ESM 子路径 + `5` 个 `./cdn/*` 单文件 + `198` 份 AST 重写 `.d.ts`）。通过干净房间离线 `npm install`、原生 Node ESM、双模式严格 `tsc --skipLibCheck false` 与 RTX 4080 无头 Chrome 双后端冒烟（`unique=243`，0 错误），已接入 CI `headless`。验收证据见 [URE-0040-alpha-release.md](./URE-0040-alpha-release.md)。
- **全量门禁**：`check:arch` 0 error · `check:graphics` **59/59**（0 skipped）· `typecheck` / `lint` / `prettier --check --end-of-line auto .` PASS · `vitest` **226/226 文件（686/686 用例）** · `check:plan` PASS（44 任务：`39` done / `1` blocked / `4` ready，141 ADRs，17 应用目标）· `check:compat` 7/7 · `check:graphics-pack` PASS。
- **待办 / 下一步**：
  1. 公网 npm 尚未上线（`npm view @seven-engine/graphics` 返回 `404`），待维护者在本机通过 **2FA** 手动执行 `npm publish ./dist/npm/seven-engine-graphics-0.1.0-alpha.tgz --tag alpha --access public --registry=https://registry.npmjs.org`。
  2. 队列下一首选单线任务为 **`URE-0041`**（CI 接入 SwiftShader 无头浏览器冒烟），其余 **`URE-0042`–`URE-0044`**（拆 `renderer-core`、Core/Full 与 P4 复审、Seven World M5 平衡）保持 `ready`。

## 2026-12-23 增量交接 · 官网 13 场景收口 + Seven World 新专项启动（分支 `dev-7w`）

- **官网与示例收口（基线 `codex/webgpu-iteration` @ `daf35ae`）**：官网 `https://ure-engine.pages.dev` 扩容至 13 个线上场景（`#12 羽毛蜂鸟`、`#13 NUC 13 机箱拆解`），`tools/deploy-cloudflare.mjs` 已收录 `nuc13-explorer`；`apps/examples/nuc13-explorer` 页面及元数据统一修正为官方写法 **`MiniMax M4`** 并重部署 `https://ure-nuc13-explorer.pages.dev`（`a3692a2f`）。注：官网封面图 `site/img/nuc13-explorer.png` 仍为上一版截图，如需同步左上角 `MiniMax M4` 字样可后续补截。
- **新专项分支 `dev-7w`（从 `daf35ae` 切出）**：正式启动原创立体战术 MOBA **Seven World** 长期研发。已建立活文档目录 [docs/seven-world/](../seven-world/README.md)：
  - [README.md](../seven-world/README.md)：Zero-Legacy 隔离声明、`[Invariant]`/`[Baseline]`/`[Hypothesis]` 弹性标签规范、文档索引与决策修订日志；
  - [01-design-blueprint.md](../seven-world/01-design-blueprint.md)：完整 14 章设计总纲 + 待验证假设调优追踪表；
  - [02-v1-architecture-and-data-model.md](../seven-world/02-v1-architecture-and-data-model.md)：独立 `apps/seven-world/` 五层单向依赖、30Hz 确定性模拟循环、核心概念契约、Stage 0 参数化白模管线与 M0–M5 里程碑。
- **核心约束**：不复用旧 `apps/the-seven-world` 地图/模型/耦合结构；严禁将 MOBA 业务写入 `packages/@ure/*`；当前阶段**零代码改动**。
- **下一步接手项**：**M0**（新建 `apps/seven-world/` 骨架 + `MapBlueprint` 单一数据源编译 Stage 0 标准白模竞技场 + `TopDownCameraController` / 右键移动 / 调试视图）。

## 2026-12-23 收口交接 · ADR-0130..0133 + feather-bird 苔藓/脚爪精修 + 远端部署与合并

- **`ADR-0130..0132`（MOBA / 通用游戏底座）**：双后端 GPU 实例化 VAT 骨骼蒙皮、通用动画关键帧事件、无头世界 HUD 与战争迷雾小地图（`@ure/graphics/advanced`）。
- **`ADR-0133`（`GAP-A02` 已解决）**：`@ure/geometry` 新增 `MeshSurfaceSampler` 与 `samplePixelBuffer`（256 项 IEC sRGB→linear LUT）；双后端零模板 VBO GPU 实例化微卡片/丝状毛发（`SurfaceStrandBatch`，支持 `MaterialShaderExtension`、`minPixelWidth`、root AO、Kajiya-Kay 光泽、逆光透射、CSM/单图阴影、MRT）；`createSurfaceFuzz` 暴露于 `@ure/graphics/advanced`。
- **`feather-bird` 精修**：栖枝苔藓重构为云雾林生态分布（`10,500` 根，裸皮概率剔除、细毛 `6.5%`、`minPixelWidth: 0.78`）；对照实拍微距照片完成脚爪四点精修（`spread: 0.062`、`rt: 0.0058` 并爪、锐利纯黑新月弯钩、藏跗跖、独立 `bird.feet.mat` `roughness: 0.44`）。实机 WebGPU 验证 `0 console error / 0 WGSL warning`。
- **全仓门禁（2026-12-23）**：`check:arch` 0 错误、`check:graphics` 58 pass / 1 skip / 0 fail、`typecheck` 0 错误、`lint` 0 错误、Vitest **`203/203 files, 574/574 tests`** 全部通过。
- **发布与合并**：更新 `site/index.html`（修复重复 `03` 编号、`133` ADRs、`203/574` 测试数据、新增 `ADR-0098–0133` 里程碑）与 README，重新部署 `ure-feather-bird`、`ure-nuc13-explorer` 与 `ure-engine`，提交并快进合并至 `codex/webgpu-iteration`。

## 2026-12-23 增量交接（续 3）· 表面采样 `MeshSurfaceSampler` 与 GPU 实例化微卡片/丝状毛发（ADR-0133，未提交）

- **`@ure/geometry`（`GAP-A02` 已解决）**：新增 `surface-sampler.ts`（`MeshSurfaceSampler` 面积加权 CDF + 零分配重心采样 + `triangleWeight` 过滤、`samplePixelBuffer` 静态 256 项 IEC sRGB→linear LUT + `bilinear`/`nearest` + `repeat`/`clamp`）。
- **双后端 GPU 实例化微卡片路径（`ADR-0133`）**：`@ure/renderer-core` 新增 `SurfaceStrandBatch`（48 bytes/根、`computeSurfaceStrandLodCount`）；WebGL2（`gl-surface-strands.ts`）与 WebGPU（`surface-strand-pass.ts`）从 `gl_VertexID`/`vertex_index` 零模板 VBO 生成视图对齐尖锥微卡片，支持 `minPixelWidth` 防闪烁、root AO、Kajiya-Kay 光泽、逆光透射、最多 4 盏附加方向光、单图/CSM 阴影、MRT 及 `MaterialShaderExtension` 顶点钩子。
- **`@ure/graphics/advanced` 与 `feather-bird`**：`packages/graphics/src/surface-fuzz.ts`（`createSurfaceFuzz`）仅从 `/advanced` 导出；`feather-bird` 的 `branch-glb.ts` 保留 `baseColorPixels`，`branch-extras.ts` 迁为交错 36k 根 `SurfaceStrandBatch`（接入 `sway` 弯曲与距离减密 LOD），`stage.ts` 经 `renderFrame` 第 12 参数提交。

## 2026-12-23 增量交接（续 2）· MOBA / RTS / ARPG 底座三件套 ADR-0130..0132（未提交）

> **分支 / 状态**：`dev/nuc13-engine-fixes`，接续下方 12-23 交接；所有改动仍未提交，勿回退/清理。

- **GPU 实例化骨骼动画纹理蒙皮（[ADR-0130](../adr/0130-instanced-vat-skinning.md)）**：`@ure/animation` 新增无头 `bakeBoneAnimationVat` / `encodeFloat16` / `decodeFloat16` / `sampleVatClipRow`（`rgba16f` 3 行仿射矩阵打包）；`@ure/renderer-core` 扩展 `InstancedMeshBatch.vatTexture`/`animData`、`packMeshInstanceAnim`、`createVatTextureDesc`；WebGL2（单元 `16` + `location 14`、`instModel * computeVatSkin` 保持 G007 法线契约）与 WebGPU（`@group(1) @binding(1)` + `vs_instanced_vat` / `vs_shadow_instanced_vat` + `VertexStreams.bindVatInstances`）双端对齐主 pass 与阴影 pass。
- **通用动画关键帧事件（[ADR-0131](../adr/0131-animation-keyframe-events.md)）**：`@ure/animation` 新增 `events.ts`（`sortAnimationEvents`、`collectClipEventsInStep`，完整支持 `once` 正/倒放、`loop` 跨圈与大 `dt` 多圈零漏零重、`ping-pong` 折返）；`AnimationClip` 新增只读 `events`，`AnimationPlayer` 支持 `minEventWeight`、push `onEvent` 与 pull 零 GC `drainEvents`。
- **无头世界空间 HUD 与战争迷雾小地图（[ADR-0132](../adr/0132-world-hud-and-minimap-module.md)）**：`@ure/graphics/advanced` 新增零 DOM 依赖 `WorldHudController` / `drawWorldHudToCanvas2D`（分段血条、延迟扣血残影、环形池飘字、迷雾与视锥裁剪、深度排序）及 `worldToMinimap`/`minimapToWorld`/`projectCameraFrustumFootprint`/`rasterizeMinimapFog`/`drawMinimapToCanvas2D`；默认 Core `@ure/graphics` 保持轻量不变。

## 2026-12-23 增量交接（续）· 性能/渲染架构 ADR-0126..0129 审计重构 + fuzzShells 轻量化（未提交）

> **分支 / 状态**：`dev/nuc13-engine-fixes`，接续下方 12-23 交接；所有改动仍未提交（含既有 NUC13 / pelican-ride 在途改动），勿回退/清理。

- **WebGL2 冷启动编译（ADR-0126，已重构）**：`GlBuiltInResources` 懒编译表（42 项，含 `bloomDownsampleProgram`，`initialize()` 0 个程序）；新增 `gl-prewarm-plan.ts` 的 `selectBuiltInProgramKeysForPlan(plan)` 按实际计划选择内置程序子集（空计划编译 0 个内置程序）；`GlShaderExtensionCache` 新增 `prewarmPlanAsync` 并与内置程序通过 `Promise.all` 并发执行 `KHR_parallel_shader_compile`；同步访问 `pending` 中程序直接 `completeGlProgram` 去重收口，避免重复 `linkProgram`。
- **大规模场景基础（ADR-0127，已重构）**：`computeScreenSpaceRadius` 支持正交相机（`|P[15]-1|<1e-4 && |P[11]|<1e-4` 不再除距离）；`selectLodLevelIndex` 改为无序遍历取最紧阈值；`mergeMeshPrimitives` 与 `buildStaticBatches` 放开支持 `TANGENT`（含负行列式 `w` 翻转）/`COLOR_0`/`TEXCOORD_1`，并按材质对象引用区分桶（避免同 `id` 不同实例误合并），仍拒绝蒙皮/非三角形/`CUSTOM_*`。
- **多级 Bloom（ADR-0128，已修复严重竞态与 viewport bug）**：双后端从“每层重采全分辨率”升级为真正 **4-tap tent 渐进降采样 (`i-1 -> i`) + 渐进上采样 (`i -> i-1`)**；WebGL2 新增 `bloomDownsampleProgram` 并在上采样时显式重置 `gl.viewport(dst)` + 几何衰减 `DEFAULT_BLOOM_LEVEL_DECAY`；WebGPU 拆分独立 `extractBuffer` / `mergeBuffer`，彻底消除单 submit 内 `queue.writeBuffer` 覆盖阈值的竞态，并发预热含 `fs_bloom_downsample`。
- **相机运动模糊（ADR-0129，已修复泄漏/光晕/条带）**：`GlMotionBlurPass` 新增 `release(gl)`，关闭或无深度缓冲时立即释放 HDR 目标（与 WebGPU 对齐）；双后端去除 `depth >= 0.9998` 硬裁切，天空/远平面按 `depth = 1.0` 重投影消除轮廓光晕，并引入确定性 Interleaved Gradient Noise (IGN) 分层采样消除 8 采样条带。
- **feather-bird 苔藓/细毛（恢复 4 小时前表面采样卡片版 `createBranchFuzz`）**：`scene/branch-extras.ts` 恢复为基于 `perch` 三角面面积加权 CDF 采样的 `28k` 短苔藓/绒毛 + `8k` 细毛三角形卡片（单网格单 draw，趾部变稀、根暗尖亮、顶面混苔），接入 `sway` 悬臂顶点弯曲（ADR-0112）；完整场景基线恢复为 **`~329k tris / 26 draws`**。
- **验证（2026-12-23 审计重构）**：`check:arch` 0 error（`mesh-ops.ts` 433 行、`gl-programs.ts` 426 行）；`check:graphics` 58 pass / 1 skip / 0 fail；`tsc -b`、`tsc -p tsconfig.tests.json --noEmit`、示例 tsc、改动文件 ESLint 全部通过；全仓 Vitest 194 files 中 192 files 在全量运行通过，`webgl2-backend.contract.test.ts`（适配按需预热计划，25/25）与 `kerr-torus.contract.test.ts`（并发超时复跑，2/2）随后全绿（合计 **194 files / 559 tests**）；`@ure/example-feather-bird build` 通过。
- **未完成/下一步**（对应 URE-MEMO-001 §3.1–3.2）：GPU Hi-Z 遮挡剔除、WebGPU drawIndirect / 静态 GPU 剔除；Compute 候选扩容（GTAO / 视锥剔除 / Bloom 计算化）与 `SelectionLedger` 实测门控；Naga 离线 AOT 模块级灰度工具；morph target、OIT；示例侧 AgX/Neutral/物理 DOF、`wingBlur` alphaMap、`?nopost` captureFrame、`AsyncAssetParser`、`@ure/graphics/advanced` 迁移。

## 2026-12-23 增量交接 · 图形缺口升级 ADR-0110..0125（未提交）

> **分支 / 状态**：`dev/nuc13-engine-fixes`，含 12-22 蜂鸟移植与既有 NUC13 / pelican-ride 改动，**全部未提交**，接手勿回退/清理。入口：[feather-bird README](../../apps/examples/feather-bird/README.md)、[缺口清单](feather-bird-port-gaps.md)、[ADR-0110..0125](../adr/)。

- **渲染 / 材质 / 后处理**：[ADR-0110](../adr/0110-pipeline-prewarm-and-async-compilation.md) `ForwardRenderer.prewarm()` / `GraphicsSession.prewarm()` + WebGPU `createRenderPipelineAsync`；[ADR-0111](../adr/0111-custom-render-pass-and-dual-scene-reveal.md) 公开自定义 `RenderPass` + `SceneOverlayRenderPass` 双场景 overlay/reveal；[ADR-0112](../adr/0112-material-shader-extensions.md) `MaterialShaderExtension`（GLSL/WGSL 注入、阴影同步、uniform 热更新）；[ADR-0113](../adr/0113-local-clipping-planes-and-material-overrides.md) 局部世界空间裁剪平面 + `SubmissionOverrideBuilder`；[ADR-0116](../adr/0116-material-wireframe-and-line-stats.md) `Material.wireframe` / `createWireframeMesh` / `FrameRenderStats.lines`；[ADR-0117](../adr/0117-cross-backend-frame-capture.md) 双后端 `captureFrame`；[ADR-0118](../adr/0118-material-alpha-map-and-vertex-alpha.md) `alphaMap` / `useVertexAlpha`；[ADR-0121](../adr/0121-billboard-dof-bokeh-and-depth-write.md) billboard DOF 散景 / `depthWrite` / `alphaCutoff` / unlit 片元钩子。
- **四阶段渲染升级**：`GAP-R06` / [ADR-0122](../adr/0122-postprocess-agx-neutral-grading-and-physical-dof.md) 双后端 `AgX` / `Khronos PBR Neutral` 色调映射、线性 `whiteBalance`、`lift`/`gradeGamma`/`gain` 与物理薄透镜 `dofAperture`/`dofFocalLengthMm`（保留 Reinhard/ACES 原文满足 G009 提取）；`GAP-R07` / [ADR-0123](../adr/0123-multi-directional-lighting.md) `MAX_EXTRA_DIRECTIONAL_LIGHTS = 3` + `RenderEnvironment.directionalLights`；[ADR-0124](../adr/0124-local-spot-and-point-light-shadows.md) 4×4 方形图集局部阴影（最多 8 瓦片，聚光 1 瓦片 / 点光 6 面，3×3 PCF）；[ADR-0125](../adr/0125-texture3d-and-voxel-ibl-occlusion.md) 原生 3D 纹理 + CPU 保守体素化 `voxelizeMeshesToTexture3D` + 3 漫反射半球锥 / 1 反射锥，`ibl-probe` 接入 `48×32×48 r8`（`voxel` 项转原生）。
- **资产 / 音频 / 图形门面**：`GAP-A01` / [ADR-0115](../adr/0115-gltf-gpu-resource-builder.md) `buildGltfResources` / `toGltfMaterialOptions` 与 `@ure/graphics` browser decoder / loaders；`GAP-A03` / [ADR-0119](../adr/0119-async-worker-asset-parsing.md) `AsyncAssetParser` + `AssetManager.loadGlbAsync` / `loadKtx2Async`；`GAP-G01` / [ADR-0120](../adr/0120-graphics-capability-layering.md) `@ure/graphics/advanced`；[ADR-0114](../adr/0114-spatial-audio-buses-doppler-and-procedural-generators.md) 空间音频总线、多普勒、空气吸收/背向遮蔽与程序化 PCM 生成器。
- **示例接入（feather-bird）**：实时双场景 Reveal（`?nopost` 保留 2D 回退）、后台 `prewarmColorScene()`、`H` 沿 `neck2→head` 真实裁剪 + 线框覆写、`sway` 顶点着色器悬臂弯曲（阴影同步）/`forest.ts` 360° 程序化散景背景球/`parts.ts` 眼睛 glint 着色器扩展、`branch-glb.ts` 迁至 `buildGltfResources`、`ambient.ts` 散景/深度写、`bird.fill`/`bird.rim` 改方向光、`sound.ts` + `sound-clips.ts` 纯程序化空间声景接入设置/`M` 键/按钮；界面升级为 Seven Engine 风格 HUD，加入原版 GitHub 链接、致谢与「仅用于演示/测试引擎/学习」声明、**中 / EN 即时双语切换**与移动端适配（单行横向滑动动作条、底部设置抽屉、致谢卡片、横屏紧凑布局）。尚未接入示例：设置面板 AgX/Neutral/物理光圈/白平衡（仍 ACES/Reinhard/None + `dofMaxBlur`）、`wingBlur` 的 `alphaMap`/顶点 alpha、`?nopost` 的 `captureFrame`、`AsyncAssetParser`、`@ure/graphics/advanced`；`fuzzShells` 仍为 hair cards 近似。
- **发布状态（2026-12-23）**：`apps/examples/feather-bird` 已加入 `tools/deploy-cloudflare.mjs` 与 `pnpm demo:feather-bird:deploy`，发布至 **`https://ure-feather-bird.pages.dev`**；官网 `ure-engine` 已加入「Feather Hummingbird / 羽毛蜂鸟」卡片并更新场景计数为 12。
- **验证（2026-12-23）**：`tsc -b`、`tsc -p tsconfig.tests.json --noEmit`、示例 tsc、`eslint .`、`pnpm check:arch`（53 warnings）、`pnpm check:graphics`（58 pass / 1 skip / 0 fail）、`vitest run`（**187 files / 538 tests** 全通过）、`@ure/example-feather-bird build` 均通过；补齐 ADR-0125 后旧 WebGL2/WebGPU 契约 mock 与 WebGPU 后处理/灯光尺寸断言（`webgl2-backend.contract.test.ts`、`dof/taa/webgpu-backend.contract.test.ts`），并调高蜂鸟集成测试并发超时。headless Chrome WebGL2/WebGPU 回归无 console error：实时 Reveal 开场、`nointro`/`drawing`/resize、投食/放虫/hop/flee、`H` 剖切、设置（14 行含声音）、暂停、演示正常；完整场景约 `329,190 tris / 26 draws`（开场结束，动态系统随活动变化），线稿模式 HUD `0 tris / 12 draws`（`lines` 单独统计）。
- **接下来**：先读 [feather-bird-port-gaps.md](feather-bird-port-gaps.md) §10。示例未接入/剩余项：AgX/Neutral/物理光圈与白平衡 UI、`fuzzShells` 14 层壳（扩展接口与模板测试已支持）、`wingBlur` `alphaMap`/顶点 alpha、`?nopost` 用 `captureFrame`、`AsyncAssetParser`、`@ure/graphics/advanced` 采用验证、`MeshSurfaceSampler`、跨后端截图 diff（GAP-Q01）、手机 gyro/tilt、`?wire`/`?bones`；移动端 `URE-0009` 真机仍保留。

## 2026-12-22 增量交接 · Feather 蜂鸟全场景移植（历史记录，缺口状态以上方及 gaps 文档为准）

> **当前分支**：`dev/nuc13-engine-fixes`（工作区含既有 NUC13 / pelican-ride 改动，**全部未提交**，接手勿回退/清理）。
> **示例**：`apps/examples/feather-bird`（`pnpm demo:feather-bird`，默认 `http://127.0.0.1:5188/`）。入口文档 [feather-bird README](../../apps/examples/feather-bird/README.md)；引擎/图形库缺口与升级验收 [feather-bird-port-gaps.md](feather-bird-port-gaps.md)。

- **完成内容**：参考工程 `codevember-2026/12` 全场景移植至 Seven Engine（不使用 Three.js）：84 骨 rig + 128 骨 GPU 蒙皮（ADR-0108）、`shadingModel:'feather'` 程序化羽毛与 `CUSTOM_0..7`（ADR-0107）、`branch.glb` / `EXT_texture_webp`（ADR-0109）、全部行为层（`Posture/Breath/Gaze/Blink/Ruffle/Tail/Wings/Mouth/Preen/Startle/Forage/Hop/Flee`）、`seeds/insects/ambient/sway/branch-extras/wingBlur/eye-texture`、设置面板、演示、暂停、`B` 转身、`H` 头部线框近似、快捷键与查询参数。
- **引擎修复**：WebGPU unlit 分支不再误乘 `COLOR_0` 顶点色（与 WebGL2 对齐，修复线稿中带顶点色部件变黑）；`packages/renderer-webgpu/src/wgsl-pbr.ts` + `packages/renderer-webgpu/tests/unlit-parity.contract.test.ts`。
- **已验证（2026-12-22）**：
  - `tsc -b`、`tsc -p tsconfig.tests.json --noEmit`、`tsc -p apps/examples/feather-bird/tsconfig.json --noEmit`、`eslint .`、`pnpm check:arch`、`pnpm check:graphics`（58 pass / 1 skip / 0 fail）、`vitest run`（**159 files / 470 tests**）、`pnpm --filter @ure/example-feather-bird build` 全部通过；改动文件 Prettier 通过（仓库历史 CRLF 文件仍会使全仓 `format:check` 失败）。
  - `tests/integration/feather-bird.test.ts` 6 用例：rig、姿态/骨骼、羽毛顶点契约、调色板、hop/flee/调色过渡、forage 叼取/吞咽。
  - headless Chrome WebGL2 / WebGPU 冒烟与交互回归无 console error：`nointro`/`drawing`/resize、开场 1.6s 线稿 + 遮罩预热 + smoothstep 淡入、投食被捕食吞咽、放虫、hop 回位、`F` 飞走返回、`wingBlur` 双后端在 `approach` 阶段可见并实际绘制、`B` 转身、`C` 调色、`H` 头部线框、设置面板、暂停、`D` 演示。完整场景约 `337,222 tris / 27 draws`（`branch.glb` + fuzz + 全部系统），线稿模式约 `2 tris / 13 draws`；headless 约 45–60 FPS。
- **示例侧近似（详见缺口清单）**：`fuzzShells` → hair cards；树枝顶点摇摆 → 提交矩阵线性化剪切/刚体摆动；开场线稿淡入 → 实时线稿抓帧遮罩 + 8 帧预热；`H` → 头部件白色线叠加（无局部裁剪平面）；眼睛 → 1D 虹膜贴图 + PBR；后处理仅 ACES/Reinhard/None 与 `dofMaxBlur` 映射；billboard 粒子不支持 DOF 散景；未移植图标轮盘/手机 gyro/`?wire`/`?bones`。
- **后续升级入口**：先读 [feather-bird-port-gaps.md](feather-bird-port-gaps.md)，优先级高项为 GAP-R01（线稿+彩色 Reveal pass）、GAP-R02（管线预热/异步编译）、GAP-M01（材质 shader 注入点）、GAP-Q01（跨后端视觉回归）。已有 ADR-0107/0108/0109；本轮 WebGPU unlit 对齐目前记录在缺口清单 GAP-M02 与 ADR-0109。

## 已交付（2026-12-19 历史交接）

2026-12-19，分支 `codex/webgpu-iteration`，前基线 `2d5651d`。已完成 URE-0038（**P0–P11 全阶段闭环**）、[ADR-0097](../adr/0097-particle-shader-specialization-and-half-res-particles.md)、**[ADR-0098](../adr/0098-anisotropy-polygon-offset-and-geometry-ops.md)–[ADR-0105](../adr/0105-solid-csg-boolean-operations.md) 全套几何/材质/MSAA/glTF/WebGPU 顶点属性/CSG 与 `URE-0039` 收口**、独立机箱拆解展品 **`@ure/example-nuc13-explorer`**（`pnpm demo:nuc13`，模型设计来源于 minimax M4 模型实现）以及 **TRISOLARIS · 三体三星观测台**（`@ure/example-three-body`，`https://ure-three-body.pages.dev`）升级接入 24,576 Compute 粒子星尘与 3D 棱面熔岩碎块。任务队列共 **39 项，`Eligible 0`**（`URE-0009` `blocked`，`URE-0015`/`URE-0017`–`URE-0039` `review`）。首先核对 Git 状态及 [任务队列](../development/engine-tasks.json)。最新代码以当前分支和本次交接为准。

- [P0 边界与回退](P0-boundaries.md) 和 [路线](README.md) 约定共享数学语义与行为契约，编译、执行、验证分离，保留 WebGL2 与 WebGPU 实现。[ADR-0081](../adr/0081-graphics-contracts.md) 仍是提案。未选定统一着色器编译器，未发布独立 Graphics 包。
- [收音机与 P2 Graphics Lab](../../apps/examples/studio-compare/README.md)：保留原 `index.html` WebGL2 双视图收音机，并新增 `lab.html`（[URE-0022](../development/ure-0022-graphics-lab.md)）实现 **CPU Float64 / Three.js r180 / Seven WebGL2 / Seven WebGPU** 四路同步对照、差异热力图、悬停四路像素探针、实时数值表与 `pnpm test:graphics-lab` 自动化采集。
- **P1（G001）**：[URE-0015](G001-ggx.md) 归档旧 GGX 反例，[0017](../development/ure-0017-lattice.md) 统一格点哈希，[0018](../development/ure-0018-taa-history.md) 隔离 TAA 历史，[0019](../development/ure-0019-ggx.md) 修正标准 GGX，[0020](../development/ure-0020-specular-aa.md) 几何法线 Specular AA，[0021](../development/ure-0021-specular-hdr-ref.md) 建立线性 HDR 多采样参考与硬件 GPU 计时。
- **P3（进行中）**：
  - [G002 / URE-0023](G002-fresnel.md)：建立 Schlick 菲涅耳契约，将 WebGPU 统一为具名精确五次多项式 `fresnelSchlick` / `fresnelSchlickRoughness`，Intel 双端 41,050 点最大误差 `2.78e-7`、端间 `5.96e-8`（1 ULP）。
  - [G003 / URE-0024](G003-smith.md)：归档旧可分离 Schlick-GGX 掠射崩塌（2,435×）与黄铜中角压暗（-30.8%）反例，将 WebGL2/WebGPU 直接光 PBR、清漆及 P2 Lab 参考同步升级至 Heitz 2014 高度相关 Smith GGX `visibilitySmithGGX`，Intel 双端 4,032 点相对误差 `1.84e-7`、端间 `1.67e-7`；P2 Lab 金属球对 Three.js 超 10 像素降 10 倍（`0.168% → 0.017%`），阶梯 PSNR `+1.19 dB`。
  - [G004 / G005 / URE-0025](G004-G005-brdf-lambert.md)：归档旧半金属 `kD = (1 - F) * (1 - metallic)` 黄铜偏绿反例（`brass-offpeak` 绿超红、损失 65.32% 红能量），验证 Lambert `1/π`、互易性与方向半球能量上界，并将双端直接光/解析 IBL/GI/地形及 P2 Lab 参考同步升级至 glTF 2.0 无色电介质 `fDiel` 混合；Intel 双端 48 通道相对误差 `2.42e-5`、端间 `3.32e-7`，P2 Lab 粗糙度阶梯对 Three.js 超 10 像素降 12.6 倍（`6.311% → 0.499%`，PSNR `37.25 → 43.08 dB`）。
  - [G006 / URE-0026](G006-srgb.md)：归档旧 `pow(1/2.2)` / `pow(2.2)` 近似在暗部 `0.003` 抬升 `+8.3/255` 及解码阈值 `0.04045` 压暗 `-72.5%` 的反例，将双端输出编码、贴图解码及 P2 Lab 默认 CPU 参考同步升级至 IEC 61966-2-1 分段 `linearToSrgb` / `srgbToLinear`（保留 `gamma != 2.2` 线性直通防重复编码）；NVIDIA RTX 4080 双端 12,336 点编码误差 `<= 1.86e-7`、解码 `2.88e-7`、往返与端间 `3.58e-7`，P2 Lab `encoding-greyscale` 对 Three.js r180 达到 `0/255`（`99.99 dB`），659 步 parity 全通过（最差 `0.1367%`）。
  - [G007 / URE-0027](G007-normal-matrix.md)：归档旧版实例化 `m * (n / scaleSq)` 在父缩放×子旋转剪切下偏转 `61.93°`（最差 `88.22°`）及奇异矩阵输出 `NaN` 的反例，将双端实例化顶点着色器统一升级至精确逆转置 `normalMatrixFromMat3` 并核对 9-float / std140 12-float 布局一致；NVIDIA RTX 4080 双端 90 浮点最大分量误差 `1.08e-7`、正交误差 `<= 5.47e-8`、角度误差 `<= 3.4e-6°`、端间 `1.19e-7`（1 ULP），659 步 parity 全通过（最差 `0.1367%`）。
  - [G008 / URE-0028](G008-projection.md)：核对 `minus-one-to-one` 与 `zero-to-one` 硬件深度一致，归档旧版 `(2*n*f)/(f+n-(2z-1)*(f-n))` 在宽范围远平面产生 `9.76e-4` 灾难性抵消的反例，将双端线性深度重建升级至无抵消 `(n*f)/(f*(1-z)+n*z)`；NVIDIA RTX 4080 双端 768 点最大相对误差降至 `1.43e-7`（提升 6,825 倍）、端间 `2.03e-7`，659 步 parity 全通过（最差 `0.1367%`）。
  - [G009 / URE-0029](G009-tonemap.md)：统一 WebGL2/WebGPU 主渲染与后处理共享具名 `toneMapReinhard` / `toneMapAces` 并增加 `65504.0` 极端 HDR 防溢出保护；NVIDIA RTX 4080 双端 3,156 点 Reinhard 误差 `1.00e-7`、ACES `<= 1.85e-7`、端间 `1.79e-7`、`1e20` 零 `NaN`，659 步 parity 全通过（最差 `0.1367%`）。
  - [G010 / URE-0030](G010-white-furnace.md)：建立白炉测试契约并直接在 RTX 4080 上对生产 `evaluateDirectPbr`/`brdf` 做 1024 点 Hammersley GGX 重要性采样积分（60 点/端），实测单次散射在 `N·V=1, r=1` 符合解析极限 `1 - ln(2) ≈ 0.3069`（损失 `69.3%`，误差 `<= 2.60e-6`），Turquin 多次散射补偿恢复至 `1.000`（误差 `1.19e-7`），端间 `4.35e-6`。**P3 阶段全部闭环**。
- **P4（编译工具选择，URE-0031）**：[P4-shader-compilers.md](P4-shader-compilers.md) 在 NVIDIA RTX 4080 WebGL2/WebGPU 双端实测对比手写 GLSL/WGSL、`WGSL + Naga 31.0.1` 与 `Slang 2026.24.1`（256 点 G001–G009 数学核心 + 带 UBO/贴图 PBR 材质 + `workgroupBarrier` 反例）：三路均达成 `0/255` 材质一致与零 `NaN`；保留 Slang 直出不支持 `glsl_300_es` / WebGL2 ANGLE 编译失败及 Naga 拒绝 ES 3.00 Compute 反例；**决策**：P5–P6 维持手写双端为默认基线（gzip `2,021 B`），选定 **WGSL + Naga 离线 AOT**（`5.33 MB`、`15.2 ms`、gzip `2,699 B`）为唯一单源候选，暂不采用 Slang（`116.97 MB`、无原生 ES 3.00、转译慢 `20.9×`）。**P4 阶段闭环**。
- **P5（独立图形入口，URE-0032 / [ADR-0090](../adr/0090-standalone-graphics-entry.md)）**：[P5-standalone-entry.md](P5-standalone-entry.md) 在既有三个渲染包中提炼脱离 `Engine` 的 `createGraphicsSession` / `GraphicsSession` 及 `webgl2BackendCandidate` / `webgpuBackendCandidate` 独立入口（创建、有序候选回退与审计、尺寸/画质同步、绘制/校验绘制、上下文/设备丢失恢复、初始化取消与幂等释放），并优化 `openWebGpuSession` 在调用 `canvas.getContext('webgpu')` 前完成设备申请以避免污染画布；调频收音机（69,872 三角形）与 P2 Graphics Lab 已全部脱离 `Engine`；Intel(R) Graphics (`0x0000A7AA`) 实测：独立 GL2 vs Engine GL2、独立 GPU vs GL2、WebGL2 上下文恢复、WebGPU 自动设备恢复与同画布 GPU→GL2 回退五项均达 `0/255`，P2 Lab 四样本 `0/255`，13/13 应用构建与 `core-0.1` 兼容全通过。**P5 阶段闭环**。
- **P6（轻量化，URE-0033 / [ADR-0091](../adr/0091-lightweight-core-graphics-path.md)）**：[P6-lightweight.md](P6-lightweight.md) 为 7 个基础与渲染包启用 `"sideEffects": false`，并新增并行 Core Profile（`CoreRenderer` / `createCoreGraphicsSession` / `WebGL2CoreBackend` / `WebGPUCoreBackend` / 共享 `browser-device.ts`），按需延迟编译 1–3 个核心着色器；Vite 6.4.6 / gzip-9 实测最小 PBR 立方体：Core WebGL2 `23,211 B`（较 Full `129,533 B` 降 **82.1%**，小 Three.js r180 `117,674 B` **5.1×**）、Core WebGPU `26,118 B`（较 Full `109,496 B` 降 **76.1%**，小 Three.js **4.5×**），18 类无关专项模块零渗漏；Intel 真机冷启动 WebGL2 `36,308 ms (38 prog) → 327 ms (1 prog)`（快 **111×**）、WebGPU `2,948 ms → 322 ms (1 mod)`（快 **9.2×**），最小立方体与 69,872 三角形调频收音机全项 `0/255` 一致且零校验错误。**P6 阶段闭环**。
- **P7（HDR 与环境光，URE-0034 / [ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md)）**：[P7-hdr-ibl.md](P7-hdr-ibl.md) 实现 Radiance `.hdr`（RGBE）编解码（`@ure/assets`）、`rgba16f` 与原生 6 面 Mipmap `CubemapDesc`/`CubemapHandle` 契约（含设备丢失自动重建）、100% 可 Tree-Shake 的确定性 CPU 烘焙器（GGX 预过滤 + L2 SH 漫反射 + G003 高度相关 Smith BRDF LUT）以及 WebGL2/WebGPU（Core + Full）Fdez-Agüera (2019) 多次散射 IBL 能量补偿；Intel(R) Graphics (`0x0000A7AA`) 实测：`.hdr` RLE（14,655 B）→ 64×6×5 `rgba16f` 立方体 + 64px BRDF LUT 烘焙 `156.6 ms`；白炉 `r=1` 单次散射 `83/255`（能量损失）→ 多次散射双端均恢复 `255/255`（`maxDiff = 0`）；材质球阶梯、69,872 三角形调频收音机与海岸场景 Core 双端全项 `0/255`，Full 双端 `1/255` / `1/255` / `0.0013% >10`，零 WebGPU 校验错误，P6 轻量化包体零渗漏。**P7 阶段闭环**。
- **P8（持续优化与能力选择，URE-0035 / [ADR-0093](../adr/0093-capability-selection-and-replayable-optimization.md)）**：[P8-capability-selection.md](P8-capability-selection.md) 在 `@ure/renderer-core` 新增零依赖、100% Tree-Shakeable 的 `selectBestCandidate` / `replaySelectionLedger` / `SelectionLedger` 能力选择与自动回滚契约，并以 HDR IBL GGX 预过滤（`128×128 × 6 面 × 6 Mip`，`131,040` 纹素，固定种子 `20261217`）在 NVIDIA RTX 4080 真机批量评测 4 候选：WebGPU Compute Shader 墙钟 `2.40 ms`（硬件 `timestamp-query` `0.131 ms`）相对 CPU LKG `154.40 ms` 提速 **`64.3×`**，RMSE `2.68e-4`、白炉误差 `1.19e-7`、零校验错误；故意偏置的 2-spp 反例被拒（`failed-correctness`），缺能力候选被拒（`rejected-capability`），WebGL2 档案安全拒绝 3 项 Compute 候选并选中 CPU LKG，故障回滚场景确定性回滚至 `cpu-ibl-baker-v1`（`rolledBack = true`），离线重放拒绝篡改账本与放宽预算。
- **P9（生产级 Compute IBL 接入与 `ibl-probe` HDR 实景升级，URE-0036 / [ADR-0094](../adr/0094-webgpu-compute-ibl-production-pipeline.md)）**：[P9-compute-ibl.md](P9-compute-ibl.md) 在 `@ure/renderer-webgpu` 新增 100% Tree-Shakeable 的 `bakeHdrEnvironmentWebGPU` 与接入 P8 `SelectionLedger` 的 `bakeHdrEnvironmentAuto`（WebGPU 走 GPU Compute、WebGL2 自动走 CPU LKG、异常自动回滚）；升级 `apps/examples/ibl-probe` 接入真实 `128×6×6` HDR 立方体多次散射 IBL，`hdr` 与 `env` 行均转 **🟢 原生**（参考 7 项升级为 `🟢4 🟡1 🔴2`），RTX 4080 上 `pnpm test:ibl` 桌面与紧凑双后端及回退全通过（帧间隔中位 `6.2–6.3 ms`）。
- **P10（硬件压缩纹理管线，URE-0037 / [ADR-0095](../adr/0095-compressed-textures-and-capability-selection.md)）**：[P10-compressed-textures.md](P10-compressed-textures.md) 扩展 `TextureFormat` 支持 `bc7` / `astc-4x4` / `etc2-rgba8`，新增 100% Tree-Shakeable 压缩纹理契约与基于 P8 `SelectionLedger` 的 `selectCompressedTextureFormat`，并在 WebGL2（`compressedTexImage2D` + `probeWebGL2CompressedFormats`）与 WebGPU（`bc7-rgba-unorm` / `astc-4x4-unorm` / `etc2-rgba8unorm` + `openWebGpuDevice` 自动申请特性）打通硬件上传；RTX 4080 实测 KTX2 → BC7（`4,096 B` vs RGBA8 `16,384 B`，**`4.0×` 显存压缩**）双端对 RGBA8 及端间对照全项 **`0/255`**、零 WebGPU 校验错误，离线重放与篡改检测全通过。
- **P11（独立轻量图形库 `@ure/graphics`，URE-0038 / [ADR-0096](../adr/0096-standalone-graphics-library-package.md)）**：[P11-standalone-graphics-sdk.md](P11-standalone-graphics-sdk.md) 新增零三方依赖顶层门面包 `packages/graphics`（5 个按需 Tree-Shake 子路径：默认双端、`webgl2`、`webgpu`、`ibl`、`textures`），提供 Three.js 风格极简 JS/TS API（`createGraphics` 支持 CSS 选择器、`createMesh`、`createMaterial`、`createCamera`、`MeshObject`、`OrbitController`、自动 `ResizeObserver`/DPR 及完整纯 JS 运行时参数/生命周期防护 [validate.ts](../../packages/graphics/src/validate.ts)）、零构建模板 [hello-js.html](../../packages/graphics/examples/hello-js.html) 与 5 份浏览器单文件 ES2022 产物（WebGL2 `37.3 KB` / WebGPU `40.7 KB` / 双端 `52.2 KB` / IBL `11.0 KB` / Textures `3.8 KB` gzip-9）；RTX 4080 纯 JS 零构建 HTML 与纯 Node ESM 直接导入实测均通过（`auto=webgpu` `0/255`、`webgpu vs webgl2` `0.000% >10`、零校验错误）。**P0–P11 全部闭环**。
- **粒子系统 5 项能力补齐与单太阳演示（`20b4e4d`）**：在 `@ure/particles` 补齐 `sphereShell` 球壳发射（[spawn-shape.ts](../../packages/particles/src/spawn-shape.ts)）、逐粒子各向异性 Quad（直打双端 `params.zw`）、确定性 `prewarm`、声明式粒子预设 JSON（[preset-json.ts](../../packages/particles/src/preset-json.ts)），并在 `@ure/particles` + `@ure/renderer-core` + `@ure/renderer-webgl2` + `@ure/renderer-webgpu` 全链路补齐**贴法线切平面粒子（`billboardMode: 'aligned'` / `surfaceAligned: true`）**；配套落地单太阳 WebGPU/WebGL2 观测台（`pnpm demo:sun`，[sun.html](../../apps/examples/vfx-showcase/sun.html)，零第三方素材）。旧概念版 `pelican-chronicle` 已清理（`43aae7a`），保留主力精制版 `pelican-ride`。
- **引擎 P0 粒子着色器特化、双端半分辨率通道与太阳 Demo 旗舰升级（[ADR-0097](../adr/0097-particle-shader-specialization-and-half-res-particles.md)）**：
  - WebGPU（`fs_billboard_standard_hdr` / `fs_billboard_standard`）与 WebGL2（`BILLBOARD_STANDARD_FRAGMENT_SHADER`）拆出极简 `standard` 粒子入口，消除 Uber-Shader VGPR 压力与冗余 `discard`；
  - `InstancedBillboardBatch` 新增 `halfRes?: boolean`，双端实现 1/2 宽高深度下采样（WebGPU `fs_depth_down` 2×2 最小深度、WebGL2 `blitFramebuffer`）与双线性合成（75% 填充率削减），补齐双端契约测试；
  - 太阳 Demo 升级为 3D 偶极嵌套磁力拱桥 + 沿弧 3D 拉伸等离子体流（[sun-prominences.ts](../../apps/examples/vfx-showcase/src/sun-prominences.ts)）、Nano Banana 重制三张 `512×512` 贴图 + 三线性 Mipmap、呼吸强弱交替日冕、爆发脉冲、修复 WebGPU 画布替换后的拖拽缩放并完成移动端双指缩放/双击脉冲/可折叠抽屉适配；实机 WebGPU 从 `20–25 FPS` 提升至稳满 **`60 FPS`**，WebGL2 提升至 **`51–55 FPS`**。当前门禁：`check:plan` 38/38、`check:graphics` 59/59、`pnpm test` 130 files / 383 tests、`check:compat` 7/7 全绿。
- **官网改版与 Cloudflare 发布（`site/`）**：[site/index.html](../../site/index.html) 采用正式中英文文案并配备独立 `中文 / EN` 切换与 `9.2 KB` gzip 双后端实时史瓦西黑洞 Hero（[site/src/hero-blackhole.ts](../../site/src/hero-blackhole.ts)）。本轮已同步上新 **三体三星观测台（`01 / FEATURED` 首焦，配实机截图 `site/img/three-body.png`）**，粒子太阳顺位 `02`（实时展示场景总量升级为 **11 个**），中文标题统一为纯中文，并已发布至 **`https://ure-engine.pages.dev`**。
- **独立三体三星观测台（`@ure/example-three-body`，`pnpm demo:three-body`，`https://ure-three-body.pages.dev`）**：
  - 100% 独立包（[apps/examples/three-body](../../apps/examples/three-body/README.md)），零外部素材，与单太阳 Demo 完全解耦；
  - 物理内核（[simulation.ts](../../apps/examples/three-body/src/simulation.ts)）：无头确定性 `Float64` 4 阶 Yoshida 辛积分纯牛顿引力、解析球体互掩蚀、辐射平衡热力学、8 种三体纪元（含原著「三颗飞星 · 长夜脱水」与「坠日终结 · 文明轮回」）、洛希潮汐应力、蝴蝶效应克隆影子轨道及 4 组编舞（`7/7` 单测 [three-body-sim.test.ts](../../tests/integration/three-body-sim.test.ts) 全绿）；
  - 视觉与视角：3 颗独立程序化光球恒星（含保体积互潮汐形变、近掠 L1 等离子物质桥、远距钻石飞星演进）、4 贴图 PBR 三体行星（真实引力轴潮汐拉伸 + 动态三色瑞利大气壳 + 宽幅双层连续切线弯曲彗尾 + L1/L2 潮汐剥离流）、360° 无缝银河深空全景穹顶 + 2,200 针尖星场、36 刻度 3D 垂直落线与合力箭头星盘、以及 88° 超广角（滚轮 `58°–108°` 可调）球面曲率地表仰望视角（含真实昼夜大气散射与「三颗飞星」漆黑银河长夜）；
  - 专属 UI（[hud-charts.ts](../../apps/examples/three-body/src/hud-charts.ts)、[styles.css](../../apps/examples/three-body/src/styles.css)）：新中式 × 未来超现实「玄穹渾天觀星儀」全息浮窗（朱砂印章、榫卯鎏金角标、实时温度/潮汐双通道示波器、十二辰旋转浑天雷达、底部防遮挡敕令 Toast、桌面/移动双端适配及 `H` 纯净观赏模式）；
  - [ADR-0098](../adr/0098-anisotropy-polygon-offset-and-geometry-ops.md)–[ADR-0105](../adr/0105-solid-csg-boolean-operations.md) 已落地：各向异性过滤 / `polygonOffset` / Alpha Mask 阴影 / 透明实例化 / 离屏 HDR 4× MSAA & `alphaToCoverage` & 尺度感知接触阴影（`ADR-0100`）；`@ure/geometry` 扩展属性（`TEXCOORD_1 = 12`）、参数体素、曲线/轮廓、OBB/凸包/TLAS、`refitMeshBVH` 及**双精度迭代 BSP 实体 CSG 布尔运算内核**（`ADR-0101` / `ADR-0105`）；Core 材质对齐与 `@ure/graphics` `SceneGroup` / `OrbitController` 升级（`ADR-0102`）；glTF PBR 扩展解析、运行期 `det < 0` 剔除翻转、双端 `TANGENT`/`COLOR_0`/`TEXCOORD_1` 对齐（`ADR-0103`，WebGPU `wgsl-pbr.ts` 已实测 7 管线 0 错误）。
  - **`URE-0039` 收口（[ADR-0104](../adr/0104-compute-particles-and-instanced-emissive.md)，`review`）**：双端 `InstancedMeshBatch.emissiveData`（loc 13）+ WebGPU Compute `24,576`（桌面）/ `20,480`（移动）粒子四体引力与 Curl-Noise 星尘场（MRT-safe `fs_particle_mrt`，`writeMask: 0`，零逐粒子 CPU 拷贝，含设备丢失/恢复；WebGL2 明确返回 `false` 降级）已接入 `apps/examples/three-body`；桌面无头 Chrome 双端实测均 **`160 FPS`、`0` 错误**（WebGPU `debrisCount=28`、`computeParticles=24576`；WebGL2 `debrisCount=30`、`computeParticles=0`）。
  - **Intel NUC 13 Extreme 机箱拆解展品（`@ure/example-nuc13-explorer`，`pnpm demo:nuc13`）**：双端 335 网格、158 鳍片、7 转子同步、科技半透玻璃 HUD、气流流线与 4× MSAA / `alphaToCoverage` 实测双端 `0` 错误；界面保留「模型设计来源于 minimax M4 模型实现」署名。
  - **三体地表大气修正（`ea1c499`）**：`surface-view.ts` 抬升白天/近掠线性 HDR 天空照度（新增 `scorch` 灼热项，白天星空完全隐去），大气穹顶下沿扩至 `minElev = -0.1` 并移除 `groundFeather` 消除地平线暗缝，`main.ts` 地表视角同步提高环境光并轻压 Bloom；「三颗飞星」长夜保持纯黑星空。双端真实 GPU 地表白天/长夜 4 组截图 `0` 错误。待办：白天明亮天空下左侧半透 HUD 文字对比度偏低，可按 `daylight` 自适应加深玻璃底色。
  - **发布状态**：`https://ure-three-body.pages.dev`（含 `URE-0039` 与大气修正）、`https://ure-nuc13-explorer.pages.dev`（新建 Pages 项目）均 `HTTP 200`；官网 `site/` 与 `tools/deploy-cloudflare.mjs` 尚未收录 NUC 13 展品。新 Pages 项目需 `wrangler pages project create <name> --force` 绕过 Workers 委托（仅首次）。**分支 `codex/webgpu-iteration` 已同步推送至 `origin`（含 `ab86089`..`ea1c499` 与交接提交）。**
  - 当前全仓门禁：`pnpm check:plan`（39 项，`Eligible 0`，5/5 测试）、`pnpm check:arch`（0 错误）、`pnpm check:graphics`（59/59）、`pnpm typecheck`、`pnpm test`（**151 files / 441 tests**）全部通过。
- 不用显示通道差替代物理参考。整数哈希要求逐位一致，连续计算按误差预算验收。全图任一 RGB 通道差超过 10/255 的像素占比上限为 0.5%。不得用自动回退模拟双端成功。

## 接手复验

建议 Node 24、pnpm 10，使用 LF 换行。Windows PowerShell 若无法使用 pnpm.ps1，请使用 pnpm.cmd。仓库根目录依次运行：

```sh
git status -sb
git log -1 --oneline
pnpm install --frozen-lockfile
pnpm check:plan
pnpm verify
pnpm test:ggx --replay docs/graphics/evidence/G001-intel.json.gz
pnpm test:ggx --replay docs/graphics/evidence/G001-standard-intel.json.gz
pnpm test:fresnel --replay docs/graphics/evidence/G002-intel.json.gz
pnpm test:smith --replay docs/graphics/evidence/G003-legacy-intel.json.gz --legacy
pnpm test:smith --replay docs/graphics/evidence/G003-standard-intel.json.gz
pnpm test:brdf --replay docs/graphics/evidence/G004-legacy-intel.json.gz --legacy
pnpm test:brdf --replay docs/graphics/evidence/G004-standard-intel.json.gz
pnpm test:srgb --replay docs/graphics/evidence/G006-legacy-nvidia.json.gz --legacy
pnpm test:srgb --replay docs/graphics/evidence/G006-standard-nvidia.json.gz
pnpm test:normal-matrix --replay docs/graphics/evidence/G007-legacy-nvidia.json.gz --legacy
pnpm test:normal-matrix --replay docs/graphics/evidence/G007-standard-nvidia.json.gz
pnpm test:projection --replay docs/graphics/evidence/G008-legacy-nvidia.json.gz --legacy
pnpm test:projection --replay docs/graphics/evidence/G008-standard-nvidia.json.gz
pnpm test:tonemap --replay docs/graphics/evidence/G009-nvidia.json.gz
pnpm test:furnace --replay docs/graphics/evidence/G010-nvidia.json.gz
pnpm test:specular-hdr --replay docs/graphics/evidence/G001-hdr-intel.json
pnpm test:graphics-lab --replay docs/graphics/evidence/P2-lab-intel.json
pnpm test:p4-compilers --replay docs/graphics/evidence/P4-compilers-nvidia.json
pnpm test:p5-standalone --replay docs/graphics/evidence/P5-standalone-intel.json
pnpm test:p5-standalone --replay docs/graphics/evidence/P5-standalone-nvidia.json
pnpm test:p6-lightweight --replay docs/graphics/evidence/P6-lightweight-intel.json
pnpm test:p7-hdr-ibl --replay docs/graphics/evidence/P7-hdr-ibl-intel.json
pnpm test:p7-hdr-ibl --replay docs/graphics/evidence/P7-hdr-ibl-nvidia.json
pnpm test:p8-capability --replay docs/graphics/evidence/P8-capability-selection-nvidia.json
pnpm test:p10-compressed --replay docs/graphics/evidence/P10-compressed-textures-nvidia.json
pnpm test:p11-graphics-sdk --replay docs/graphics/evidence/P11-graphics-sdk-nvidia.json
```

真实硬件上依次执行 `pnpm test:lattice`、`pnpm test:ggx`、`pnpm test:fresnel`、`pnpm test:smith`、`pnpm test:brdf`、`pnpm test:specular-aa`、`pnpm test:specular-hdr`、`pnpm test:graphics-lab`、`pnpm test:parity` 和 `pnpm test:ride`。实测产物在 dist/graphics，长期证据在 docs/graphics/evidence。运行 `pnpm demo:lab` 可看四路 Graphics Lab。

## 给下一位 AI 的起始任务

先读 AGENTS.md、本文和 [P11-standalone-graphics-sdk.md](P11-standalone-graphics-sdk.md)，核对已存证据。**Seven Graphics P0–P11 已全部闭环**，后续持续推进方向：

1. **独立图形库文档与纯前端 Playground**：完善 `@ure/graphics` 结构化 API 参考与零后端在线 Playground（`srcdoc` iframe 沙盒 + URL Hash 分享 + 预设切换），并按需将主力精制版鹈鹕演示 [pelican-ride](../../apps/examples/pelican-ride/package.json)（`pnpm demo:ride`）独立发布接入官网。
2. **独立包发布与生态**：评审 `@ure/graphics` 发布流水线（npm / CDN 单文件产物）、示例模板与跨厂商真机矩阵（移动端 `URE-0009`）。
3. 基于 P8 `SelectionLedger` 持续引入新候选实现（如 GPU 粒子、Compute GTAO、Naga AOT 模块级灰度）。
4. **蜂鸟示例与渲染缺口收尾**：ADR-0110..0125 已落地（见顶部 12-23 交接与 [feather-bird-port-gaps.md](feather-bird-port-gaps.md) §10）。下一步把已就绪的引擎 API 接入示例（AgX/Neutral/物理 DOF、`alphaMap`/顶点 alpha 的 `wingBlur`、`captureFrame` 回退、`AsyncAssetParser`、`@ure/graphics/advanced`），可选迁移 `fuzzShells` 14 层壳；再推进跨后端自动截图 diff（GAP-Q01）、`MeshSurfaceSampler`、移动端手势/gyro 与图标轮盘；同时保持 `apps/examples/feather-bird` 双后端通过。

不要改写原始归档或放宽阈值。移动端 URE-0009 仍需真机。按用户最新指示接续。
