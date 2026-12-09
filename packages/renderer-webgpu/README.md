# `@ure/renderer-webgpu`

Universal Realtime Engine (URE) 的 **WebGPU 图形后端原型**（M7 可行性验证，遵循 [URE-TD-001 §20.1](../../docs/architecture/URE-TD-001.md) 与 [ADR-0011](../../docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)）。

## 核心职责

- 实现 `@ure/renderer-core` 的 `IRenderBackend` 契约并通过 `RENDER_BACKEND_TOKEN` 注入，实现与 `@ure/renderer-webgl2` 的**零业务代码改动互换**。
- 原生采用 WebGPU `zero-to-one` 裁剪深度约定（[ADR-0001](../../docs/adr/0001-math-conventions.md)）。
- 内置 WGSL 着色器源码（PBR、Shadow Depth、Debug Lines）与严格最小 WebGPU 接口契约，零第三方运行时依赖。
- 提供浏览器运行时探测 `probeWebGPUSupport()` 与无头确定性契约测试。
