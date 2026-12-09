# `@ure/camera`

Universal Realtime Engine 多尺寸自适应相机与控制器系统（遵守 [URE-TD-001 §8](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 禁止直接耦合 DOM、Scene 或 Renderer。

## 公共能力

- 相机：`PerspectiveCamera`、`OrthographicCamera`（自动消费 `ViewportMetrics`，支持正交 `'fixed-height' | 'fixed-width' | 'contain'` 多尺寸适配、双裁剪深度、视锥提取、`screenToRay`、`worldToScreen`）
- 控制器（与相机本体严格分离）：`OrbitCameraController`、`FlyCameraController`、`FollowCameraController`、`OrthographicCameraController`
