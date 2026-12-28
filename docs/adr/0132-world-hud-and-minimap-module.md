# ADR-0132: 无头世界空间血条飘字与战争迷雾小地图模块

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0027](./0027-navigation-world-hud-and-web-audio-backend.md)、[ADR-0120](./0120-graphics-capability-layering.md)

## 背景

`apps/examples/elevation-arena` 已证明透明 Canvas2D 叠加层非常适合承载高频血条、延迟扣血残影与伤害飘字（避免 DOM 每帧重排），但相关逻辑此前耦合在单个示例内部（且直接使用 `HTMLCanvasElement` / `PerspectiveCamera`）；同时缺少可复用的战术小地图投影、迷雾栅格化与相机视锥地面梯形框工具。

## 决策

1. **严格零 DOM 依赖契约**（`packages/graphics/src/world-hud.ts`、`minimap.ts`）
   - 定义极简结构化 `HudCanvas2DContext` 接口，不引用 `window`、`document` 或 `HTMLCanvasElement`，100% 可在 Node/Vitest 下通过伪造上下文进行黑盒验证。
   - 仅从 `@ure/graphics/advanced` 导出，保持轻量 Core `@ure/graphics` 零膨胀（符合 ADR-0120 分层）。
2. **`WorldHudController` & `drawWorldHudToCanvas2D`**（`world-hud.ts`）
   - 固定容量环形对象池管理飘字（默认 64，零每帧对象 churn）。
   - 按实体 `id` 维护白色延迟扣血残影（自动清理已消失实体）。
   - `projectBars` / `projectFloatingTexts` 基于 `viewProjection: Matrix4` 与 `ViewportMetrics` 完成背后/屏幕外剔除、战争迷雾显隐（`visible === false`）与由远到近深度排序（`depth` 降序）。
   - `drawWorldHudToCanvas2D` 按 `effectiveDpr` 渲染分段刻度血条、延迟残影、副条（蓝条/冷却）、等级徽章与描边飘字。
3. **小地图与战争迷雾辅助**（`minimap.ts`）
   - `worldToMinimap` / `minimapToWorld` 提供精确可逆的世界 XZ ↔ 小地图像素双射。
   - `projectCameraFrustumFootprint` 反投影视锥四角射线并与地面 `y = groundY` 求交，输出实时相机视框梯形（对近地平线掠射角安全钳制）。
   - `rasterizeMinimapFog` 将 `0/1/2`（未探索/已探索/可见）栅格批量编码为 `Uint8Array` RGBA8 缓冲。
   - `drawMinimapToCanvas2D` 统一绘制背景、迷雾裁剪后的圆形/方形/菱形标记、视锥梯形与边框。

## 验证

- `packages/graphics/tests/world-hud-and-minimap.contract.test.ts`：投影与背后/迷雾剔除、延迟扣血残影衰减与清理、飘字环形池生命周期、深度排序、Canvas2D 绘图调用序列、小地图往返双射、视锥地面梯形与迷雾 RGBA8 栅格化。
