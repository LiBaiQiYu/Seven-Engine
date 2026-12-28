# ADR-0098: 纹理各向异性过滤、材质深度偏移与 `@ure/geometry` 基础建模工具集

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md)、[ADR-0091](./0091-lightweight-core-graphics-path.md)、[ADR-0092](./0092-hdr-cubemap-ibl-and-multiscatter.md)

## 背景

在将纯程序化工业硬表面展示（Intel NUC 13 Extreme 交互式拆解）移植至 Seven Engine 双后端（WebGL2 + WebGPU）的过程中，暴露出两类高复用、平台无关的通用底座缺口：

1. **渲染层最小缺口**：
   - `EXT_texture_filter_anisotropic` 虽已被 WebGL2 能力探测识别，但双后端采样器均未实际启用，导致细密冲孔网板、条码贴图等高频纹理在斜视角下糊化闪烁。
   - 普通网格材质契约缺少可选 `polygonOffsetFactor` / `polygonOffsetUnits`，贴面标识、铭牌与紧贴薄壳的内框容易出现深度竞争（z-fighting）与亚像素穿模闪烁。
2. **几何层最小缺口**：
   - `@ure/geometry` 缺少基础法线重算、矩阵变换烘焙（含负行列式镜像时自动翻转三角形绕序与逆转置法线，避免双后端固定 `CCW` 背面剔除与阴影 pass 翻面）、网格合并、通用射线-三角形求交，以及圆角盒、圆环、无万向节扭转扫掠管、带孔二维轮廓挤出（含倒角）等高复用硬表面原语。
   - 本次刻意**不引入** CSG 布尔、NURBS、SVG 路径解析或 LOD 简化等重型 CAD 能力，保持零第三方依赖与 `"sideEffects": false` 完整可 Tree-Shake 特性。

## 决策

1. **可选纹理各向异性过滤（`TextureDesc.maxAnisotropy?: number`）**
   - 在 `@ure/renderer-core` 的 `TextureDesc` 增加可选 `maxAnisotropy`（默认未指定即保持原行为，确保既有视觉 parity 基线零回归）。
   - WebGL2 仅在显式请求 `maxAnisotropy > 1` 且上下文支持 `EXT_texture_filter_anisotropic`（含厂商前缀）时写入 `TEXTURE_MAX_ANISOTROPY_EXT`（钳制到硬件上限）。
   - WebGPU 仅在三线性过滤启用（`minFilter === 'linear'`、`magFilter === 'linear'`、`mipmapFilter === 'linear'`）且 `maxAnisotropy > 1` 时向 `device.createSampler` 传入钳制至 `[1, 16]` 的整数 `maxAnisotropy`，严格满足 WebGPU 校验规范。

2. **可选材质深度偏移（`polygonOffsetFactor` / `polygonOffsetUnits`）**
   - 在 `@ure/renderer-core` 的 `RenderPipelineState`、`MaterialOptions` 与 `Material` 中新增可选 `polygonOffsetFactor` 与 `polygonOffsetUnits`（默认 `0`），同步纳入 `pipelineStatesEqual`。
   - WebGL2 在 `applyPipelineState` 中按非零条件开关 `gl.POLYGON_OFFSET_FILL` 并调用 `gl.polygonOffset(factor, units)`；不影响 Shadow Pass 自有的偏移设置（Pass 结束时重置 `activePipelineState`）。
   - WebGPU 在 `MeshPipelines` 中将 `(factor, units)` 纳入管线缓存键，并仅在 `topology === 'triangle-list'` 且非零时向 `depthStencil` 写入 `depthBias: Math.round(units)` 与 `depthBiasSlopeScale: factor`。

3. **`@ure/geometry` 扩展（零外部依赖、单文件 ≤ 320 行、可 Tree-Shake）**
   - `mesh-ops.ts`：`computeVertexNormals`、`transformVertexBuffer`（逆转置法线 + `det < 0` 自动翻转绕序）、`mergeMeshPrimitives`、`mergeMeshes`、`intersectMeshRay`（Möller–Trumbore）。
   - `primitives-advanced.ts`：`createRoundedBoxGeometry`、`createTorusGeometry`、`createTubeGeometry`（平行传输标架扫掠）。
   - `earcut.ts` + `extrude-shape.ts`：纯 TypeScript 轻量带孔多边形耳切三角剖分与带可选倒角的 2D 轮廓挤出 `extrudeShape2D`。

## 后果

- **收益**：斜视细密网板与铭牌锐度显著提升，薄壁内框与贴纸彻底消除 z-fighting；镜像模型在构建期一次性修正为正行列式右手 `CCW` 数据，主 Pass 与 Shadow Pass 零运行时开销、双端 100% 一致；全部新增模块按需摇树，不增加既有 Core Profile 包体。
- **权衡**：`polygonOffset` 在 WebGPU 上受 `depthBias` 整型语义约束，微小小数 `units` 按 `Math.round` 取整，细微调整优先通过 `polygonOffsetFactor`（slope scale）完成；`earcut` 针对常规二维平面轮廓与孔洞设计，不处理自交多边形。
