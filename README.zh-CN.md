<div align="center">

<img src="./docs/assets/branding/seven-engine-logo.jpg" width="136" alt="Seven-Engine Logo" />

# Seven-Engine (URE)

**Universal Realtime Engine — 自研零运行时依赖的通用实时 3D / 2.5D / 2D 游戏引擎**

基于 TypeScript Strict Mode 与 WebGL2（内置 WebGPU 后端原型），采用**模块化、面向数据、极低耦合、后端无关**的分层架构，面向桌面与移动端浏览器打造高性能实时图形与模拟基础设施。

[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=flat-square)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.base.json)
[![Graphics](https://img.shields.io/badge/Graphics-WebGL2%20%7C%20WebGPU-0EA5E9?style=flat-square&logo=webgl&logoColor=white)](./packages/renderer-webgl2)
[![Packages](https://img.shields.io/badge/Monorepo-18%20%40ure%2F*%20Packages-6366F1?style=flat-square)](./packages)
[![Runtime Deps](https://img.shields.io/badge/Runtime%20Deps-Zero%20External-10B981?style=flat-square)](./package.json)
[![Tests](https://img.shields.io/badge/Vitest-50%20Suites%20%7C%20153%20Tests-22C55E?style=flat-square&logo=vitest&logoColor=white)](./vitest.config.ts)
[![Architecture Gate](https://img.shields.io/badge/Arch%20Gate-0%20Warnings-F59E0B?style=flat-square)](./tools/check-architecture.mjs)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.0.0-339933?style=flat-square&logo=node.js&logoColor=white)](./package.json)
[![pnpm](https://img.shields.io/badge/pnpm-%3E%3D10.0.0-F69220?style=flat-square&logo=pnpm&logoColor=white)](./pnpm-workspace.yaml)

<p>
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong>
</p>

<p>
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

<img src="./docs/assets/branding/seven-engine-banner.jpg" width="100%" alt="Seven-Engine Hero Poster — Universal Realtime Engine" />

</div>

---

## 实机效果展廊

> 以下所有截图均为 Seven-Engine 在 Chromium WebGL2 环境下实时渲染的未修饰原生画面。

### 光学渲染、MOBA 战局与屏幕空间反射

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-blackhole.png" alt="Gargantua Relativistic Black Hole & Elevation Arena" width="100%" />
      <br />
      <strong>广义相对论黑洞引力透镜 × MOBA 高地战局</strong><br />
      <sub>史瓦西测地线光线弯曲 · 黑洞阴影 · 光子环 · 相对论多普勒吸积盘 · 物理奇点力场</sub><br />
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

### 1. 现代实时渲染与高级光学管线（`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`）

- **后端无关 Forward 渲染管线**：统一 `IRenderBackend` 抽象，WebGL2 生产后端与 WebGPU 原型后端彻底隔离于上层系统之外。
- **PBR 与动态光影**：Metallic-Roughness PBR、方向光 + 多点光源、解析 IBL、方向光 PCF 软阴影、程序化大气天空、ACES 色调映射、HDR Bloom 与 FXAA。
- **Hi-Z 时域屏幕空间反射（SSR）**：保守最小深度金字塔加速步进、面向 45°+ 俯视角优化的前后穿越校验、粗糙度双边柔焦滤波（置信度归一化无黑边）、Schlick Fresnel 权重与 3×3 AABB 历史帧稳定（[ADR-0018](./docs/adr/0018-hiz-temporal-screen-space-reflections.md)）。
- **场景抓帧、折射与广义相对论空间扭曲**：支持屏幕空间背景抓帧与深度重建、透镜/隐身光学折射（含骨骼 Depth Pre-Pass 防重影）、护盾气泡、热浪/冲击波双 MRT 扰动，以及 56 步史瓦西光线弯曲黑洞（黑洞阴影、光子环、多普勒吸积盘、双层引力透镜拱）（[ADR-0014](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md) / [ADR-0015](./docs/adr/0015-singularity-field-and-screen-space-distortion-pipeline.md) / [ADR-0016](./docs/adr/0016-planar-refraction-shields-heatwaves-and-soft-particles.md)）。

### 2. 通用流体与水体系统（`@ure/water`）

- **CPU/GPU 一致性 4 波 Gerstner 波形**：同一波谱方程驱动顶点位移、解析法线与零 GC 阿基米德浮力采样（[ADR-0017](./docs/adr/0017-fluid-and-water-rendering-system.md)）。
- **物理体积×动能 5 档涉水涟漪场**：`WaterRippleField` 实时模拟 2D 浅水波方程，结合物体浸没体积与速度自动分级触发微涟漪、Kelvin V 形尾迹、破浪水花与泡沫衰减。
- **完整光学水体表现**：三尺度法线融合、屏幕空间折射、3D 深度重建水底焦散、RGB Beer-Lambert 衰减、岸线拍打泡沫与水下 Snell 窗口视角。

### 3. 自研物理、骨骼动画、地形与 ECS

- **可插拔自研物理引擎（`@ure/physics`）**：固定步长模拟、Spatial Hash / SAP 宽相、球/盒/胶囊/平面/地形高度场（`HeightfieldCollider`）窄相、脉冲求解器、触发器生命周期事件与通用力场（含奇点引力场 `SingularityField`）（[ADR-0005](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md) / [ADR-0012](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)）。
- **零分配骨骼动画系统（`@ure/animation`）**：支持 glTF 2.0 骨骼/关键帧导入、CPU/GPU 双路蒙皮、CrossFade 混合、分层叠加与声明式动画状态机（FSM）（[ADR-0007](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md) / [ADR-0013](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md)）。
- **分块 LOD 地形与通视场（`@ure/terrain`）**：Heightmap 精确高度/法线/射线检测、分块 LOD 滞后切换、高地遮挡通视场（Viewshed）与世界空间投影迷雾遮罩（`WorldOverlay`）。
- **轻量稀疏集 ECS、粒子、资产与空间音频**：`@ure/ecs` 连续内存稀疏集、`@ure/particles` 零 GC SoA 粒子与深度柔边软粒子、`@ure/assets` 引用计数资源缓存 + glTF/KTX2 管线、`@ure/audio` 空间音频与 `@ure/debug` 调试剖析工具。

### 4. Mobile-First 与 AI-Native 工程底座

- **全尺寸设备自适应**：全管线基于 `ViewportMetrics`（逻辑尺寸、受控 DPR、安全区、横竖屏）与三档 `QualityProfile` + 动态分辨率策略，严禁假设固定分辨率或直接耦合 `window`。
- **零全局可变单例 & 无头确定性**：支持同进程多隔离 `Engine` 实例；通过可注入 `Clock`、`SeededRandom`、`ManualFrameDriver`，全部非 GPU 核心逻辑可在 Node/Vitest 下 100% 确定性验证。
- **自动化架构守卫**：`tools/check-architecture.mjs` 强制校验单向依赖 DAG、禁止跨包深路径导入、控制文件内聚规模，搭配 `pnpm verify` 一键门禁。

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

# 3. 运行全量工程门禁（架构边界 + TS Strict + ESLint + Prettier + 50 套测试）
pnpm verify
```

### 启动交互式场景演示

| 命令              | 场景名称                               | 核心展示内容                                                                 |
| :---------------- | :------------------------------------- | :--------------------------------------------------------------------------- |
| `pnpm demo:arena` | **Elevation Arena**（MOBA 高地竞技场） | Dota 2 河道预设、高地视野迷雾、黑洞引力透镜、光学隐身、护盾气泡、烈焰热浪    |
| `pnpm demo:ssr`   | **SSR Showcase**（Hi-Z 反射展厅）      | 黑曜石镜面、粗糙度金属梯度、Gerstner 倒影池、雨后湿石砖、4-Mip Hi-Z 诊断视图 |
| `pnpm demo:fluid` | **Fluid Ocean**（流体海洋海湾）        | 4 波 Gerstner 海浪、礁石焦散、拍岸浪花、点击涟漪交互、水下 Snell 窗口        |
| `pnpm playground` | **URE Playground**（全功能沙盒）       | PBR 材质、骨骼动画混合、刚体物理、山地地形、GPU 粒子、空间音频、Context 恢复 |
| `pnpm demo:m0`    | **M0 Headless Demo**（无头引擎）       | Node 环境下无 GPU 初始化、固定步长运行与释放最小闭环                         |
| `pnpm bench`      | **Performance Benchmarks**             | `@ure/math`、ECS、物理、地形、通视场、粒子与 M7 压力微基准                   |

### 最小引擎启动示例

```ts
import { Engine, LogLevel, ScheduledFrameDriver } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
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
  .registerModule(new WebGL2BackendModule({ canvas }))
  .registerModule(new RendererModule())
  .registerModule({
    name: 'game-loop',
    requires: [SCENE_TOKEN, PHYSICS_TOKEN, RENDERER_TOKEN],
    initialize: async (ctx) => {
      const scene = ctx.resolve(SCENE_TOKEN);
      const physics = ctx.resolve(PHYSICS_TOKEN);
      const renderer = ctx.resolve(RENDERER_TOKEN);
      // 组装场景节点、刚体与渲染提交，模块间全程通过强类型 ModuleToken 解耦
      void [scene, physics, renderer, new PerspectiveCamera()];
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
    APPS["apps/playground · elevation-arena · ssr-showcase · fluid-ocean"]
  end

  subgraph L4["Layer 4 · Engine Systems (Zero Cross-System Coupling)"]
    direction LR
    SIM["@ure/ecs · @ure/scene · @ure/camera · @ure/input"]
    PHYS["@ure/physics · @ure/animation · @ure/particles"]
    WORLD["@ure/terrain · @ure/water · @ure/assets · @ure/audio · @ure/debug"]
    RCORE["@ure/renderer-core"]
  end

  subgraph L2["Layer 2 · Pluggable Graphics Backends"]
    direction LR
    GL2["@ure/renderer-webgl2 (WebGL2 Production)"]
    WGPU["@ure/renderer-webgpu (WebGPU Prototype)"]
  end

  subgraph L3["Layer 3 · Core Foundation (Zero External Runtime Deps)"]
    direction LR
    CORE["@ure/core (Lifecycle · ModuleToken · Time · EventBus · Worker)"]
    GEO["@ure/geometry (Procedural & Mesh Data)"]
    MATH["@ure/math (RHS Y-Up · Column-Major Float32Array)"]
  end

  APPS --> SIM & PHYS & WORLD & RCORE & GL2
  SIM & PHYS --> CORE & MATH
  WORLD --> CORE & MATH & GEO
  RCORE --> CORE & MATH & GEO
  GL2 & WGPU --> CORE & RCORE
  GEO --> MATH
```

---

## Monorepo 包地图

所有 18 个内部包均仅通过包根 `@ure/*` 导出公共契约，禁止跨包深路径访问：

| Package                | 路径                                                     | 允许依赖的内部包                          | 核心职责                                                                        |
| :--------------------- | :------------------------------------------------------- | :---------------------------------------- | :------------------------------------------------------------------------------ |
| `@ure/math`            | [`packages/math`](./packages/math)                       | `[]`                                      | 零依赖数学底座（右手 Y-Up、列主序矩阵、四元数、射线、视锥体、颜色）             |
| `@ure/core`            | [`packages/core`](./packages/core)                       | `[]`                                      | Engine 生命周期、强类型 `ModuleToken`、时间系统、EventBus、对象池、Worker 池    |
| `@ure/geometry`        | [`packages/geometry`](./packages/geometry)               | `@ure/math`                               | 后端无关网格/顶点属性/基础几何体与包围体生成                                    |
| `@ure/ecs`             | [`packages/ecs`](./packages/ecs)                         | `@ure/math`, `@ure/core`                  | 轻量连续内存稀疏集 ECS（Entity / Component / Query / System）                   |
| `@ure/scene`           | [`packages/scene`](./packages/scene)                     | `@ure/math`, `@ure/core`                  | 场景树、父子层级世界矩阵更新、可见性继承与局部包围体                            |
| `@ure/camera`          | [`packages/camera`](./packages/camera)                   | `@ure/math`, `@ure/core`                  | 透视/正交相机、视锥体提取、屏幕拾取射线与 Orbit / TopDown 控制器                |
| `@ure/input`           | [`packages/input`](./packages/input)                     | `@ure/math`, `@ure/core`                  | 键鼠/触控/指针统一抽象与帧级确定性输入快照                                      |
| `@ure/physics`         | [`packages/physics`](./packages/physics)                 | `@ure/math`, `@ure/core`                  | 可插拔物理管线、刚体、高度场碰撞体、触发器事件与通用/奇点力场                   |
| `@ure/animation`       | [`packages/animation`](./packages/animation)             | `@ure/math`, `@ure/core`                  | 骨骼、双路蒙皮、关键帧插值、CrossFade 混合与动画状态机（FSM）                   |
| `@ure/terrain`         | [`packages/terrain`](./packages/terrain)                 | `@ure/math`, `@ure/core`, `@ure/geometry` | Heightmap 精确高度/法线/射线查询、分块 LOD 地形与通视场（Viewshed）             |
| `@ure/water`           | [`packages/water`](./packages/water)                     | `@ure/math`, `@ure/core`, `@ure/geometry` | 4 波 Gerstner 波形、浮力采样、5 档体动交互涟漪场与岸线烘焙                      |
| `@ure/particles`       | [`packages/particles`](./packages/particles)             | `@ure/math`, `@ure/core`                  | 零 GC SoA 粒子发射器、外力场驱动、广告牌批处理与软粒子数据                      |
| `@ure/audio`           | [`packages/audio`](./packages/audio)                     | `@ure/math`, `@ure/core`                  | 可插拔空间音频抽象（WebAudio / 无头 Mock 后端）                                 |
| `@ure/debug`           | [`packages/debug`](./packages/debug)                     | `@ure/math`, `@ure/core`                  | 线框/包围盒/碰撞体/射线调试绘制与实时帧耗时剖析器                               |
| `@ure/assets`          | [`packages/assets`](./packages/assets)                   | `@ure/math`, `@ure/core`, `@ure/geometry` | 异步资源加载、引用计数缓存、glTF 2.0 / GLB 与 KTX2 解析                         |
| `@ure/renderer-core`   | [`packages/renderer-core`](./packages/renderer-core)     | `@ure/math`, `@ure/core`, `@ure/geometry` | 后端无关渲染器、材质/光照/阴影/SSR/后处理配置与帧提交管线                       |
| `@ure/renderer-webgl2` | [`packages/renderer-webgl2`](./packages/renderer-webgl2) | `@ure/core`, `@ure/renderer-core`         | WebGL2 生产后端（PBR、水体、Hi-Z SSR、折射/黑洞扭曲、Bloom/FXAA、Context 恢复） |
| `@ure/renderer-webgpu` | [`packages/renderer-webgpu`](./packages/renderer-webgpu) | `@ure/core`, `@ure/renderer-core`         | WebGPU 跨平台后端原型与能力检测契约实现                                         |

---

## 工程目录结构

```text
Seven-Engine/
├── apps/
│   ├── playground/                 # 全系统响应式 WebGL2 Playground
│   └── examples/
│       ├── elevation-arena/        # MOBA 高地差 · Dota 2 河道预设 · 黑洞/隐身/护盾/热浪
│       ├── ssr-showcase/           # Hi-Z Temporal SSR 四大展区与实时诊断视图
│       └── fluid-ocean/            # Gerstner 海洋 · 焦散 · 交互涟漪 · 水下 Snell 视角
├── packages/                       # 18 个严格单向依赖的 @ure/* 核心引擎包
├── docs/
│   ├── architecture/               # 总体技术架构文档（URE-TD-001.md）
│   ├── adr/                        # 19 份架构决策记录（ADR-0001 ~ ADR-0019）
│   ├── api/                        # 18 份模块公共 API 参考文档
│   ├── performance/                # 8 份热路径性能微基准基线报告
│   └── assets/                     # 品牌 Logo、海报与实机验证截图
├── tests/
│   ├── integration/                # 跨系统端到端无头集成测试
│   └── performance/                # Vitest Bench 性能回归基准套件
├── tools/
│   └── check-architecture.mjs      # 自动化依赖 DAG 与代码边界门禁脚本
├── AGENTS.md                       # AI-Native 工程协作指南与架构不变量宪法
├── LICENSE                         # Apache License 2.0 开源协议
├── README.md                       # 默认英文说明文档
├── README.zh-CN.md                 # 简体中文说明文档
└── package.json                    # Monorepo 脚本与全量校验入口
```

---

## 里程碑与演进路线

| 阶段        | 里程碑 / 专项                    |   状态    | 核心交付                                                                                                                    |
| :---------- | :------------------------------- | :-------: | :-------------------------------------------------------------------------------------------------------------------------- |
| **M0**      | Architecture Foundation          | ✅ 已完成 | Monorepo、TypeScript Strict、`@ure/math`、`@ure/core`、自动架构门禁                                                         |
| **M1**      | Rendering Foundation             | ✅ 已完成 | `@ure/renderer-core`、WebGL2 后端、Scene Graph、Camera、Input、Playground                                                   |
| **M2**      | Materials & Lighting             | ✅ 已完成 | Metallic-Roughness PBR、点光源、PCF 方向光软阴影、后处理管线                                                                |
| **M3**      | Terrain & Environment            | ✅ 已完成 | `@ure/terrain` 分块 LOD 地形、Heightmap 射线查询、程序化大气天空                                                            |
| **M4**      | Physics & Animation              | ✅ 已完成 | 自研 `@ure/physics` 刚体/力场、`@ure/animation` 骨骼蒙皮与混合                                                              |
| **M5**      | Particles & Advanced Rendering   | ✅ 已完成 | `@ure/particles`、Instanced 渲染、ACES 色调映射、HDR Bloom、FXAA                                                            |
| **M6**      | Asset Pipeline & Tooling         | ✅ 已完成 | `@ure/assets`（glTF/KTX2）、`@ure/debug` 调试剖析、`@ure/audio` 空间音频                                                    |
| **M7**      | Optimization & Backend Expansion | ✅ 已完成 | WebGPU 后端原型、Worker 计算池、Context Lost 恢复、移动端自适应优化                                                         |
| **VFX-1**   | MOBA 地形视野与状态机            | ✅ 已完成 | `@ure/ecs`、地形高度场碰撞体、Viewshed 高地通视场、动画 FSM、世界投影遮罩                                                   |
| **VFX-2**   | 光学折射、黑洞扭曲与软粒子       | ✅ 已完成 | 场景抓帧/深度重建、光学隐身、史瓦西黑洞引力透镜、护盾气泡、热浪、软粒子                                                     |
| **VFX-3**   | 通用流体水体与 Hi-Z SSR          | ✅ 已完成 | `@ure/water`（Gerstner / 焦散 / 5 档涉水涟漪 / 水下视角）、Hi-Z 时域 SSR                                                    |
| **Phase 1** | 渲染基础设施统一与 GPU 剖析      | ✅ 已完成 | `ScreenSpaceDataPipeline`、`SceneColorPyramid`、`RenderGraph`、瞬态目标池、Premultiplied 排序、4 档画质与异步 GPU Pass 剖析 |

---

## 文档与 ADR 索引

- **AI 工程协作宪法与架构红线**：[AGENTS.md](./AGENTS.md)
- **总体技术架构设计文档**：[docs/architecture/URE-TD-001.md](./docs/architecture/URE-TD-001.md)

<details>
<summary><strong>架构决策记录（ADR-0001 ~ ADR-0019，点击展开）</strong></summary>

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

</details>

<details>
<summary><strong>模块公共 API 参考文档（18 份，点击展开）</strong></summary>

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
pnpm verify           # check:arch (0 warnings) + typecheck + lint + format:check + vitest
pnpm bench            # 热点路径改动时对比性能基线
```

---

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源协议发布。

---

<div align="center">
  <sub>Built with craft from scratch in TypeScript · WebGL2 / WebGPU · <strong>Seven-Engine (URE)</strong></sub>
</div>
