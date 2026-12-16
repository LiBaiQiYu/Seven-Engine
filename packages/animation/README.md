# `@ure/animation`

Universal Realtime Engine 自研低耦合骨骼动画系统（URE-TD-001 §13，ADR-0007）。

## 职责与边界

- **核心能力**：`Bone` / `Skeleton` / `SkeletonInstance`、`KeyframeTrack`（glTF 2.0 `STEP` / `LINEAR` / `CUBICSPLINE`）、`AnimationClip`、`AnimationPose` 姿态混合、`AnimationPlayer`（多轨道平滑 CrossFade / 叠加混合 / 循环模式）、零分配 `CpuSkinner`（`ISkinner`）及 `AnimationSystem` / `AnimationModule`（`ANIMATION_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math` 与 `@ure/core`，零 DOM/WebGL2/Scene/Renderer/Assets 依赖，可在 Node 环境下 100% 确定性无头运行。
- **GPU 蒙皮互操作**：`SkeletonInstance.skinMatrices` 直接输出连续列主序 `Float32Array(jointCount * 16)`，可直接传递给 `@ure/renderer-core` / `@ure/renderer-webgl2` 执行 GPU 硬件蒙皮与实时动态阴影。

## 平面双骨逆向运动学

从包根导入 `TwoBoneIK2D`。每条链持有一个实例，在每次求解后读取关节点和实际末端坐标。结果沿用输入坐标系和长度单位。

```ts
import { TwoBoneIK2D } from '@ure/animation';

const chain = new TwoBoneIK2D(5, 5);
const reached = chain.solve(2, 1, 2, 7, 1);
// reached 为 true，关节点 (6, 4)，末端 (2, 7)。
```

骨长必须为正且总长有限。最后一个参数取 `1` 时关节偏向 `(dy, -dx)`，取 `-1` 时偏向相反方向，其中 `(dx, dy)` 从根指向目标。两点重合时以正 X 轴为参考方向。求解过程不创建临时对象。

目标在可达区间内时返回 `true`。目标过近或过远时返回 `false`，并将末端投影到可达边界。非法输入或数值溢出也返回 `false`，保留原结果。始终通过 `jointX`、`jointY`、`endX`、`endY` 读取实际姿态。详见 [ADR-0075](../../docs/adr/0075-planar-two-bone-ik.md)。
