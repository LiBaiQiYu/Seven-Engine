# `@ure/debug`

Universal Realtime Engine 低开销调试可视化、帧性能剖析与场景测试工具包（URE-TD-001 §18，ADR-0010）。

## 职责与边界

- **核心能力**：零 GC 3D 调试线框收集器 `DebugDrawBuffer`（AABB / OBB / Sphere / Capsule / Frustum / Ray / Contact / Axes）、120 帧环形性能剖析器 `FrameProfiler`（FPS / P95 / 子系统耗时 / 显存估算）、自动化场景体检工具 `auditSceneSnapshot`，以及 `DebugModule`（`DEBUG_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math` 与 `@ure/core`，严禁成为任何核心系统的前置依赖，零 Renderer / Physics / DOM 耦合。
