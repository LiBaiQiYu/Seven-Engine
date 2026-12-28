# ADR-0091 · Seven Graphics 轻量化核心渲染路径（必需资源与可选通道分离）

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** `@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 与核心包 tree-shaking 声明
- **关联** [ADR-0004](0004-m1-rendering-and-subsystem-boundaries.md)、[ADR-0081](0081-graphics-contracts.md)、[ADR-0090](0090-standalone-graphics-entry.md)、[P5 独立图形入口](../graphics/P5-standalone-entry.md)

## Context

P5（[ADR-0090](0090-standalone-graphics-entry.md)）已使静物脱离完整 `Engine` 生命周期运行，但固定最小 PBR 立方体基线（Vite 6.4.6 / ES2022 / esbuild / gzip-9）暴露出三项结构性成本：

1. **包体与模块渗漏**：Seven Full WebGL2 最小立方体为 `479,776 B`（gzip `129,652 B`），WebGPU 为 `349,407 B`（gzip `109,385 B`），两者均静态携带 22 类无关专项模块（地形、水体、海洋、瀑布、奇点、Kerr 环面、黑洞、纸面、草地、风动树、贴花、SSR、GTAO、TAA、DOF、体积雾、传送门、全息、溶解、条带、粒子、海天）。
2. **冷启动着色器编译冗余**：全量 `WebGL2Backend.initialize()` 一次性同步编译 38 个着色器程序；最小 PBR 场景实际仅需 1–3 个核心程序。
3. **缺少 tree-shaking 声明**：`@ure/math`、`@ure/core`、`@ure/geometry`、`@ure/camera`、`@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 未声明 `"sideEffects": false`，阻碍打包器从包根聚合导出中剔除未使用的专项通道。

## Decision

在严守既有依赖 DAG、零破坏全量路径（`ForwardRenderer` / `WebGL2Backend` / `WebGPUBackend` / 全部 13 个应用）的前提下，增设并行的**轻量化核心渲染路径（Core Profile）**：

1. **声明 `"sideEffects": false`**：在 7 个无副作用基础与渲染包（`math`、`core`、`geometry`、`camera`、`renderer-core`、`renderer-webgl2`、`renderer-webgpu`）中启用标准 ESM tree-shaking。
2. **`@ure/renderer-core` 最小渲染核心**：
   - 新增 `CoreRenderer` 与 `createCoreGraphicsSession`（及 `CoreGraphicsSession`），复用与 `GraphicsSession` 相同的 `GraphicsBackendAdapter` / `GraphicsBackendCandidate` / 恢复与释放契约，但仅包含必需的 **4 个核心通道**（单图方向光阴影、不透明、透明、基础线性 HDR 色调映射/sRGB 后处理）与最小资源跟踪器（Mesh / Texture / ShadowMap / SceneTarget），不导入地形、水体、贴花、天空、粒子、扭曲、折射、CSM、TAA、SSR、GTAO、体积雾、光照探针与程序化材质包。
3. **`@ure/renderer-webgl2` 核心 PBR 后端（`WebGL2CoreBackend`）**：
   - 新增 `WebGL2CoreBackend`、`createWebGL2CoreGraphicsBackend` 与 `webgl2CoreBackendCandidate`，实现 `IRenderBackend` 核心子集。
   - **按需延迟编译（Lazy Program Compilation）**：仅在首次实际使用时编译 `ure.core.pbr`、`ure.core.unlit`、`ure.core.shadow`、`ure.core.post`（共至多 4 个核心程序，最小 PBR 立方体仅编译 1 个），严格复用 G001–G009 已验证的 GGX / Schlick / Height-Correlated Smith / glTF 2.0 `fDiel` / IEC sRGB / Reinhard / ACES 数学公式。
   - 不支持的可选能力在 `CapabilityRegistry` 中显式声明为 `profile: 'core'`（沿用 ADR-0081）。
4. **`@ure/renderer-webgpu` 核心 PBR 后端（`WebGPUCoreBackend`）与共享设备会话**：
   - 抽出无后端耦合的 `openWebGpuDevice`（`browser-device.ts`），供全量 `openWebGpuSession` 与轻量 `openWebGPUCoreGraphicsBackend` 共用设备申请、错误作用域与恢复逻辑。
   - 新增 `WebGPUCoreBackend`、`openWebGPUCoreGraphicsBackend` 与 `webgpuCoreBackendCandidate`，仅包含核心 WGSL PBR/Unlit、单图阴影与基础 HDR 后处理管线，零引入地形、水体、天空、奇点、后处理特效 WGSL。

## Consequences

- **收益**：最小 PBR 立方体与静物入口不再打包任何地形/水体/奇点/特效专项模块，包体、冷启动编译程序数与峰值 GPU 资源显著下降，同时保持与全量双后端及 P5 静物的 `0/255` 像素一致。
- **零破坏**：既有 `ForwardRenderer`、`GraphicsSession`、`WebGL2Backend`、`WebGPUBackend`、`openWebGpuSession`、`RendererModule` 与全部 13 个应用行为不变。
- **边界**：需要地形、水体、天空、CSM、SSR、GTAO、TAA、体积雾、贴花或粒子特效的应用继续使用全量 `GraphicsSession` / `Engine` 路径；后续 P7（HDR IBL / BRDF LUT / 多次散射补偿）将在核心与全量路径同步接入。
