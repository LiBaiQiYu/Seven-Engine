# Seven Engine · AI 开发交接

2026-12-19，分支 `codex/webgpu-iteration`，前基线 `2d5651d`。已完成 URE-0038（**P0–P11 全阶段闭环**）、[ADR-0097](../adr/0097-particle-shader-specialization-and-half-res-particles.md)、**[ADR-0098](../adr/0098-anisotropy-polygon-offset-and-geometry-ops.md)–[ADR-0105](../adr/0105-solid-csg-boolean-operations.md) 全套几何/材质/MSAA/glTF/WebGPU 顶点属性/CSG 与 `URE-0039` 收口**、独立机箱拆解展品 **`@ure/example-nuc13-explorer`**（`pnpm demo:nuc13`，模型设计来源于 minimax M4 模型实现）以及 **TRISOLARIS · 三体三星观测台**（`@ure/example-three-body`，`https://ure-three-body.pages.dev`）升级接入 24,576 Compute 粒子星尘与 3D 棱面熔岩碎块。任务队列共 **39 项，`Eligible 0`**（`URE-0009` `blocked`，`URE-0015`/`URE-0017`–`URE-0039` `review`）。首先核对 Git 状态及 [任务队列](../development/engine-tasks.json)。最新代码以当前分支和本次交接为准。

## 已交付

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
  - **发布状态**：`https://ure-three-body.pages.dev`（含 `URE-0039` 与大气修正）、`https://ure-nuc13-explorer.pages.dev`（新建 Pages 项目）均 `HTTP 200`；官网 `site/` 与 `tools/deploy-cloudflare.mjs` 尚未收录 NUC 13 展品。新 Pages 项目需 `wrangler pages project create <name> --force` 绕过 Workers 委托（仅首次）。**本地 `codex/webgpu-iteration` 领先远端 6 个提交（`ab86089`..`ea1c499` 及本次交接提交），因 `github.com:443` 连接被重置/超时尚未推送，接手请先 `git push origin codex/webgpu-iteration`。**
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

不要改写原始归档或放宽阈值。移动端 URE-0009 仍需真机。按用户最新指示接续。
