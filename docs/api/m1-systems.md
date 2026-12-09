# M1 核心渲染与子系统 API 概览

> 规范依据：[URE-TD-001 §7–§10, §15, §17, §22](../architecture/URE-TD-001.md)、[ADR-0004](../adr/0004-m1-rendering-and-subsystem-boundaries.md)

---

## 1. 包拓扑与零互依边界

M1 共交付 7 个低耦合包与 1 个响应式浏览器验证场，同级 Layer 4 系统互不直接引用：

- **`@ure/geometry`**（依赖：`@ure/math`）：`Mesh`、`MeshPrimitive`、`createInterleavedVertexBuffer`、`createPlaneGeometry`、`createSpriteQuadGeometry`、`createBoxGeometry`、`createSphereGeometry`、`createCylinderGeometry`、`createConeGeometry`、`createCapsuleGeometry`。
- **`@ure/scene`**（依赖：`@ure/math`、`@ure/core`）：`Scene`、`SceneNode`、`RenderableDescriptor`、`SCENE_TOKEN`、`SceneModule`。
- **`@ure/camera`**（依赖：`@ure/math`、`@ure/core`）：`PerspectiveCamera`（含竖屏 `horizontal-min` 自适应 FOV）、`OrthographicCamera`（含 `fixed-height`/`fixed-width`/`contain` 模式）、`OrbitCameraController`、`FlyCameraController`、`FollowCameraController`、`OrthographicCameraController`。
- **`@ure/input`**（依赖：`@ure/math`、`@ure/core`）：`InputManager`（键鼠/触控/双指捏合手势 + 不可变 `InputSnapshot`）、`ActionMap`、`bindDomInput`、`INPUT_TOKEN`、`InputModule`。
- **`@ure/assets`**（依赖：`@ure/math`、`@ure/core`、`@ure/geometry`）：`parseGlb`、`parseGltfJson`、`buildGlbFromMesh`、`AssetManager`（并发去重 + 引用计数缓存 + 失败恢复）、`ASSETS_TOKEN`、`AssetsModule`。
- **`@ure/renderer-core`**（依赖：`@ure/math`、`@ure/core`、`@ure/geometry`）：`IRenderBackend`、`RENDER_BACKEND_TOKEN`、`Material`、`RenderQueue`、`OpaqueRenderPass`、`TransparentRenderPass`、`ForwardRenderer`（含 Context Lost 自动资源重建）、`MockRenderBackend`、`RENDERER_TOKEN`、`RendererModule`。
- **`@ure/renderer-webgl2`**（依赖：`@ure/core`、`@ure/renderer-core`）：`WebGL2Backend`、`WebGL2BackendModule`（GLSL ES 3.00 内置着色器、VAO/VBO/IBO/Texture/Framebuffer 生命周期管理、冗余 GL 状态缓存、能力上报与上下文丢失恢复）。
- **`apps/playground`**：零 UI 框架依赖的 Vite 响应式 WebGL2 验证场（`pnpm playground` 启动开发服，`pnpm playground:build` 生产构建）。
