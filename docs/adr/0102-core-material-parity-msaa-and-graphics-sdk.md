# ADR-0102: Core 渲染路径对齐（材质/MSAA）与 `@ure/graphics` 门面补齐

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0091](./0091-lightweight-core-graphics-path.md)、[ADR-0096](./0096-standalone-graphics-library-package.md)、[ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md)

## 决策

全部新增参数保持向后兼容与可 Tree-Shake（默认 `msaaSamples: 1`、`alphaToCoverage: false`、`uvScale: [1, 1]`）：

1. **`CoreMaterial` / `CoreRenderer` 与双端 Core Backend 对齐**：
   - `CoreMaterial` 新增 `doubleSided`、`uvScale`、`uvOffset`、`polygonOffsetFactor`、`polygonOffsetUnits`、`alphaToCoverage`、`clone()`。
   - `CorePostProcessConfig` 新增 `msaaSamples?: 1 | 4`，`CoreRenderer.ensureSceneTarget` 按 `(w, h, sampleCount)` 键控并自动重建；`WebGL2CoreBackend` 复用 `resolveGlFramebuffer` 与 `POLYGON_OFFSET_FILL` / `SAMPLE_ALPHA_TO_COVERAGE`；`WebGPUCoreBackend` 复用 `msaaColorView` / `resolveTarget`、`multisample`、`depthBias`。
   - Core 双端顶点着色器增加 `uvTransform`（`scale + offset`）。
2. **`@ure/graphics` 门面增强**：
   - 补齐 `OrthographicCamera` 与新增几何构建器（`createRoundedBox`、`createTorus`、`createTube`、`createCone`、`createCapsule`、`createLathe`、`createLoft`、`extrudeShape2D`、`mergeMeshes`、`buildMeshBVH`/`intersectMeshBVH`、曲线采样）重导出。
   - `SevenGraphics` 补齐 `destroyMesh`、`destroyTexture`、`destroyCubemap`、`updateMeshVertices`、`updateTexture`、`setMsaa`、`createGroup` 及 `SceneGroup` 层级渲染展开。
   - `MeshObject` 支持可选父子层级 `add()` / `remove()`；`OrbitController` 补齐右键/Shift 平移、移动端双指捏合缩放与阻尼惯性；`parseColor` 支持常用 CSS 颜色名、`rgb()`/`rgba()` 与 `hsl()`/`hsla()`。
