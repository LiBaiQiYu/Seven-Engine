# ADR-0007：自研低耦合骨骼动画系统 `@ure/animation` 与双路蒙皮架构

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** URE-TD-001 §13（Animation System）、§23（M4 Physics & Animation）、ADR-0001、ADR-0003、ADR-0004

---

## 1. 背景与问题

M4 要求在完成内置物理系统后，交付一套通用、独立、可测试的骨骼动画系统：

- 核心能力：`Bone`、`Skeleton`、`Skinning`、`Keyframe Animation`、`Animation Clip`、`Animation Player`、`Animation Blending`。
- 格式标准：对齐 glTF 2.0（`skins`、`JOINTS_0` / `WEIGHTS_0`、`inverseBindMatrices`、`animations` 及 `STEP` / `LINEAR` / `CUBICSPLINE` 插值）。
- 架构约束：动画系统严禁耦合游戏业务、Scene Graph、Renderer 具体实现或 DOM/WebGL2；必须面向移动端高性能运行并预留未来 StateMachine、BlendTree、IK、RootMotion 与 GPU/Worker 扩展边界。

---

## 2. 架构决策

### 2.1 包位置与依赖白名单

- 新增独立包 `@ure/animation`（路径 `packages/animation`）。
- 允许内部依赖仅限 **`[@ure/math, @ure/core]`**（零外部运行时依赖、零平台类型引用）。
- 跨系统数据流保持零直接耦合：
  - `@ure/assets` 解析 glTF 2.0 / GLB 骨骼与动画原始数据（`GltfSkinAsset`、`GltfAnimationClipAsset`），不依赖 `@ure/animation`。
  - `@ure/renderer-core` / `@ure/renderer-webgl2` 仅消费扁平 `jointMatrices: Float32Array | null`（`jointCount * 16` 列主序矩阵数组），不依赖 `@ure/animation`。
  - 应用层通过极薄 Adapter 将 `GltfAsset` 装配为 `Skeleton` + `AnimationClip`，并将 `SkeletonInstance.skinMatrices` 传入渲染提交项。

### 2.2 面向数据的热路径与零分配布局

1. **共享模板 vs 实例分离**：
   - `Skeleton` 不可变，保存拓扑排序后的骨骼定义（父节点必在子节点之前，保证单次线性遍历完成世界矩阵传播）、绑定姿态 TRS 与 `inverseBindMatrices`。
   - `SkeletonInstance` 持有实例级 `AnimationPose`、世界矩阵缓冲与连续 `skinMatrices: Float32Array(jointCount * 16)`（满足 `skinMatrix[i] = worldMatrix[i] * inverseBindMatrix[i]`），热路径更新零临时对象分配。
2. **局部通道掩码与姿态混合 (`AnimationPose`)**：
   - 连续存储 `translations (3n)`、`rotations (4n)`、`scales (3n)` 与 `boneMask (Uint8Array)`；混合时仅对存在通道的骨骼执行平移/缩放线性插值与最短路径四元数 `slerp`，未覆盖骨骼自动回落至绑定姿态或下层姿态。
3. **glTF 2.0 全插值模式 (`STEP` / `LINEAR` / `CUBICSPLINE`)**：
   - 支持立方 Hermite 样条切线插值（`[inTangent, value, outTangent]`）与规范化四元数输出，配合关键帧游标缓存实现近 $O(1)$ 顺序采样与二分查找随机跳转。
4. **可插拔与未来扩展契约**：
   - 通过 `IAnimationPoseSource`、`ISkinner`、`IAnimationSystem` 与 `ANIMATION_TOKEN` 解耦模块实现；未来 StateMachine、BlendTree、IK 或 Root Motion 仅需实现 `IAnimationPoseSource` 即可无缝接入。

### 2.3 CPU + GPU 双路蒙皮策略

1. **CPU 蒙皮 (`CpuSkinner` in `@ure/animation`)**：
   - 直接对扁平 TypedArray 顶点缓冲执行零分配 4 权重线性混合蒙皮（LBS），同时变换位置与法线并计算动态包围盒；用于无头 Node 确定性测试、超大规模骨骼回退及后续 CPU 拾取/碰撞体挂点。
2. **WebGL2 GPU 硬件蒙皮 (`@ure/geometry` + `@ure/renderer-core` + `@ure/renderer-webgl2`)**：
   - `MeshPrimitive` 新增可选 `skinning: { joints: Uint16Array; weights: Float32Array }`；非蒙皮静态网格维持紧凑 32-byte 顶点布局，零额外带宽。
   - 蒙皮网格自动上传辅助 VBO 至规范顶点属性槽位 `location 5 (JOINTS_0)` 与 `location 6 (WEIGHTS_0)`（见 `VERTEX_ATTRIBUTE_LOCATIONS`）。
   - `SHARED_VERTEX_SHADER` 与 `SHADOW_DEPTH_VERTEX_SHADER` 均支持 `u_skinningEnabled` + `u_jointMatrices[48]`（`MAX_GPU_SKIN_JOINTS = 48`，占 192 个 `vec4` 槽位，严格低于 WebGL2 最低规格 `MAX_VERTEX_UNIFORM_VECTORS = 256`，保证移动端全兼容且蒙皮角色可投射实时动态 PCF 阴影）。

---

## 3. 影响与取舍

- **优点**：完全零耦合、移动端安全（48 骨骼上限满足绝大多数实时角色模型且零 CPU 顶点拷贝）、同时具备 CPU 蒙皮无头精确验证与 GPU 蒙皮实时阴影渲染。
- **边界**：骨骼数超过 48 的高模角色在首期通过 `CpuSkinner` 支撑；基于浮点纹理的无限骨骼 GPU 蒙皮与 BlendTree/IK 留待后续阶段按 `ISkinner`/`IAnimationPoseSource` 契约无破坏扩展。
