<!--
  README 可迭代排版协议（三区更新频率分层）：
  - ZONE 1（高频区 · 每阶段必更）：当前基线快照表、近期迭代滚动窗口（仅保留最新 4 项）、阶段演进总表。
  - ZONE 2（低频区 · 仅架构变更时更新）：AI Ready 支柱、实机效果展廊、快速上手双路径、核心能力、DAG 与包地图。
  - ZONE 3（追加/外链区 · 零膨胀）：交互演示表、验证命令、文档与 ADR 区间索引。
  严禁在 Zone 2 正文中分散硬编码测试数、ADR 数或包体字节，所有高频数字统一收敛在 Zone 1。
-->

<div align="center">

<img src="./docs/assets/branding/seven-engine-logo.jpg" width="132" alt="Seven-Engine Logo" />

# Seven-Engine (URE)

**Universal Realtime Engine — AI Ready 零运行时依赖通用实时 3D / 2.5D / 2D 引擎与独立图形内核**

基于 **TypeScript Strict Mode** 从零构建，采用双图形后端架构（默认 **WebGL2** 生产后端 + 可选 **WebGPU** 后端，支持启动失败回退、运行期设备丢失恢复与可选 GPU 硬件计时）。Seven-Engine 同时提供 **`23.2 KB` gzip** 的独立轻量化图形核（`@seven-engine/graphics@0.1.0-alpha` WebGL2 单文件 CDN `40.9 KB`）与 **22 个解耦子包**组成的完整实时引擎，以机读契约、无头确定性测试与自动化门禁为工程底座。

