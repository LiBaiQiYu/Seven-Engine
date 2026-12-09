# `@ure/animation`

Universal Realtime Engine 自研低耦合骨骼动画系统（URE-TD-001 §13，ADR-0007）。

## 职责与边界

- **核心能力**：`Bone` / `Skeleton` / `SkeletonInstance`、`KeyframeTrack`（glTF 2.0 `STEP` / `LINEAR` / `CUBICSPLINE`）、`AnimationClip`、`AnimationPose` 姿态混合、`AnimationPlayer`（多轨道平滑 CrossFade / 叠加混合 / 循环模式）、零分配 `CpuSkinner`（`ISkinner`）及 `AnimationSystem` / `AnimationModule`（`ANIMATION_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math` 与 `@ure/core`，零 DOM/WebGL2/Scene/Renderer/Assets 依赖，可在 Node 环境下 100% 确定性无头运行。
- **GPU 蒙皮互操作**：`SkeletonInstance.skinMatrices` 直接输出连续列主序 `Float32Array(jointCount * 16)`，可直接传递给 `@ure/renderer-core` / `@ure/renderer-webgl2` 执行 GPU 硬件蒙皮与实时动态阴影。
