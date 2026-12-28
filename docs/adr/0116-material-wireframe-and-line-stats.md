# ADR-0116：材质线框开关（`Material.wireframe`）、线网格工具与线图元统计（`GAP-R04` / `GAP-Q02`）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**：[ADR-0111](./0111-custom-render-pass-and-dual-scene-reveal.md)、[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)

## 背景

此前 `createWireframeIndices` 仅存在于 `@ure/geometry` 中，未接入 `Material` / `ForwardRenderer`；需要线框渲染时调用方必须手工创建并维护另一套 `topology: 'lines'` 网格。同时 `FrameRenderStats` 不统计线图元段数，导致线稿模式下显示 `triangles = 0` 而无法观测真实线段提交量。

## 决策

1. **`@ure/geometry`（`packages/geometry/src/wireframe.ts`）**：新增 `createWireframeMesh(mesh, id?)`（去重边索引，保留顶点属性、蒙皮权重与包围盒）与 `countMeshLineSegments(mesh)`（统计 `lines` / `line-strip` 段数）。
2. **`@ure/renderer-core`（零后端侵入）**：
   - `Material` / `MaterialOptions` / `buildClonedMaterialOptions` 新增 `wireframe: boolean`（默认 `false`）。
   - `FrameRenderStats` 新增 `lines: number`（随 `createEmptyFrameStats` 初始化、`resetPerFrameStats` 清零），在 `OpaqueRenderPass` / `TransparentRenderPass` / `SceneOverlayRenderPass` / `DebugRenderPass` 中累计真实线段数。
   - `RendererResourceTracker` 新增懒缓存 `getWireframeMesh(handle)` 与 `getMeshLineCount(id)`；当 `material.wireframe` 为 `true` 时，透明替换提交句柄为去重 `'lines'` 线网格，自动支持静态/蒙皮网格、自定义顶点流、裁剪平面、4× MSAA 与上下文/设备丢失恢复，且在 `destroyMesh(id)` 时级联释放缓存线网格。

## 影响与验证

- WebGL2、WebGPU 与 `MockRenderBackend` 零改动即获得一致的 `Material.wireframe` 能力。
- 新增 `packages/renderer-core/tests/wireframe-and-stats.contract.test.ts` 验证线框转换、蒙皮保留、`stats.lines` 累计、`Material.clone()` 保留与级联销毁。
- 注：WebGPU / 多数 WebGL2 硬件的原生线段宽度仍为 1px；若后续需要屏幕空间加粗线可独立新增后处理/几何扩边 Pass。