[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=flat-square)](./LICENSE)
[![官网](https://img.shields.io/badge/官网-ure--engine.pages.dev-0EA5E9?style=flat-square)](https://ure-engine.pages.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x_Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.base.json)
[![Graphics](https://img.shields.io/badge/Graphics-WebGL2_%7C_WebGPU-06B6D4?style=flat-square&logo=webgl&logoColor=white)](./packages/renderer-webgl2)
[![Runtime Deps](https://img.shields.io/badge/Runtime_Deps-零外部依赖-10B981?style=flat-square)](./package.json)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.0.0-339933?style=flat-square&logo=node.js&logoColor=white)](./package.json)

<p>
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong> ·
  <a href="https://ure-engine.pages.dev">官方网站</a>
</p>

<p>
  <a href="#当前基线与进度">当前基线</a> ·
  <a href="#ai-ready-工程体系">AI Ready</a> ·
  <a href="#实机效果展廊">实机展廊</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#系统架构与包地图">系统架构</a> ·
  <a href="#演示与验证门禁">演示与门禁</a> ·
  <a href="#文档与-adr-索引">文档索引</a>
</p>

<br />

<img src="./docs/assets/branding/seven-engine-ai-ready-poster.jpg" width="100%" alt="Seven-Engine (URE) — AI Ready 模块化确定性双后端实时引擎" />

</div>

---

<!-- ==================== ZONE 1: 高频快照与演进总表（每阶段更新） ==================== -->

## 当前基线与进度

> 本节为当前已验证指标的唯一真相源。完整交接日志见 [`docs/graphics/HANDOFF.md`](./docs/graphics/HANDOFF.md)，机读任务队列见 [`docs/development/engine-tasks.json`](./docs/development/engine-tasks.json)。

### 实测基线快照

| 维度               | 当前已验证基线                                                                                                                     | 证据 / 门禁入口                                                                                                          |
| :----------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| **当前阶段**       | `URE-0040–0044` 与 `ADR-0144–0149` 完成 · Seven World Living Singularity V9 · `@seven-engine/graphics@0.1.0-alpha` 待 npm 2FA 发布 | [`CHANGELOG.md`](./CHANGELOG.md) · [`ADR-0149`](./docs/adr/0149-refraction-shader-extensions.md)                         |
| **仓库规模**       | `22` 个内部 `@ure/*` 子包 · `17` 个分级应用/门户目标 · `0` 外部运行时依赖                                                          | [`app-tiers.json`](./docs/development/app-tiers.json) · [`tools/check-architecture.mjs`](./tools/check-architecture.mjs) |
| **轻量化图形核**   | `40.9 KB` WebGL2 · `44.6 KB` WebGPU · `79.0 KB` 双端单文件 CDN（gzip-9）· `781.8 KB` npm tarball（`202` `.d.ts`）                  | [`URE-0040`](./docs/graphics/URE-0040-alpha-release.md) · [`P11`](./docs/graphics/P11-standalone-graphics-sdk.md)        |
| **双端一致与性能** | 双端 `0/255` · Compute IBL 提速 `64.3×` · BC7 压缩 `4.0×` · 太阳 Demo 稳满 `60 FPS` · CI SwiftShader 冒烟                          | [`device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md)                                              |
| **自动化验证**     | `245` 个 Vitest 套件（`785` 用例）· `60/60` 图形契约 · `10/10` 兼容回归 · 干净房间 `check:graphics-pack` · `0` 错误                | `pnpm verify` · `pnpm check:compat` · `pnpm check:graphics-pack`                                                         |
| **治理归档**       | `149` 篇 ADR（`Proposed = 0`，`INDEX.md`）· `24` 份 API 文档（含 5 分钟上手）· `44` 项任务（`43` done / `1` blocked / `0` ready）  | [`docs/adr/INDEX.md`](./docs/adr/INDEX.md) · [`docs/api/graphics-quickstart.md`](./docs/api/graphics-quickstart.md)      |

### 近期迭代（滚动保留最新 4 项）

- **性能管线、光学折射扩展与 Seven World V9（`ADR-0144`–`0149`）** — 落地全通道异步预热（`ADR-0144`）、`RenderQueue` 排序与分级联阴影裁剪（`ADR-0145`）、WebGPU 单 Encoder 与动态 Uniform Ring（`ADR-0146`）、WebGL2 共享 `SceneBlock` UBO 与纹理状态缓存（`ADR-0147`）、极坐标视野与音频运行时零分配快速路径（`ADR-0148`）及双端光学折射着色器扩展（`ADR-0149`）；Seven World 新增中路石桥、河道神符、RTS 框选、Dota 2/LoL 键位、谜团 Q/W/E/R/D 特效与 **Living Singularity V9** 世界空间流体生命（`36×48×36` 各向异性波片、8 条分层破浪链、贴地浪涌与施瓦西引力透镜）。
- **Seven World M5 平衡与对称性收敛（`URE-0044`）** — 严守 `packages/@ure/*` 零改动（ADR-0140）。修复 `findAllyTarget` 双倍自施法（消除 `hero_enchanter` `27–0` 非镜像全胜）、`aiReverseOrder` 4-tick 相位偏置（`enemyTeam` `+1.3` 击杀/局）、共享塔仇恨槽、`isPlayer && !isAi` 寻路与交替刷兵；60 局合并 `Blue 21 | Red 23 | Timeouts 16`（`47.7%`，`20×900` 与 `s2` 均 `50.0%`），全 7 英雄 `35.3%–65.9%` dec（`hero_controller` `43.8%` / 60 局 `36.1%`）。
- **Core/Full 双层边界与 P4 着色器漂移门禁（`URE-0043` / [`ADR-0143`](./docs/adr/0143-core-full-boundary-and-p4-shader-parity.md)）** — 取代 `ADR-0081`（`Proposed = 0`），新增零 Core 膨胀单向升级桥 `coreMaterialToMaterialOptions` / `promoteCoreMaterial`，实测 `naga-cli 31.0.1` 试点（`17.16 ms`，gzip `+61.6%`），落地 `auditShaderExtension` 并修复 WebGL2 `UNLIT_FRAGMENT_SHADER` `v_localY` 漂移（9 个生产扩展零错误）。
- **拆分 `@ure/renderer-core` 与隔离单示例契约（`URE-0042` / [`ADR-0142`](./docs/adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md)）** — 拆分 6 个声明式子路径（`contract`/`material`/`pipeline`/`session`/`procedural`/`experimental`），新增 `MaterialExtensionToken<T>` 与 `SkyConfig.extensions`，将 `feather` 与 `sky-backdrops` 隔离至 `/experimental`（发布包 `.d.ts` 零泄漏），迁移全仓包、工具、测试与 16 个 Vite 配置。

### 演进阶段总表

| 阶段                                      | 范围与交付                                                                                     | 状态      | 索引入口                                                                                                                                                            |
| :---------------------------------------- | :--------------------------------------------------------------------------------------------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M0–M7**                                 | 数学、ECS、物理、动画、地形、粒子、资产、音频与 WebGPU 原型底座                                | ✅ 已完成 | [`URE-TD-001`](./docs/architecture/URE-TD-001.md)                                                                                                                   |
| **VFX 1–3 & Phase 1–9**                   | RenderGraph、CSM、GTAO、SSR、TAA、SH GI、水体、自然生态、VFX、寻路与 HUD                       | ✅ 已完成 | [`ADR-0012`–`ADR-0028`](./docs/adr/INDEX.md)                                                                                                                        |
| **WebGPU 对等（R1–R40）**                 | 全应用双后端特性对等、启动回退、设备丢失恢复与可选硬件计时                                     | ✅ 已完成 | [`webgpu-progress.md`](./docs/architecture/webgpu-progress.md)                                                                                                      |
| **工程质量（URE-0001–14）**               | 生命周期与恢复加固、120 刚体 CPU 基线、首帧分段与独立交接重放                                  | 🔄 13/14  | [`URE-0014`](./docs/development/ure-0014-handover-replay.md)（`URE-0009` 待真机补齐）                                                                               |
| **Seven Graphics（P0–P11）**              | G001–G010 契约、Lab、P4–P7 核心与 IBL、P8–P10 Compute/BC7、P11 `@ure/graphics`                 | ✅ 已完成 | [`docs/graphics/README.md`](./docs/graphics/README.md) · [`P11`](./docs/graphics/P11-standalone-graphics-sdk.md)                                                    |
| **治理收敛与 Alpha（`ADR-0140`–`0141`）** | Tier 0 收敛、全绿 CI 基线、`@seven-engine/graphics@0.1.0-alpha`（`URE-0040`）                  | ✅ 已完成 | [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md) · [`URE-0040`](./docs/graphics/URE-0040-alpha-release.md)                                         |
| **Tier 1–2 与 M5（`URE-0041`–`0044`）**   | CI SwiftShader 冒烟、`renderer-core` 6 子路径、Core/Full 与着色器漂移门禁、Seven World M5 收敛 | ✅ 已完成 | [`ADR-0142`](./docs/adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md) · [`ADR-0143`](./docs/adr/0143-core-full-boundary-and-p4-shader-parity.md) |
| **性能、折射与 V9（`ADR-0144`–`0149`）**  | 预热、RenderQueue、单 Encoder/UBO、零分配视野与音频、光学折射扩展与谜团 V9                     | ✅ 已完成 | [`ADR-0144`](./docs/adr/0144-complete-async-pipeline-prewarm.md)–[`ADR-0149`](./docs/adr/0149-refraction-shader-extensions.md)                                      |
| **下一步 · 公开发布与真机矩阵**           | npm 2FA 发布（`@seven-engine/graphics@0.1.0-alpha`）、`URE-0009` 物理移动设备与第二款桌面 GPU  | 🔄 待推进 | [`engine-tasks.json`](./docs/development/engine-tasks.json) · [`device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md)                           |

---

<!-- ==================== ZONE 2: 稳定架构核心（低频更新） ==================== -->

## AI Ready 工程体系

Seven-Engine 将 **AI Ready** 确立为顶层工程原则，让人类工程师与 AI Coding Agent 均可在有界上下文内精准定位、修改并机器验证每一次迭代：

| 核心支柱                 | 设计不变量                                                                                           | 自动化门禁                                                |
| :----------------------- | :--------------------------------------------------------------------------------------------------- | :-------------------------------------------------------- |
| **有界上下文与单向 DAG** | 一文件一职责、扁平目录、强类型 `ModuleToken<T>` 注入与覆盖 22 个子包的严格单向依赖拓扑。             | `pnpm check:arch`（阻断循环依赖、深路径导入与超大文件）   |
| **契约先行与可替换性**   | 物理、渲染后端、音频、地形与图形公式均通过黑盒契约测试约束，内部实现替换不破坏上层调用方。           | `pnpm test` · `pnpm check:graphics` · `pnpm check:compat` |
| **无头确定性与多实例**   | 零全局可变单例；可注入 `Clock`、`SeededRandom`、`ManualFrameDriver`，非 GPU 逻辑在 Node 确定性重放。 | `tests/integration/engine-isolation.test.ts`              |
| **机读记忆与决策归档**   | 任务队列（`engine-tasks.json`）、交接日志、长期能力记忆与 ADR 体系固化所有设计意图与验收口径。       | `pnpm check:plan` · `node tools/engine-plan.mjs --next`   |
| **无上下文独立复验**     | 新会话仅凭仓库文档与脚本，即可在隔离副本中重放历史反例、验证修复并完成全量应用构建。                 | `pnpm check:clean` · `pnpm test:p7-hdr-ibl --replay ...`  |

---

## 实机效果展廊

> 以下均为 Seven-Engine 实时渲染的未修饰原生画面，在线交互体验请访问 **[ure-engine.pages.dev](https://ure-engine.pages.dev)**。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/atmosphere-sanctuary.png" alt="Sunlit Sanctuary：三级 CSM、体积光柱与投影贴花" width="100%" />
      <br />
      <strong>三级级联阴影 CSM × 体积光柱 God Rays × 深度投影贴花</strong><br />
      <sub>2×2 图集 CSM · 阴影耦合体积光束 · 局部雾体 · 符文/积水投影贴花</sub><br />
      <code>pnpm demo:atmosphere</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/gi-taa-gallery.png" alt="Cornell GI & TAA Gallery" width="100%" />
      <br />
      <strong>108 探针 L2 球谐 GI × 16× Halton TAA + CAS × 散景景深</strong><br />
      <sub>支持实时重烘的间接溢色 · 运动向量历史钳制 · Vogel 光学景深</sub><br />
      <code>pnpm demo:gi</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/vfx-foundry.png" alt="VFX Foundry" width="100%" />
      <br />
      <strong>可组合 <code>@ure/vfx</code> × SSS 次表面散射 × 3D 溶解 × 体积云</strong><br />
      <sub>奥术传送门 · HDR 分形电弧条带 · Curl-Noise 冰火粒子 · 射线步进云层</sub><br />
      <code>pnpm demo:vfx</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/nature-wind-meadow.png" alt="Wind & Meadow Sanctuary" width="100%" />
      <br />
      <strong>2 万株 GPU 交互草地（1 DC）× PBD 布料 × 三层级风动树木</strong><br />
      <sub><code>@ure/dynamics</code> 统一风场 · 零 GC 布料模拟 · 角色踏草交互弯曲</sub><br />
      <code>pnpm demo:nature</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-combat-hud.png" alt="高地竞技场战斗 HUD 与极坐标视野" width="100%" />
      <br />
      <strong>MOBA 高地战局 × 极坐标树林视野 × <code>@ure/nav</code> × 战斗 HUD</strong><br />
      <sub>四层高度混合地形 · 二分细化 POM · 双边 GTAO · A*/FlowField/RVO · WebAudio</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-blackhole.png" alt="广义相对论黑洞引力透镜" width="100%" />
      <br />
      <strong>史瓦西黑洞 × 引力透镜与物理奇点牵引</strong><br />
      <sub>测地线光线弯曲 · 光子环 · 多普勒吸积盘 · 真实物理引力场</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-showcase.png" alt="Hi-Z 时域屏幕空间反射" width="100%" />
      <br />
      <strong>Hi-Z 时域屏幕空间反射（SSR）× 保守最小深度金字塔</strong><br />
      <sub>粗糙度梯度反射 · 雨后湿石砖积水 · 4-Mip Hi-Z 实时诊断视图</sub><br />
      <code>pnpm demo:ssr</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-coastal.png" alt="Gerstner 海洋波浪与水下 Snell 窗口" width="100%" />
      <br />
      <strong>4 波 Gerstner 海洋 × 浅滩焦散 × 水下 Snell 光学窗口</strong><br />
      <sub>CPU/GPU 同源浮力采样 · 5 档浅水波涟漪 · Beer-Lambert 深度吸收</sub><br />
      <code>pnpm demo:fluid</code>
    </td>
  </tr>
</table>

---

## 快速上手

### 环境要求与全量校验

需安装 **Node.js `>= 22.0.0`**、**pnpm `>= 10.0.0`** 与支持 WebGL2/WebGPU 的现代浏览器。

```bash
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine
pnpm install

pnpm verify        # 架构检查 + 52 项图形契约 + TS Strict + ESLint + Prettier + 123 套 Vitest
pnpm check:plan    # 校验任务队列结构与交接文档一致性
pnpm check:clean   # 在隔离临时目录执行冻结锁文件安装、兼容测试与全量应用构建
```

### 路径 A：独立轻量化图形核（`23.2 KB` gzip，无需 `Engine`）

仅需独立双端 PBR 渲染、自动 WebGPU → WebGL2 回退与设备丢失恢复时，直接使用 `createCoreGraphicsSession`（`ADR-0090` / `ADR-0091`）：

```ts
import { createCoreGraphicsSession } from '@ure/renderer-core';
import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';

const session = await createCoreGraphicsSession({
  canvas,
  candidates: [webgpuCoreBackendCandidate(), webgl2CoreBackendCandidate()],
});

session.render(scene, camera);
session.dispose();
```

### 路径 B：完整模块化引擎（`Engine` + 强类型 `ModuleToken<T>` 注入）

按业务需要组合场景、物理、寻路与渲染模块：

```ts
import { Engine, LogLevel, ScheduledFrameDriver } from '@ure/core';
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
  .registerModule(new RendererModule());

await engine.start();
```

---

## 核心能力

- **双后端渲染与 Seven Graphics 内核（`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`）**：并行提供 **Core Profile**（轻量 PBR、`.hdr` 立方体多次散射 IBL、阴影、实例化）与 **Full Profile**（RenderGraph、2×2 CSM、接触阴影、半分辨率 GTAO、Hi-Z 时域 SSR、16× Halton TAA + CAS、3D L2 球谐 GI、32 光源 UBO、双 3D LUT、散景景深、体积光雾/云层、深度投影贴花、光学折射与黑洞引力透镜）。
- **自然生态与流体动力学（`@ure/terrain` / `@ure/water` / `@ure/dynamics` / `@ure/vfx` / `@ure/particles`）**：分块 LOD 地形、四层高度混合、三平面悬崖、二分细化 POM 与 2.5D 极坐标树林视野；4 波 Gerstner 海浪、浮力采样、焦散与 5 档涉水涟漪；统一风场、零 GC PBD 布料、2 万株 GPU 交互草地与三层级风动树木；可组合多轨 VFX 与 SoA 元素粒子。
- **物理、寻路、动画、ECS 与空间音频（`@ure/ecs` / `@ure/physics` / `@ure/nav` / `@ure/animation` / `@ure/assets` / `@ure/audio`）**：连续内存稀疏集 ECS；可插拔固定步长刚体物理、零分配空间哈希、球-盒连续扫掠、高度场碰撞体与奇点引力场；零 GC A*/FlowField/RVO 寻路避障；CPU/GPU 双路骨骼蒙皮与状态机；glTF/GLB/KTX2/`.hdr` 引用计数缓存；HRTF `WebAudioBackend` 与无头 Mock 对等契约。
- **全尺寸设备自适应与高可靠恢复**：全管线基于 `ViewportMetrics`（逻辑尺寸、受控 DPR、安全区、横竖屏）与 4 档 `QualityProfile`，内置 WebGL 上下文与 WebGPU 设备丢失自动恢复机制。

---

## 系统架构与包地图

全部 **22** 个 `@ure/*` 子包严格遵循单向依赖 DAG，由 [`tools/check-architecture.mjs`](./tools/check-architecture.mjs) 自动守卫，禁止跨包深路径导入：

```mermaid
flowchart TB
  subgraph L5["Layer 5 · 应用、对照实验室与官网"]
    APPS["apps/the-seven-world · playground · 10 个示例（含 studio-compare Lab 与 sun）· site/"]
    GSDK["@ure/graphics（独立 JS/TS 图形库 · 5 份单文件产物）"]
  end

  subgraph L4["Layer 4 · 引擎业务子系统（彼此零耦合）"]
    direction LR
    SIM["@ure/ecs · @ure/scene · @ure/camera · @ure/input"]
    PHYS["@ure/physics · @ure/nav · @ure/animation · @ure/particles"]
    WORLD["@ure/terrain · @ure/water · @ure/dynamics · @ure/assets · @ure/audio · @ure/debug"]
    RCORE["@ure/renderer-core"]
    VFX["@ure/vfx"]
  end

  subgraph L2["Layer 2 · 可插拔图形后端"]
    direction LR
    GL2["@ure/renderer-webgl2（Core + Full）"]
    WGPU["@ure/renderer-webgpu（Core + Full）"]
  end

  subgraph L3["Layer 3 · 核心底座（零外部运行时依赖）"]
    direction LR
    CORE["@ure/core"]
    GEO["@ure/geometry"]
    MATH["@ure/math"]
  end

  APPS --> SIM & PHYS & WORLD & RCORE & VFX & GL2 & WGPU
  GSDK --> CORE & MATH & GEO & RCORE & GL2 & WGPU
  SIM & PHYS --> CORE & MATH
  WORLD --> CORE & MATH & GEO
  RCORE --> CORE & MATH & GEO
  VFX --> CORE & MATH & GEO & RCORE
  GL2 & WGPU --> CORE & RCORE
  GEO --> MATH
```

<details>
<summary><strong>22 个 Monorepo 子包职责表（点击展开）</strong></summary>

| Package                | 路径                                                     | 允许依赖的内部包                                                                           | 核心职责                                                                       |
| :--------------------- | :------------------------------------------------------- | :----------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| `@ure/math`            | [`packages/math`](./packages/math)                       | `[]`                                                                                       | 右手 Y-Up 列主序矩阵、四元数、射线、视锥体与色彩数学                           |
| `@ure/core`            | [`packages/core`](./packages/core)                       | `[]`                                                                                       | `Engine` 生命周期、`ModuleToken<T>` 注入、时钟、`EventBus`、对象池与 Worker 池 |
| `@ure/geometry`        | [`packages/geometry`](./packages/geometry)               | `@ure/math`                                                                                | 后端无关网格数据、顶点属性布局、程序化几何体与包围体                           |
| `@ure/ecs`             | [`packages/ecs`](./packages/ecs)                         | `@ure/math`, `@ure/core`                                                                   | 轻量连续内存稀疏集 ECS（`Entity` / `Component` / `Query` / `System`）          |
| `@ure/scene`           | [`packages/scene`](./packages/scene)                     | `@ure/math`, `@ure/core`                                                                   | 场景树层级变换传播、可见性继承与局部包围体                                     |
| `@ure/camera`          | [`packages/camera`](./packages/camera)                   | `@ure/math`, `@ure/core`                                                                   | 透视/正交相机、视锥体提取、射线拾取与控制器                                    |
| `@ure/input`           | [`packages/input`](./packages/input)                     | `@ure/math`, `@ure/core`                                                                   | 键鼠/触控帧级确定性快照与 MOBA/RTS 战术语义路由                                |
| `@ure/physics`         | [`packages/physics`](./packages/physics)                 | `@ure/math`, `@ure/core`                                                                   | 可插拔物理管线、高度场碰撞体、触发器事件与奇点力场                             |
| `@ure/nav`             | [`packages/nav`](./packages/nav)                         | `@ure/math`, `@ure/core`                                                                   | 零 GC 导航网格、A* 视线拉直、FlowField 流场与 RVO 局部避障                     |
| `@ure/animation`       | [`packages/animation`](./packages/animation)             | `@ure/math`, `@ure/core`                                                                   | 骨骼双路蒙皮、CrossFade 混合、平面双骨 IK 与动画状态机 FSM                     |
| `@ure/terrain`         | [`packages/terrain`](./packages/terrain)                 | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | Heightmap 查询、分块 LOD、编辑版本失效与 2.5D 极坐标树林通视场                 |
| `@ure/water`           | [`packages/water`](./packages/water)                     | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | 4 波 Gerstner 波形、浮力采样、5 档交互涟漪场与岸线烘焙                         |
| `@ure/dynamics`        | [`packages/dynamics`](./packages/dynamics)               | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | 统一风场、零 GC PBD 布料、2 万株 GPU 交互草地与三层级风动树木                  |
| `@ure/particles`       | [`packages/particles`](./packages/particles)             | `@ure/math`, `@ure/core`                                                                   | 零 GC SoA 粒子、Curl-Noise 湍流、速度拉伸、双混合侵蚀与 HDR 条带               |
| `@ure/audio`           | [`packages/audio`](./packages/audio)                     | `@ure/math`, `@ure/core`                                                                   | 可插拔空间音频（`WebAudioBackend` HRTF + 程序化合成器 / 无头 Mock）            |
| `@ure/debug`           | [`packages/debug`](./packages/debug)                     | `@ure/math`, `@ure/core`                                                                   | 线框/包围盒/碰撞体/射线调试叠加与实时帧剖析器                                  |
| `@ure/assets`          | [`packages/assets`](./packages/assets)                   | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | 异步引用计数缓存、glTF 2.0/GLB、KTX2 与 Radiance `.hdr`（RGBE）编解码          |
| `@ure/renderer-core`   | [`packages/renderer-core`](./packages/renderer-core)     | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | `CoreRenderer`、`GraphicsSession`、IBL 烘焙器、RenderGraph、材质、UBO 与 LUT   |
| `@ure/vfx`             | [`packages/vfx`](./packages/vfx)                         | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/renderer-core`                            | 可组合多轨 VFX 子系统（传送门、电弧光束、冲击波与元素配方）                    |
| `@ure/renderer-webgl2` | [`packages/renderer-webgl2`](./packages/renderer-webgl2) | `@ure/core`, `@ure/renderer-core`                                                          | WebGL2 Core + Full 后端（多次散射 IBL、CSM、GTAO、SSR、TAA、水体与上下文恢复） |
| `@ure/renderer-webgpu` | [`packages/renderer-webgpu`](./packages/renderer-webgpu) | `@ure/core`, `@ure/renderer-core`                                                          | WebGPU Core + Full 后端（Compute IBL、BC7/ASTC、半分辨率粒子、设备恢复）       |
| `@ure/graphics`        | [`packages/graphics`](./packages/graphics)               | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/camera`, `@ure/assets`, `@ure/renderer-*` | 独立零依赖 JS/TS 轻量化图形库（5 子路径按需 Tree-Shake 与零构建单文件产物）    |

</details>

---

<!-- ==================== ZONE 3: 追加式演示列表与外链索引中心 ==================== -->

## 演示与验证门禁

所有应用默认运行 WebGL2，地址追加 `?backend=webgpu` 可请求 WebGPU（初始化失败自动回退 WebGL2），追加 `&gpuTiming=1` 可启用硬件通道计时。

### 交互演示与在线预览

| 启动命令                 | 场景名称             | 核心展示内容                                                                                                       | 在线预览                                                                           |
| :----------------------- | :------------------- | :----------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| `pnpm game:seven-world`  | **The Seven World**  | 《第七世界》MOBA：GLB 英雄/兵线/建筑、河道瀑布、MOBA 语义输入与双端恢复                                            | [ure-seven-world.pages.dev](https://ure-seven-world.pages.dev)                     |
| `pnpm demo:arena`        | **Elevation Arena**  | 四层地形、POM、GTAO、32 光源夜景 LUT、`@ure/nav`、树林视野、黑洞与战斗 HUD                                         | [ure-elevation-arena.pages.dev](https://ure-elevation-arena.pages.dev)             |
| `pnpm demo:atmosphere`   | **Sunlit Sanctuary** | 三级 CSM、接触阴影、体积光柱 God Rays、局部雾体与深度投影贴花                                                      | [ure-atmosphere-showcase.pages.dev](https://ure-atmosphere-showcase.pages.dev)     |
| `pnpm demo:gi`           | **Cornell GI & TAA** | 108 探针 L2 球谐 GI（实时重烘）、16× Halton TAA + CAS、运动向量与景深散景                                          | [ure-gi-taa-showcase.pages.dev](https://ure-gi-taa-showcase.pages.dev)             |
| `pnpm demo:vfx`          | **VFX Foundry**      | 奥术传送门、HDR 电弧条带、SSS 次表面散射、3D 溶解、全息投影与体积云                                                | [ure-vfx-showcase.pages.dev](https://ure-vfx-showcase.pages.dev)                   |
| `pnpm demo:sun`          | **Heliosphere Sol**  | 3D 磁力日珥拱桥、贴法线对流粒子、半分辨率烟雾通道与移动端 60 FPS 触控适配                                          | [ure-vfx-showcase.pages.dev/sun.html](https://ure-vfx-showcase.pages.dev/sun.html) |
| `pnpm demo:nature`       | **Wind & Meadow**    | 2 万株 GPU 交互草地（1 DC）、零 GC PBD 布料与三层级风动树木                                                        | [ure-nature-showcase.pages.dev](https://ure-nature-showcase.pages.dev)             |
| `pnpm demo:ssr`          | **SSR Showcase**     | Hi-Z 时域 SSR、粗糙度金属梯度、湿石砖积水与 4-Mip Hi-Z 诊断视图                                                    | [ure-ssr-showcase.pages.dev](https://ure-ssr-showcase.pages.dev)                   |
| `pnpm demo:fluid`        | **Fluid Ocean**      | 4 波 Gerstner 海浪、焦散、点击交互涟漪与水下 Snell 窗口                                                            | [ure-fluid-ocean.pages.dev](https://ure-fluid-ocean.pages.dev)                     |
| `pnpm playground`        | **URE Playground**   | 全系统沙盒 + `/dimensions.html`（2D/2.5D/3D 维度实验室）+ `/parity.html`                                           | [ure-playground.pages.dev](https://ure-playground.pages.dev)                       |
| `pnpm demo:lab`          | **P2 Graphics Lab**  | 四路同步对照：CPU Float64 · Three.js r180 · Seven WebGL2 · Seven WebGPU                                            | 本地（`studio-compare`）                                                           |
| `pnpm demo:ride`         | **Pelican Ride**     | 程序化海天背景、平面双骨 IK 与纸面湿颜料合成                                                                       | 本地（`pelican-ride`）                                                             |
| `pnpm demo:ibl`          | **IBL Probe**        | 解析 IBL 对照展台与能力缺口诊断面板                                                                                | 本地（`ibl-probe`）                                                                |
| `pnpm demo:feather-bird` | **Feather Bird**     | 84 骨骼程序化蜂鸟、羽毛着色、空间音频、实时线稿 Reveal 与双后端移植（原作 Theo Tillberg · Codevember 2026 Day 12） | [ure-feather-bird.pages.dev](https://ure-feather-bird.pages.dev)                   |

### 自动化验证与性能回归

```bash
pnpm verify             # 全量门禁：架构 + 60 项图形契约 + TS Strict + ESLint + Prettier + 229 套 Vitest（702 用例）
pnpm check:graphics     # 在 Node 中重放 G001–G010 及 P2–P11 全部图形契约
pnpm check:graphics-pack # 干净房间 tarball 安装、Node ESM 6 子路径与双模式严格类型校验
pnpm check:plan         # 校验任务队列、ADR 状态与索引、应用分级及治理规则
pnpm bench              # Vitest 性能微基准（数学、ECS、120 刚体物理、通视场、粒子）
pnpm test:p11-graphics-sdk --replay docs/graphics/evidence/P11-graphics-sdk-nvidia.json   # 重放已归档真机 GPU 证据
```

---

## 文档与 ADR 索引

README 仅维护分类导航入口，完整细目由对应专题文档持续维护：

| 分类               | 权威入口                                                                                                                                                                                                                                             |
| :----------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AI 协作规范**    | [`AGENTS.md`](./AGENTS.md) · [迭代手册](./docs/development/agent-iteration.md) · [任务队列（`engine-tasks.json`）](./docs/development/engine-tasks.json) · [历史交接流水](./docs/development/changelog-handoff.md)                                   |
| **治理与硬件覆盖** | [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md) · [ADR 索引（`INDEX.md`）](./docs/adr/INDEX.md) · [应用分级（`app-tiers.json`）](./docs/development/app-tiers.json) · [硬件覆盖矩阵](./docs/development/device-coverage-matrix.md) |
| **Seven Graphics** | [研发路线与边界](./docs/graphics/README.md) · [当前交接（`HANDOFF.md`）](./docs/graphics/HANDOFF.md) · [5 分钟上手](./docs/api/graphics-quickstart.md) · [`CHANGELOG.md`](./CHANGELOG.md)                                                            |
| **总体架构与计划** | [`URE-TD-001` 总体架构](./docs/architecture/URE-TD-001.md) · [`URE-PLAN-001`](./docs/architecture/URE-PLAN-001.md) · [`URE-MEMO-001`](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)                                           |
| **公共 API 文档**  | [`docs/api/`](./docs/api)（24 份模块与特性指南，含 [`graphics-quickstart.md`](./docs/api/graphics-quickstart.md)）                                                                                                                                   |
| **性能实测档案**   | [`docs/performance/`](./docs/performance)（微基准、120 刚体 CPU 档案与首帧数据集）                                                                                                                                                                   |

全部 `143` 篇编号 ADR 的生命周期索引（`Accepted` / `Proposed` / `Deprecated` / `Superseded by ADR-XXXX`）由脚本自动生成，详见 [`docs/adr/INDEX.md`](./docs/adr/INDEX.md)。

---

## 贡献与协议

提交修改前请阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 与 [`AGENTS.md`](./AGENTS.md)，并确保 `pnpm verify` 与 `pnpm check:plan` 零错误通过：

- **不可破坏的不变量**：右手 Y-Up、列主序 `Float32Array`、零全局可变单例、TypeScript Strict（禁止 `any` / `@ts-ignore`）、禁止跨包深路径导入。
- **ADR 治理**：变更核心模块边界、公共契约或后端语义须新增 `docs/adr/NNNN-*.md` 并使用标准 `- **Status:**` 头部（运行 `node tools/check-adrs.mjs --write-index`）。
- **应用反哺海关**：严禁将单应用特例结构塞入核心包（如 `@ure/renderer-core`）；详见 [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md)。

本项目基于 [Apache License, Version 2.0](./LICENSE) 开源（附 [`NOTICE`](./NOTICE)）。

---

<div align="center">
  <sub>基于 TypeScript 从零构建 · WebGL2 / WebGPU · <strong>Seven-Engine (URE)</strong></sub>
</div>
