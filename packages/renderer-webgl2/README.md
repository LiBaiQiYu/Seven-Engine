# `@ure/renderer-webgl2`

Universal Realtime Engine WebGL2 图形后端实现（Layer 2 Backend Layer，遵守 [URE-TD-001 §9.2, §20.1](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/core', '@ure/renderer-core']`
- 通过 `RENDER_BACKEND_TOKEN` 向引擎注入 `IRenderBackend` 实现；未来新增 `@ure/renderer-webgpu` 时可直接替换而无需改动上层。

## 公共能力

- `WebGL2Backend`：Buffer、VAO、GLSL ES 3.00 Shader/Program、Uniform 缓存、Texture、Framebuffer、冗余 GL 状态缓存与全资源生命周期释放
- 能力上报：向 `CapabilityRegistry` 注册 `'webgl2'` 特性与硬件上限
- 稳定性：原生处理 `webglcontextlost` / `webglcontextrestored` 事件并联动上层重建 GPU 资源
- 引擎接入：`WebGL2BackendModule`
