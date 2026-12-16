<div align="center">

<img src="./docs/assets/branding/seven-engine-logo.jpg" width="136" alt="Seven-Engine Logo" />

# Seven-Engine (URE)

**Universal Realtime Engine — 面向未来 AI 与自动化编程的 AI Ready 零运行时依赖通用实时 3D / 2.5D / 2D 游戏引擎**

基于 TypeScript Strict Mode 与双图形后端架构（默认采用 **WebGL2** 生产后端，同步提供可选 **WebGPU** 后端，支持启动失败回退、运行期设备丢失恢复与可选硬件通道计时），Seven-Engine 以 **AI Ready** 为核心工程设计理念，将**模块化、面向数据、极低耦合、后端无关**的分层架构与机读规范、自动化门禁相结合，面向桌面与移动端浏览器提供人类工程师与 AI Agent 均可高效协作的实时渲染与模拟基础设施。

[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=flat-square)](./LICENSE)
[![AI Ready](https://img.shields.io/badge/Architecture-AI%20Ready-06B6D4?style=flat-square)](#ai-ready-架构理念)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.base.json)
[![Graphics](https://img.shields.io/badge/Graphics-WebGL2%20%7C%20WebGPU-0EA5E9?style=flat-square&logo=webgl&logoColor=white)](./packages/renderer-webgl2)
[![Packages](https://img.shields.io/badge/Monorepo-21%20%40ure%2F*%20Packages-6366F1?style=flat-square)](./packages)
[![Runtime Deps](https://img.shields.io/badge/Runtime%20Deps-Zero%20External-10B981?style=flat-square)](./package.json)
[![Tests](https://img.shields.io/badge/Vitest-94%20Suites%20%7C%20270%20Tests-22C55E?style=flat-square&logo=vitest&logoColor=white)](./vitest.config.ts)
[![ADRs](https://img.shields.io/badge/ADRs-74%20Records-8B5CF6?style=flat-square)](./docs/adr)
[![Architecture Gate](https://img.shields.io/badge/Arch%20Gate-0%20Errors-F59E0B?style=flat-square)](./tools/check-architecture.mjs)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.0.0-339933?style=flat-square&logo=node.js&logoColor=white)](./package.json)
[![pnpm](https://img.shields.io/badge/pnpm-%3E%3D10.0.0-F69220?style=flat-square&logo=pnpm&logoColor=white)](./pnpm-workspace.yaml)

<p>
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p>
  <a href="#ai-ready-架构理念">AI Ready</a> ·
  <a href="#实机效果展廊">实机效果展廊</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#系统架构与依赖拓扑">系统架构</a> ·
  <a href="#monorepo-包地图">包地图</a> ·
  <a href="#文档与-adr-索引">文档索引</a> ·
  <a href="#开发规范与贡献指南">贡献指南</a> ·
  <a href="#开源协议">开源协议</a>
</p>

<br />

<img src="./docs/assets/branding/seven-engine-ai-ready-poster.jpg" width="100%" alt="Seven-Engine (URE) — AI Ready 模块化确定性双后端实时引擎海报" />

</div>

---

## AI Ready 架构理念

Seven-Engine 将 **AI Ready** 确立为面向未来 AI 与自动化编程的顶层工程设计原则，使代码库在结构可读性、契约稳定性、自动化验证与无上下文交接四个维度均具备机器可验证的确定性：

| 核心支柱                   | 工程规范与设计原则                                                                                                                                                                               | 自动化门禁与实测证据                                                                             |
| :------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| **有界上下文与高可读结构** | 一文件一职责（建议 `<= 350` 行）、扁平包目录、强类型 `ModuleToken<T>` 服务注入，以及覆盖 21 个 `@ure/*` 包的严格单向依赖 DAG，确保人类与 AI Agent 均可在有限上下文窗口内精准定位并修改目标模块。 | `tools/check-architecture.mjs`（0 错误，阻断循环依赖与跨包深路径导入）                           |
| **契约先行与组件可替换**   | 物理、渲染后端、音频、地形、动画等核心子系统仅通过包根稳定契约与黑盒 `*.contract.test.ts` 交互，内部算法或后端替换不破坏上层调用方。                                                             | 94 个 Vitest 套件 / 270 条用例 · `tools/compatibility.test.mjs`                                  |
| **无头确定性与多实例隔离** | 零全局可变单例；通过可注入 `Clock`、`SeededRandom` 与 `ManualFrameDriver`，全部非 GPU 核心逻辑可在 Node/Vitest 下 100% 确定性重放与并发隔离测试。                                                | `tests/integration/engine-isolation.test.ts` · `tests/integration/physics-120-workload.test.ts`  |
| **机读任务队列与长期记忆** | 通过结构化任务清单（`engine-tasks.json`）、长期能力记忆（`URE-MEMO-001`）、长期演进计划（`URE-PLAN-001`）与 74 篇 ADR（`ADR-0001`–`ADR-0074`）固化所有架构决策、验收命令与回退方案。             | `pnpm check:plan` · `tools/engine-plan.mjs --next`                                               |
| **无对话交接可复验**       | 独立新会话或外部开发者仅依赖仓库内文档与脚本，即可在隔离副本中完整重放已知故障、验证正确修复、拦截错误修复、执行回退与还原。                                                                     | `pnpm check:clean` · [URE-0014 独立交接重放记录](./docs/development/ure-0014-handover-replay.md) |

---

## 实机效果展廊

> 以下所有截图均为 Seven-Engine 在 Chromium WebGL2 环境下实时渲染的未修饰原生画面。

### 动态光影、全局光照、TAA 抗锯齿、特效工坊与布料草地生态（Phase 2–6）

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/atmosphere-sanctuary.png" alt="Sunlit Sanctuary：三级级联阴影 CSM、体积光柱、接触阴影与深度投影贴花" width="100%" />
      <br />
      <strong>三级级联阴影 CSM × 体积光柱 God Rays × 接触阴影 × 深度投影贴花</strong><br />
      <sub>2×2 图集 CSM 软阴影 · 阴影耦合体积散射光束 · 局部雾体 · 符文/焦痕/裂纹/积水实时投射贴花 · 积水 SSR</sub><br />
      <code>pnpm demo:atmosphere</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/gi-taa-gallery.png" alt="Cornell GI & TAA Gallery：108 探针 L2 球谐全局光照与 16× Halton TAA 时域抗锯齿" width="100%" />
      <br />
      <strong>108 探针 L2 球谐全局光照 GI × 16× Halton TAA + CAS 抗锯齿 × 散景景深</strong><br />
      <sub>康奈尔画廊红绿间接溢色（支持实时重烘）· 运动向量与历史帧钳制 · 细金属栅格零闪烁抗锯齿 · Vogel 光学景深</sub><br />
      <code>pnpm demo:gi</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/vfx-foundry.png" alt="VFX Foundry：奥术传送门、SSS 次表面散射、3D 溶解、全息投影、体积云与冰火雷元素特效" width="100%" />
      <br />
      <strong>可组合 <code>@ure/vfx</code> × SSS 玉石/琥珀 × 3D 溶解 × 全息投影 × 体积云</strong><br />
      <sub>奥术旋涡传送门 · 21Hz 分形 HDR 电弧条带 · Curl-Noise 烈焰与极寒冰锥 · 次表面散射 · 射线步进程序化天空云层</sub><br />
      <code>pnpm demo:vfx</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/nature-wind-meadow.png" alt="Wind & Meadow Sanctuary：2 万株 GPU 实例化交互草地、PBD 物理布料与三层级风动树木" width="100%" />
      <br />
      <strong>2 万株 GPU 实例化草地（1 DC）× PBD 物理布料模拟 × 三层级风动树木</strong><br />
      <sub><code>@ure/dynamics</code> 统一风场 · 零 GC PBD 物理旗帜/帐篷布料碰撞 · 角色踏草交互弯曲 · 树干/枝干/树叶三层级风动</sub><br />
      <code>pnpm demo:nature</code>
    </td>
  </tr>
</table>

### 风格化 MOBA 战局、程序化 PBR 纹理、动态夜景与世界空间 HUD（Phase 7–9）

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-combat-hud.png" alt="Phase 9 战斗 HUD、树林极坐标视野与元素火焰特效" width="100%" />
      <br />
      <strong>世界空间战斗 HUD × 极坐标树林视野 × 元素火焰特效</strong><br />
      <sub>分段血蓝条 · 浮动伤害飘字 · 侦查守卫计时条 · 84 棵树林 2.5D 极坐标视野遮挡 · 零 GC <code>@ure/nav</code> A* + RVO · WebAudio 空间音效</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-moba-tactical.png" alt="Dota 2 / LoL 战术鼠键交互与抗锯齿 SDF 地面指示贴花" width="100%" />
      <br />
      <strong>MOBA 战术操作 × 解析 <code>fwidth</code> SDF 指示贴花 × 有机迷雾边缘</strong><br />
      <sub>右键移动四向聚拢箭头 · 左键技能方向指示与细线施法圈（严格裁切于树冠下方）· C2 五次平滑柔和迷雾边界</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-night-lights.png" alt="Phase 8 昼夜双 3D LUT 夜景与 32 光源 UBO" width="100%" />
      <br />
      <strong>双 3D LUT 夜景调色 × 32 光源 UBO × 二分细化视差石砖</strong><br />
      <sub>白天/黄昏/月夜 256×16 3D LUT 平滑过渡 · 17 盏暖色灯笼点/聚光灯 · 尺度不变切线帧 POM 石砖 · 能量护盾折射</sub><br />
      <code>pnpm demo:arena</code>（快捷键 <kbd>N</kbd>）
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-day-plaza.png" alt="Phase 7–8 四层高度混合地形、三平面悬崖与半分辨率 GTAO" width="100%" />
      <br />
      <strong>四层高度混合地形 × 三平面悬崖投影 × 双边滤波 GTAO</strong><br />
      <sub>程序化 PBR 材质集 · 半分辨率地平线环境光遮蔽 · 2×2 图集三级级联阴影 CSM · GPU 实例化树林与奥术传送门</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
</table>

### 光学渲染、广义相对论黑洞与 Hi-Z 时域屏幕空间反射

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-blackhole.png" alt="Gargantua Relativistic Black Hole & Elevation Arena" width="100%" />
      <br />
      <strong>广义相对论黑洞引力透镜 × MOBA 高地战局</strong><br />
      <sub>史瓦西测地线光线弯曲 · 黑洞阴影 · 光子环 · 相对论多普勒吸积盘 · 真实物理引力牵引与束缚</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-river.png" alt="Dota 2 Inspired River Preset & High-Ground Fog of War" width="100%" />
      <br />
      <strong>Dota 2 河道预设 × 高地视野迷雾 × 柔焦水面倒影</strong><br />
      <sub>高地视线遮蔽（Viewshed）· 5 档物理涉水尾迹 · 河岸湿润融合 · 像素骨骼动画状态机</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-showcase.png" alt="Hi-Z Temporal Screen-Space Reflections Courtyard" width="100%" />
      <br />
      <strong>Hi-Z 时域屏幕空间反射（SSR）四大展区</strong><br />
      <sub>黑曜石镜面 · 粗糙度梯度金属条 · Gerstner 倒影池 · 雨后湿石砖积水 · 历史帧 AABB 稳态</sub><br />
      <code>pnpm demo:ssr</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-hiz-pyramid.png" alt="Hi-Z Conservative Min-Depth Pyramid 4-Mip Diagnostic" width="100%" />
      <br />
      <strong>Hi-Z 保守最小深度金字塔实时诊断视图</strong><br />
      <sub>全分辨率 4-Mip 深度金字塔加速步进 · 支持最终合成 / 仅 SSR / Hi-Z / 法线粗糙度一键切换</sub><br />
      <code>pnpm demo:ssr</code>（快捷键 <kbd>3</kbd>）
    </td>
  </tr>
</table>

### 流体水体、水下光学与全系统 Playground

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-coastal.png" alt="Fluid Ocean Coastal Gerstner Waves and Caustics" width="100%" />
      <br />
      <strong>Gerstner 海洋波浪与浅滩焦散</strong><br />
      <sub>4 波叠加 · Beer-Lambert 深度吸收 · 拍岸浪花</sub><br />
      <code>pnpm demo:fluid</code>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-underwater.png" alt="Underwater Snell Window and Volumetric Caustics" width="100%" />
      <br />
      <strong>水下视角与 Snell 光学窗口</strong><br />
      <sub>全内反射 · 3D 深度重建海底焦散 · 水下光束</sub><br />
      <code>pnpm demo:fluid</code>（快捷键 <kbd>U</kbd>）
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/playground-overview.png" alt="URE Full-System Responsive WebGL2 Playground" width="100%" />
      <br />
      <strong>全功能响应式 WebGL2 Playground</strong><br />
      <sub>PBR · 骨骼蒙皮混合 · 物理刚体 · 地形 · GPU 粒子</sub><br />
      <code>pnpm playground</code>
    </td>
  </tr>
</table>

---

## 核心特性

### 1. 现代实时渲染、风格化 PBR 与动态大气（`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`）

- **后端无关 RenderGraph 与双图形后端对等**：统一 `IRenderBackend` 抽象隔离默认 WebGL2 后端（`@ure/renderer-webgl2`）与可选 WebGPU 后端（`@ure/renderer-webgpu`）；全部 10 个应用入口支持启动失败回退、运行期设备丢失恢复、动态网格顶点状态恢复与可选 GPU 硬件通道计时（[ADR-0019](./docs/adr/0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md)、[ADR-0029](./docs/adr/0029-webgpu-parity-lab.md)–[ADR-0069](./docs/adr/0069-mesh-recovery.md)）。
- **四层风格化地形混合、二分细化 POM 与半分辨率 GTAO**：四层高度权重融合地形着色器与无缝三平面悬崖投影、L∞ 尺度不变切线帧视差遮蔽映射（POM）、8 套程序化 PBR 材质集、俯视角风格化单位渐变/轮廓缘光，以及半分辨率双边滤波 GTAO 环境光遮蔽（[ADR-0025](./docs/adr/0025-dota2-terrain-splat-stylized-materials-and-gtao.md)）。
- **32 光源 UBO、双 3D LUT 昼夜调色与通用 GPU 网格实例化**：单次绘制 `std140` `LightsBlock` UBO 支持最多 32 盏动态点/聚光灯，256×16 双 3D LUT 实现白天/黄昏/黑夜平滑调色，通用 `InstancedMeshBatch` 批处理同步支持实例化 CSM 阴影投射（[ADR-0026](./docs/adr/0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)）。
- **级联阴影 CSM、体积光雾、球谐 GI、TAA 与战术贴花**：2×2 图集三级 CSM + 屏幕空间接触阴影、阴影耦合体积光束（God Rays）、局部雾体、3D L2 球谐光照探针 GI、16× Halton TAA + Motion Vectors + CAS 锐化 + 景深散景，以及深度投影盒贴花与 `fwidth` 抗锯齿 MOBA 地面指示器（[ADR-0020](./docs/adr/0020-csm-contact-shadows-volumetric-fog-and-decals.md) / [ADR-0021](./docs/adr/0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)）。
- **Hi-Z 时域 SSR、相对论黑洞与可组合元素 VFX**：保守最小深度金字塔 SSR 与 3×3 AABB 历史帧稳定、透镜/隐身光学折射、护盾气泡、热浪双 MRT 扰动、56 步史瓦西黑洞引力透镜、可组合多轨 `@ure/vfx`（传送门、电弧、SSS 次表面散射、3D 溶解、全息、体积云），以及双混合侵蚀 / Curl-Noise 冰火雷粒子与 HDR 拖尾条带（[ADR-0014](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md)–[ADR-0018](./docs/adr/0018-hiz-temporal-screen-space-reflections.md)、[ADR-0022](./docs/adr/0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md)、[ADR-0024](./docs/adr/0024-nextgen-particles-ribbons-and-elemental-vfx.md)）。

### 2. 通用流体水体与自然生态动力学（`@ure/water` / `@ure/dynamics`）

- **CPU/GPU 一致性 4 波 Gerstner 海浪与 5 档涉水涟漪**：同一波谱方程驱动 GPU 顶点位移、解析法线与零 GC 阿基米德浮力采样；`WaterRippleField` 实时模拟 2D 浅水波方程并按浸没体积×动能自动分级，搭配 3D 水底焦散、Beer-Lambert 深度吸收、岸线泡沫与水下 Snell 光学窗口（[ADR-0017](./docs/adr/0017-fluid-and-water-rendering-system.md)）。
- **统一风场、PBD 布料、GPU 交互草地与三层级风动树木**：`@ure/dynamics` 统一驱动 2 万株 GPU 实例化交互草地、零 GC PBD 布料战旗/披风与三层级骨骼级风动树木阴影（[ADR-0023](./docs/adr/0023-natural-world-dynamics-grass-cloth-and-wind-trees.md)）。

### 3. 自研物理、零 GC 寻路、极坐标树林视野、骨骼动画与空间音频

- **零 GC 寻路与群体避障（`@ure/nav`）**：二叉堆 `A*`（八方向防切角 + Bresenham 视线拉直平滑）、多单位阵型 BFS/Dijkstra 流场 `FlowField` 与局部互惠速度障碍 `RVO` 避障分离（[ADR-0027](./docs/adr/0027-navigation-world-hud-and-web-audio-backend.md)）。
- **2.5D 极坐标树林通视场（`@ure/terrain`）**：Heightmap 精确高度/法线/射线检测、分块 LOD 滞后切换、`O(rays × R)` 极坐标地平线阴影投射（同时处理地形高差与树林障碍物遮挡，较逐格光线步进提速 4.7 倍，`128×128` 实测 `< 1ms`），以及 C2 五次平滑的柔和迷雾边缘（`WorldOverlay`）。
- **可插拔自研物理（`@ure/physics`）与骨骼动画（`@ure/animation`）**：固定步长刚体模拟、零稳态分配 Spatial Hash / SAP 宽相、可选高速球体-静态盒体连续扫掠、`HeightfieldCollider` 高度场碰撞、触发器事件与 `SingularityField` 引力牵引场；glTF 2.0 CPU/GPU 双路蒙皮、CrossFade 混合与声明式动画状态机 FSM（[ADR-0005](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)、[ADR-0007](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md)、[ADR-0012](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)、[ADR-0013](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md)、[ADR-0072](./docs/adr/0072-sphere-box-sweep.md)、[ADR-0073](./docs/adr/0073-spatial-hash-storage.md)）。
- **稀疏集 ECS、资产管线、真实空间音频与世界 HUD**：`@ure/ecs` 连续内存稀疏集、`@ure/assets` 引用计数缓存（glTF/KTX2）、基于浏览器 `AudioContext` + `PannerNode` HRTF + 零资产程序化合成器的 `WebAudioBackend`（与无头 Mock 后端同契约）、受战争迷雾剔除的高清世界空间血条/飘字 HUD，以及 `@ure/debug` 剖析工具。

### 4. Mobile-First 与 AI Ready 工程底座

- **全尺寸设备自适应**：全管线基于 `ViewportMetrics`（逻辑尺寸、受控 DPR、安全区、横竖屏）与 4 档 `QualityProfile` + 动态分辨率策略，严禁假设固定分辨率或直接耦合 `window`。
- **零全局可变单例 & 无头确定性**：支持同进程多隔离 `Engine` 实例；通过可注入 `Clock`、`SeededRandom`、`ManualFrameDriver`，全部非 GPU 核心逻辑可在 Node/Vitest 下 100% 确定性验证。
- **自动化工程门禁、兼容与可复现性能基线**：`tools/check-architecture.mjs` 强制校验单向依赖 DAG 与包根导出边界；`pnpm check:clean` 在隔离临时副本中验证冻结锁文件安装、旧消费者兼容（`tools/compatibility.test.mjs`）、计划完整性（`pnpm check:plan`）与全应用构建；`tools/compare-cpu.mjs` 与 `tools/test-first-frame.mjs` 提供可重放的 CPU 交错采样与首帧分段耗时分析。

---

## 快速上手

### 环境要求

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0`
- 支持 **WebGL2** 的现代桌面或移动浏览器（Chrome / Edge / Safari / Firefox）

### 安装与一键门禁验证

```bash
# 1. 克隆仓库
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine

# 2. 安装依赖
pnpm install

# 3. 运行全量工程门禁（架构边界 + TS Strict + ESLint + Prettier + 94 套测试）
pnpm verify

# 4. 在隔离临时目录运行干净环境安装、兼容检查与全应用构建
pnpm check:clean
```

### 启动交互式场景演示

| 命令                    | 场景名称                                   | 核心展示内容                                                                                         |
| :---------------------- | :----------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| `pnpm game:seven-world` | **The Seven World**（《第七世界》MOBA）    | 完整 MOBA 原型：GLB 英雄/兵线/建筑、瀑布与河道、MOBA 语义输入（`@ure/input`）、安全区同步与双端恢复  |
| `pnpm demo:arena`       | **Elevation Arena**（高地竞技场示例）      | 四层地形混合、POM 石砖、GTAO、32 光源夜景 LUT、`@ure/nav` A*/RVO、树林极坐标视野、战斗 HUD、WebAudio |
| `pnpm demo:nature`      | **Wind & Meadow Sanctuary**（自然生态展）  | `@ure/dynamics` 2 万株 GPU 交互草地、PBD 布料旗帜、三层级风动树木与阴影                              |
| `pnpm demo:vfx`         | **VFX Foundry**（特效工坊）                | `@ure/vfx` 奥术传送门、电弧光束、冲击波、SSS 玉石/琥珀、3D 溶解、全息投影、体积云                    |
| `pnpm demo:gi`          | **Cornell GI & TAA Gallery**（GI/TAA 展）  | 108 探针 L2 球谐漫反射溢色 GI、16× Halton TAA + 运动向量 + CAS 锐化、景深散景                        |
| `pnpm demo:atmosphere`  | **Sunlit Sanctuary**（大气与阴影展）       | 2×2 图集三级 CSM、接触阴影、体积光束 God Rays、局部雾体、深度投影贴花                                |
| `pnpm demo:ssr`         | **SSR Showcase**（Hi-Z 反射展厅）          | 黑曜石镜面、粗糙度金属梯度、Gerstner 倒影池、雨后湿石砖、4-Mip Hi-Z 诊断视图                         |
| `pnpm demo:fluid`       | **Fluid Ocean**（流体海洋海湾）            | 4 波 Gerstner 海浪、礁石焦散、拍岸浪花、点击涟漪交互、水下 Snell 窗口                                |
| `pnpm demo:ibl`         | **IBL Probe**（解析 IBL 诊断探针）         | 解析 IBL 对照展台与引擎能力缺口状态面板                                                              |
| `pnpm playground`       | **URE Playground**（全功能沙盒与维度实验） | PBR 材质、骨骼动画混合、刚体物理、山地地形、GPU 粒子、空间音频、2D/2.5D/3D 维度实验室与设备恢复      |
| `pnpm demo:m0`          | **M0 Headless Demo**（无头引擎）           | Node 环境下无 GPU 初始化、固定步长运行与释放最小闭环                                                 |
| `pnpm bench`            | **Performance Benchmarks**（性能基准套件） | `@ure/math`、ECS、物理（含 120 刚体活动/休眠分组）、地形、极坐标通视场、粒子与 M7 压力微基准         |

运行 `pnpm playground` 后打开[维度实验室](http://127.0.0.1:5173/dimensions.html)。点击精灵和立方体、交换重叠图层，切换画质和后端。用 `pnpm test:dimensions` 核对画面与拾取。

运行 `pnpm game:seven-world` 后打开[第七世界 WebGPU 入口](http://127.0.0.1:5182/?backend=webgpu)。Playground、八个示例和第七世界都默认使用 WebGL2，添加 `?backend=webgpu` 可请求 WebGPU，追加 `&gpuTiming=1` 可启用硬件计时。初始化失败时回退 WebGL2，运行中设备丢失时尝试恢复。运行 `pnpm test:world` 验证游戏交互，`pnpm test:app-parity` 比较实际画面，`pnpm test:gpu-timing` 需要支持时间戳的设备。

### 最小引擎启动示例

```ts
import { Engine, LogLevel, ScheduledFrameDriver } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { NAV_TOKEN, NavModule } from '@ure/nav';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import { RENDERER_TOKEN, RendererModule } from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';

const engine = new Engine({
  config: {
    logLevel: LogLevel.Info,
    qualityTier: 'quality',
    initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
  },
  frameDriver: new ScheduledFrameDriver(
    (cb) => requestAnimationFrame(cb),
    (id) => cancelAnimationFrame(id),
  ),
});

engine
  .registerModule(new SceneModule('MainScene'))
  .registerModule(new PhysicsModule({ gravity: { x: 0, y: -9.81, z: 0 } }))
  .registerModule(new NavModule({ cols: 64, rows: 64, cellSize: 1.0 }))
  .registerModule(new WebGL2BackendModule({ canvas }))
  .registerModule(new RendererModule())
  .registerModule({
    name: 'game-loop',
    requires: [SCENE_TOKEN, PHYSICS_TOKEN, NAV_TOKEN, RENDERER_TOKEN],
    initialize: async (ctx) => {
      const scene = ctx.resolve(SCENE_TOKEN);
      const physics = ctx.resolve(PHYSICS_TOKEN);
      const nav = ctx.resolve(NAV_TOKEN);
      const renderer = ctx.resolve(RENDERER_TOKEN);
      // 组装场景节点、刚体、寻路与渲染提交，模块间全程通过强类型 ModuleToken 解耦
      void [scene, physics, nav, renderer, new PerspectiveCamera()];
    },
    dispose: () => {},
  });

await engine.start();
```

---

## 系统架构与依赖拓扑

Seven-Engine 严格遵守**分层单向依赖 DAG**（禁止循环依赖与跨包深路径导入），由 [tools/check-architecture.mjs](./tools/check-architecture.mjs) 自动守卫：

```mermaid
flowchart TB
  subgraph L5["Layer 5 · Application & Visual Demos"]
    APPS["apps/the-seven-world · playground · elevation-arena · ssr-showcase · fluid-ocean · atmosphere-showcase · gi-taa-showcase · vfx-showcase · nature-showcase · ibl-probe"]
  end

  subgraph L4["Layer 4 · Engine Systems (Zero Cross-System Coupling)"]
    direction LR
    SIM["@ure/ecs · @ure/scene · @ure/camera · @ure/input"]
    PHYS["@ure/physics · @ure/nav · @ure/animation · @ure/particles"]
    WORLD["@ure/terrain · @ure/water · @ure/dynamics · @ure/assets · @ure/audio · @ure/debug"]
    RCORE["@ure/renderer-core"]
    VFX["@ure/vfx"]
  end

  subgraph L2["Layer 2 · Pluggable Graphics Backends"]
    direction LR
    GL2["@ure/renderer-webgl2 (WebGL2 Default Backend)"]
    WGPU["@ure/renderer-webgpu (WebGPU Opt-In Backend)"]
  end

  subgraph L3["Layer 3 · Core Foundation (Zero External Runtime Deps)"]
    direction LR
    CORE["@ure/core (Lifecycle · ModuleToken · Time · EventBus · Worker)"]
    GEO["@ure/geometry (Procedural & Mesh Data)"]
    MATH["@ure/math (RHS Y-Up · Column-Major Float32Array)"]
  end

  APPS --> SIM & PHYS & WORLD & RCORE & VFX & GL2
  SIM & PHYS --> CORE & MATH
  WORLD --> CORE & MATH & GEO
  RCORE --> CORE & MATH & GEO
  VFX --> CORE & MATH & GEO & RCORE
  GL2 & WGPU --> CORE & RCORE
  GEO --> MATH
```

---

## Monorepo 包地图

所有 21 个内部包均仅通过包根 `@ure/*` 导出公共契约，禁止跨包深路径访问：

| Package                | 路径                                                     | 允许依赖的内部包                                                | 核心职责                                                                              |
| :--------------------- | :------------------------------------------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| `@ure/math`            | [`packages/math`](./packages/math)                       | `[]`                                                            | 零依赖数学底座（右手 Y-Up、列主序矩阵、四元数、射线、视锥体、颜色）                   |
| `@ure/core`            | [`packages/core`](./packages/core)                       | `[]`                                                            | Engine 生命周期、强类型 `ModuleToken`、时间系统、EventBus、对象池、Worker 池          |
| `@ure/geometry`        | [`packages/geometry`](./packages/geometry)               | `@ure/math`                                                     | 后端无关网格/顶点属性/基础几何体与包围体生成                                          |
| `@ure/ecs`             | [`packages/ecs`](./packages/ecs)                         | `@ure/math`, `@ure/core`                                        | 轻量连续内存稀疏集 ECS（Entity / Component / Query / System）                         |
| `@ure/scene`           | [`packages/scene`](./packages/scene)                     | `@ure/math`, `@ure/core`                                        | 场景树、父子层级世界矩阵更新、可见性继承与局部包围体                                  |
| `@ure/camera`          | [`packages/camera`](./packages/camera)                   | `@ure/math`, `@ure/core`                                        | 透视/正交相机、视锥体提取、屏幕拾取射线与 Orbit / TopDown 控制器                      |
| `@ure/input`           | [`packages/input`](./packages/input)                     | `@ure/math`, `@ure/core`                                        | 键鼠/触控/指针统一抽象与帧级确定性输入快照                                            |
| `@ure/physics`         | [`packages/physics`](./packages/physics)                 | `@ure/math`, `@ure/core`                                        | 可插拔物理管线、刚体、高度场碰撞体、触发器事件与通用/奇点力场                         |
| `@ure/nav`             | [`packages/nav`](./packages/nav)                         | `@ure/math`, `@ure/core`                                        | 零 GC 导航网格、二叉堆 A* + 视线拉直平滑、BFS 流场 FlowField 与 RVO 局部人群避障      |
| `@ure/animation`       | [`packages/animation`](./packages/animation)             | `@ure/math`, `@ure/core`                                        | 骨骼、双路蒙皮、关键帧插值、CrossFade 混合与动画状态机（FSM）                         |
| `@ure/terrain`         | [`packages/terrain`](./packages/terrain)                 | `@ure/math`, `@ure/core`, `@ure/geometry`                       | Heightmap 精确高度/法线/射线查询、分块 LOD 地形与 2.5D 极坐标树林通视场（Viewshed）   |
| `@ure/water`           | [`packages/water`](./packages/water)                     | `@ure/math`, `@ure/core`, `@ure/geometry`                       | 4 波 Gerstner 波形、浮力采样、5 档体动交互涟漪场与岸线烘焙                            |
| `@ure/dynamics`        | [`packages/dynamics`](./packages/dynamics)               | `@ure/math`, `@ure/core`, `@ure/geometry`                       | 统一风场、零 GC PBD 布料求解、2 万株 GPU 交互草地撒播与三层级风动树木                 |
| `@ure/particles`       | [`packages/particles`](./packages/particles)             | `@ure/math`, `@ure/core`                                        | 零 GC SoA 粒子、Curl-Noise 湍流、双混合侵蚀、3D 速度拉伸与 HDR 拖尾条带               |
| `@ure/audio`           | [`packages/audio`](./packages/audio)                     | `@ure/math`, `@ure/core`                                        | 可插拔空间音频抽象（`WebAudioBackend` HRTF + 程序化合成器 / 无头 Mock 后端）          |
| `@ure/debug`           | [`packages/debug`](./packages/debug)                     | `@ure/math`, `@ure/core`                                        | 线框/包围盒/碰撞体/射线调试绘制与实时帧耗时剖析器                                     |
| `@ure/assets`          | [`packages/assets`](./packages/assets)                   | `@ure/math`, `@ure/core`, `@ure/geometry`                       | 异步资源加载、引用计数缓存、glTF 2.0 / GLB 与 KTX2 解析                               |
| `@ure/renderer-core`   | [`packages/renderer-core`](./packages/renderer-core)     | `@ure/math`, `@ure/core`, `@ure/geometry`                       | 后端无关渲染器、PBR/风格化材质、3D LUT、32 光源 UBO、通用实例化批次与 RenderGraph     |
| `@ure/vfx`             | [`packages/vfx`](./packages/vfx)                         | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/renderer-core` | 可组合多轨 VFX 子系统（传送门、电弧光束、冲击波与冰/火/雷元素特效配方）               |
| `@ure/renderer-webgl2` | [`packages/renderer-webgl2`](./packages/renderer-webgl2) | `@ure/core`, `@ure/renderer-core`                               | WebGL2 生产后端（四层地形混合、POM、GTAO、CSM、TAA、SSR、水体、双 LUT、Context 恢复） |
| `@ure/renderer-webgpu` | [`packages/renderer-webgpu`](./packages/renderer-webgpu) | `@ure/core`, `@ure/renderer-core`                               | 可选 WebGPU 渲染后端（双端特性对等管线、设备丢失恢复、可选 GPU 硬件计时与能力检测）   |

---

## 工程目录结构

```text
Seven-Engine/
├── apps/
│   ├── the-seven-world/            # 《第七世界》MOBA 应用 · GLB 英雄/兵线/建筑 · MOBA 语义输入 · 双端恢复
│   ├── playground/                 # 全系统响应式 Playground（WebGL2 / WebGPU）与 2D/2.5D/3D 维度实验室
│   └── examples/
│       ├── elevation-arena/        # 高地竞技场示例 · 四层地形 · POM · GTAO · 夜景 LUT · @ure/nav · HUD · 音效
│       ├── ssr-showcase/           # Hi-Z Temporal SSR 四大展区与实时诊断视图
│       ├── fluid-ocean/            # Gerstner 海洋 · 焦散 · 交互涟漪 · 水下 Snell 视角
│       ├── atmosphere-showcase/    # 三级 CSM · 接触阴影 · 体积光束 · 局部雾体 · 投影贴花
│       ├── gi-taa-showcase/        # 108 探针 L2 球谐 GI · 16× Halton TAA · 运动向量 · 景深散景
│       ├── vfx-showcase/           # @ure/vfx 特效工坊 · 传送门 · 电弧 · SSS · 溶解 · 全息 · 体积云
│       ├── nature-showcase/        # @ure/dynamics 自然生态 · 2 万株 GPU 草地 · PBD 布料 · 三层级风动树木
│       └── ibl-probe/              # 解析 IBL 诊断展台与能力缺口面板
├── packages/                       # 21 个严格单向依赖的 @ure/* 核心引擎包
├── docs/
│   ├── architecture/               # 总体架构（URE-TD-001）、长期计划（URE-PLAN-001）、能力记忆（URE-MEMO-001）与 WebGPU 进度
│   ├── adr/                        # 74 份架构决策记录（ADR-0001 ~ ADR-0074）
│   ├── api/                        # 模块公共 API 参考文档
│   ├── development/                # 迭代手册、任务队列（engine-tasks.json）及 URE-0001 ~ URE-0014 验收报告
│   ├── performance/                # 微基准基线、CPU 交错对比档案与首帧分段耗时数据集
│   └── assets/                     # 品牌 Logo、海报与实机验证截图
├── tests/
│   ├── integration/                # 跨系统端到端无头集成测试（94 个测试文件 / 270 条用例）
│   └── performance/                # Vitest Bench 性能回归基准套件（含 120 刚体活动/休眠分组）
├── tools/                          # 架构门禁、干净环境校验、CPU 重放、双端画面对照与首帧分段脚本
├── AGENTS.md                       # AI-Native 工程协作指南与架构不变量宪法
├── LICENSE                         # Apache License 2.0 开源协议
├── README.md                       # 默认英文说明文档
├── README.zh-CN.md                 # 简体中文说明文档
└── package.json                    # Monorepo 脚本与全量校验入口
```

---

## 里程碑与演进路线

| 阶段         | 里程碑 / 专项                      |   状态    | 核心交付                                                                                                                    |
| :----------- | :--------------------------------- | :-------: | :-------------------------------------------------------------------------------------------------------------------------- |
| **M0**       | Architecture Foundation            | ✅ 已完成 | Monorepo、TypeScript Strict、`@ure/math`、`@ure/core`、自动架构门禁                                                         |
| **M1**       | Rendering Foundation               | ✅ 已完成 | `@ure/renderer-core`、WebGL2 后端、Scene Graph、Camera、Input、Playground                                                   |
| **M2**       | Materials & Lighting               | ✅ 已完成 | Metallic-Roughness PBR、点光源、PCF 方向光软阴影、后处理管线                                                                |
| **M3**       | Terrain & Environment              | ✅ 已完成 | `@ure/terrain` 分块 LOD 地形、Heightmap 射线查询、程序化大气天空                                                            |
| **M4**       | Physics & Animation                | ✅ 已完成 | 自研 `@ure/physics` 刚体/力场、`@ure/animation` 骨骼蒙皮与混合                                                              |
| **M5**       | Particles & Advanced Rendering     | ✅ 已完成 | `@ure/particles`、Instanced 渲染、ACES 色调映射、HDR Bloom、FXAA                                                            |
| **M6**       | Asset Pipeline & Tooling           | ✅ 已完成 | `@ure/assets`（glTF/KTX2）、`@ure/debug` 调试剖析、`@ure/audio` 空间音频                                                    |
| **M7**       | Optimization & Backend Expansion   | ✅ 已完成 | WebGPU 后端原型、Worker 计算池、Context Lost 恢复、移动端自适应优化                                                         |
| **VFX-1**    | MOBA 地形视野与状态机              | ✅ 已完成 | `@ure/ecs`、地形高度场碰撞体、Viewshed 高地通视场、动画 FSM、世界投影遮罩                                                   |
| **VFX-2**    | 光学折射、黑洞扭曲与软粒子         | ✅ 已完成 | 场景抓帧/深度重建、光学隐身、史瓦西黑洞引力透镜、护盾气泡、热浪、软粒子                                                     |
| **VFX-3**    | 通用流体水体与 Hi-Z SSR            | ✅ 已完成 | `@ure/water`（Gerstner / 焦散 / 5 档涉水涟漪 / 水下视角）、Hi-Z 时域 SSR                                                    |
| **Phase 1**  | 渲染基础设施统一与 GPU 剖析        | ✅ 已完成 | `ScreenSpaceDataPipeline`、`SceneColorPyramid`、`RenderGraph`、瞬态目标池、Premultiplied 排序、4 档画质与异步 GPU Pass 剖析 |
| **Phase 2**  | 级联阴影 CSM、体积光雾与贴花       | ✅ 已完成 | 2×2 图集三级 CSM、屏幕空间接触阴影、阴影耦合体积光束、局部雾体、深度投影盒贴花                                              |
| **Phase 3**  | TAA、球谐光照探针 GI 与电影后处理  | ✅ 已完成 | 16× Halton TAA + 运动向量 + CAS 锐化、3D L2 球谐光照探针动态重烘 GI、Vogel 散景景深、色散后处理                             |
| **Phase 4**  | 可组合 `@ure/vfx`、表面特效与云层  | ✅ 已完成 | `@ure/vfx` 多轨编排子系统（传送门/电弧/冲击波）、SSS 次表面散射、3D 溶解、全息投影、程序化体积云                            |
| **Phase 5**  | 自然生态动力学（草地/布料/风树）   | ✅ 已完成 | `@ure/dynamics` 统一 `WindField`、零 GC PBD `ClothSimulator`、2 万株 GPU 交互草地、三层级风动树木与阴影                     |
| **Phase 6**  | 次世代元素粒子与 HDR 拖尾条带      | ✅ 已完成 | 双混合侵蚀着色器、3D 速度拉伸、Curl-Noise 湍流、相机朝向 HDR 条带、冰/火/雷元素特效                                         |
| **Phase 7**  | 四层地形混合、风格化材质与 GTAO    | ✅ 已完成 | 四层高度权重地形着色、三平面悬崖投影、二分细化 POM、8 套程序化 PBR 材质、风格化缘光、半分辨率双边 GTAO                      |
| **Phase 8**  | 32 光源 UBO、双 3D LUT 与实例化    | ✅ 已完成 | 32 盏动态点/聚光灯 `std140` UBO、白天/黄昏/月夜双 3D LUT 平滑调色、通用 GPU 实例化网格与 CSM 阴影                           |
| **Phase 9**  | `@ure/nav`、树林视野、HUD 与音效   | ✅ 已完成 | 零 GC `@ure/nav`（A*/FlowField/RVO）、提速 4.7 倍的 2.5D 极坐标树林视野、MOBA 战术贴花、世界 HUD、`WebAudioBackend`         |
| **WebGPU**   | 双后端对等与设备恢复（第 1–40 轮） | ✅ 已完成 | 全部 10 个应用支持 `?backend=webgpu`、启动回退、设备丢失恢复与可选硬件通道计时（`ADR-0029`–`ADR-0068`）                     |
| **工程专项** | 可靠性、基准与交接（URE-0001–14）  | 🔄 13/14  | 动态网格/地形/物理/生命周期加固（`ADR-0069`–`ADR-0074`）、干净环境门禁、120 刚体分组与 40 轮首帧定位；`URE-0009` 待真机补齐 |

---

## 文档与 ADR 索引

- [Seven Graphics 研发路线与交接](./docs/graphics/README.md) · [G001 数学契约](./docs/graphics/G001-ggx.md) · [ADR-0081 提案](./docs/adr/0081-graphics-contracts.md)
- [URE-PLAN-001 长期设计、开发与维护计划](./docs/architecture/URE-PLAN-001.md) · [开发者与 AI Agent 迭代手册](./docs/development/agent-iteration.md) · [当前任务队列](./docs/development/engine-tasks.json)
- **能力缺口与 WebGPU 长期记忆**：[URE-MEMO-001](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md) · [WebGPU 迁移进度](./docs/architecture/webgpu-progress.md)
- **AI 工程协作规范与架构不变量**：[AGENTS.md](./AGENTS.md)
- **总体技术架构设计文档**：[docs/architecture/URE-TD-001.md](./docs/architecture/URE-TD-001.md)
- **近期工程验收与性能实测报告**：[URE-0005 CPU 基线](./docs/development/ure-0005-cpu.md) · [URE-0011 安全区同步](./docs/development/ure-0011-safe-area.md) · [URE-0012 120 刚体负载分组](./docs/development/ure-0012-physics-workload.md) · [URE-0013 首帧分段复测](./docs/development/ure-0013-first-frame.md) · [URE-0014 独立交接重放](./docs/development/ure-0014-handover-replay.md)

<details>
<summary><strong>架构决策记录（ADR-0001 ~ ADR-0074，点击展开核心索引）</strong></summary>

- [ADR 模板](./docs/adr/0000-template.md)
- [ADR-0001：自研 Math 模块与空间/矩阵约定](./docs/adr/0001-math-conventions.md)
- [ADR-0002：Monorepo 工程结构与包命名/依赖规范](./docs/adr/0002-monorepo-conventions.md)
- [ADR-0003：高性能、多尺寸兼容、低耦合可扩展与 AI-Native 架构规范](./docs/adr/0003-ai-native-low-coupling-and-responsive-architecture.md)
- [ADR-0004：M1 扁平依赖 DAG、渲染后端解耦边界与分阶段策略](./docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)
- [ADR-0005：自研低耦合物理引擎 `@ure/physics` 架构与可插拔管线契约](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)
- [ADR-0006：M2 PBR 材质、点光源、方向光 PCF 阴影与后处理管线架构](./docs/adr/0006-m2-pbr-shadows-and-postprocess-architecture.md)
- [ADR-0007：自研低耦合骨骼动画系统 `@ure/animation` 与双路蒙皮架构](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md)
- [ADR-0008：通用分块地形系统 `@ure/terrain` 与程序化大气天空管线架构](./docs/adr/0008-terrain-and-sky-environment-architecture.md)
- [ADR-0009：低耦合粒子系统 `@ure/particles`、GPU Instancing、Transform Feedback 与 Bloom/FXAA 后处理管线](./docs/adr/0009-particles-instancing-and-advanced-postprocess.md)
- [ADR-0010：M6 资产管线 (KTX2/glTF 优化)、调试可视化、性能剖析与空间音频架构](./docs/adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)
- [ADR-0011：M7 WebGPU 后端原型、Worker 后台计算管线与移动端自适应优化架构](./docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)
- [ADR-0012：轻量稀疏集 ECS `@ure/ecs`、地形高度场碰撞体与碰撞/触发器生命周期事件架构](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)
- [ADR-0013：动画状态机、地形通视场（Viewshed）、动态纹理增量更新与世界空间投影遮罩架构](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md)
- [ADR-0014：场景背景抓帧、可采样深度与通用透镜式光学折射管线](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md)
- [ADR-0015：物理奇点引力场、粒子力场采样与屏幕空间光学扭曲管线](./docs/adr/0015-singularity-field-and-screen-space-distortion-pipeline.md)
- [ADR-0016：深度感知光学表面（面折射/护盾气泡）、多模式屏幕空间扭曲（热浪/冲击波）与软粒子管线](./docs/adr/0016-planar-refraction-shields-heatwaves-and-soft-particles.md)
- [ADR-0017：通用流体与水体渲染系统（`@ure/water`、Gerstner 波形、焦散、泡沫、岸边交互与水下视角）](./docs/adr/0017-fluid-and-water-rendering-system.md)
- [ADR-0018：基于 Hi-Z 深度金字塔与历史帧稳定的屏幕空间反射（SSR）管线](./docs/adr/0018-hiz-temporal-screen-space-reflections.md)
- [ADR-0019：统一屏幕空间数据管线、轻量 RenderGraph、透明排序与硬件 GPU Pass 剖析（Phase 1）](./docs/adr/0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md)
- [ADR-0020：级联阴影（2×2 Atlas CSM）、接触阴影、阴影耦合体积光雾与深度投影盒贴花系统（Phase 2）](./docs/adr/0020-csm-contact-shadows-volumetric-fog-and-decals.md)
- [ADR-0021：时域抗锯齿（TAA / Motion Vectors / CAS）、L2 球谐光照探针 GI 与电影级 HDR 后处理（Phase 3）](./docs/adr/0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)
- [ADR-0022：可组合 VFX 子系统 `@ure/vfx`、次表面散射（SSS）、表面溶解/全息、空间传送门与程序化体积云（Phase 4）](./docs/adr/0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md)
- [ADR-0023：自然动态生态子系统 `@ure/dynamics`：统一风场、PBD 布料、GPU 实例化交互草地与三层级风动树木（Phase 5）](./docs/adr/0023-natural-world-dynamics-grass-cloth-and-wind-trees.md)
- [ADR-0024：次世代风格化粒子管线（Dual-Blend 侵蚀 / 3D 速度拉伸 / Curl Noise）、相机朝向 HDR 条带与冰/火/雷元素 VFX（Phase 6）](./docs/adr/0024-nextgen-particles-ribbons-and-elemental-vfx.md)
- [ADR-0025：四层高度混合地形材质、三平面悬崖投影、风格化单位/道具 PBR 与半分辨率双边 GTAO（Phase 7）](./docs/adr/0025-dota2-terrain-splat-stylized-materials-and-gtao.md)
- [ADR-0026：32 盏动态点/聚光灯 UBO、双 3D LUT 昼夜平滑调色与通用 GPU 实例化网格管线（Phase 8）](./docs/adr/0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)
- [ADR-0027：零 GC 寻路避障子系统 `@ure/nav`（A* / FlowField / RVO）、世界空间血条飘字与 Web Audio 空间音频后端（Phase 9）](./docs/adr/0027-navigation-world-hud-and-web-audio-backend.md)
- [ADR-0028：可复用 MOBA / RTS 语义输入与战术交互框架](./docs/adr/0028-moba-tactical-input-and-interaction-framework.md)
- `ADR-0029` ~ `ADR-0068`：双后端 WebGPU 特性对等、设备恢复与可选 GPU 硬件计时（完整目录见 [docs/adr/](./docs/adr/) 与 [AGENTS.md](./AGENTS.md)）
- [ADR-0069：动态网格恢复](./docs/adr/0069-mesh-recovery.md) · [ADR-0070：地形编辑失效](./docs/adr/0070-terrain-edit-invalidation.md) · [ADR-0071：地形渲染提交](./docs/adr/0071-terrain-submissions.md) · [ADR-0072：球盒连续扫掠](./docs/adr/0072-sphere-box-sweep.md) · [ADR-0073：空间哈希扁平存储](./docs/adr/0073-spatial-hash-storage.md) · [ADR-0074：初始化期安全释放](./docs/adr/0074-disposal-during-initialization.md)

</details>

<details>
<summary><strong>模块公共 API 参考文档（22 份，点击展开）</strong></summary>

- [`@ure/math` API 参考](./docs/api/math.md)
- [`@ure/core` API 参考](./docs/api/core.md)
- [M1 渲染与子系统 API 概览](./docs/api/m1-systems.md)
- [M2 PBR、光照、阴影与后处理 API 参考](./docs/api/m2-materials-lighting.md)
- [M3 地形系统与大气天空 API 参考](./docs/api/terrain-sky.md)
- [`@ure/physics` API 参考](./docs/api/physics.md)
- [`@ure/animation` API 参考](./docs/api/animation.md)
- [M5 粒子系统、Bloom 与 FXAA API 参考](./docs/api/particles-postprocess.md)
- [M6 资产管线、调试剖析与空间音频 API 参考](./docs/api/m6-assets-debug-audio.md)
- [M7 WebGPU 后端原型、Worker 计算池与自适应优化 API 参考](./docs/api/m7-optimization-webgpu-worker.md)
- [`@ure/ecs` 与高度场/触发器 API 参考](./docs/api/ecs-heightfield-triggers.md)
- [高地通视场、动画 FSM 与世界投影遮罩 API 参考](./docs/api/elevation-vision-fsm.md)
- [场景抓帧与光学折射 API 参考](./docs/api/optical-refraction.md)
- [引力奇点与屏幕空间扭曲 API 参考](./docs/api/gravitational-distortion.md)
- [深度感知光学表面与软粒子 API 参考](./docs/api/optical-surfaces-and-soft-particles.md)
- [`@ure/water` 流体与水体渲染系统 API 参考](./docs/api/fluid-water-system.md)
- [Hi-Z Temporal SSR 屏幕空间反射 API 参考](./docs/api/screen-space-reflections.md)
- [渲染基础设施统一与 GPU 剖析 API 参考（Phase 1）](./docs/api/render-infrastructure-and-gpu-profiling.md)
- [级联阴影 CSM、体积光雾与投影贴花 API 参考（Phase 2）](./docs/api/csm-volumetric-and-decals.md)
- [球谐光照探针 GI、TAA 与电影级后处理 API 参考（Phase 3）](./docs/api/taa-gi-and-cinematic-postfx.md)
- [可组合 VFX (`@ure/vfx`)、表面特效、传送门与体积云 API 参考（Phase 4）](./docs/api/vfx-and-advanced-materials.md)
- [自然生态动力学 (`@ure/dynamics`)：风场、PBD 布料、GPU 草地与风动树木 API 参考（Phase 5）](./docs/api/natural-world-dynamics.md)

</details>

<details>
<summary><strong>性能微基准基线报告（8 份，点击展开）</strong></summary>

- [M0 核心与数学性能基线](./docs/performance/m0-baseline.md)
- [`@ure/physics` 物理性能基线](./docs/performance/physics-baseline.md)
- [`@ure/animation` 动画性能基线](./docs/performance/animation-baseline.md)
- [`@ure/terrain` 地形性能基线](./docs/performance/terrain-baseline.md)
- [Viewshed 地形通视场性能基线](./docs/performance/viewshed-baseline.md)
- [`@ure/particles` 粒子系统性能基线](./docs/performance/particles-baseline.md)
- [`@ure/ecs` 与 `HeightfieldCollider` 性能基线](./docs/performance/ecs-heightfield-baseline.md)
- [M7 压力测试与移动端优化性能基线](./docs/performance/m7-stress-baseline.md)

</details>

---

## 开发规范与贡献指南

所有贡献者及 AI Coding Agent 在发起改动前，请先阅读 [AGENTS.md](./AGENTS.md) 与 [URE-TD-001.md](./docs/architecture/URE-TD-001.md)：

1. **不可破坏的架构不变量**：右手坐标系（Y-Up）、列主序 `Float32Array` 矩阵、零全局可变单例、严格 TypeScript（禁止 `any` 与 `@ts-ignore`）、禁止跨包深路径导入。
2. **契约先行 & ADR 治理**：重构或替换子系统内部实现时保持公共契约与 `*.contract.test.ts` 通过；涉及核心模块职责、公共 API、渲染/物理/后端边界变更时须同步新增 `docs/adr/NNNN-*.md`。
3. **提交前全量门禁**：每次提交必须通过以下一键校验与构建：

```bash
pnpm format           # Prettier 统一格式化
pnpm verify           # check:arch (0 errors) + typecheck + lint + format:check + vitest
pnpm bench            # 热点路径改动时对比性能基线
```

---

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源协议发布。

---

<div align="center">
  <sub>Built with craft from scratch in TypeScript · WebGL2 / WebGPU · <strong>Seven-Engine (URE)</strong></sub>
</div>
