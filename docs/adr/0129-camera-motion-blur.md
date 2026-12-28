# ADR-0129: 深度重投影相机运动模糊

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0021](./0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)、[ADR-0122](./0122-postprocess-agx-neutral-grading-and-physical-dof.md)、[URE-MEMO-001 §3.2](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)

## 背景

`URE-MEMO-001 §3.2` 将 Motion Blur 列为后处理缺口。TAA 已有逐像素深度重投影速度（仅用于历史帧回投），
但后处理不能消费相机运动速度生成线性 HDR 运动模糊；且配置中没有快门/采样数开关。

## 决策

1. **公共配置与数学工具**（`packages/renderer-core/src/motion-blur.ts`、`handles.ts`）
   - `PostProcessConfig` 新增 `motionBlur?: number`（快门强度 `[0,1]`，默认 `0` 关闭）与
     `motionBlurSamples?: number`（`2..16`，默认 `8`）。
   - `resolveMotionBlurStrength` / `resolveMotionBlurSamples` 做确定性归一化；`MAX_MOTION_BLUR_UV_VELOCITY = 0.12`
     限制屏幕速度防止切镜时过度涂抹。
   - `invertMat4ToArray(src, out)` 纯 Float32 列主序 4×4 逆矩阵（奇异矩阵返回 `false` 且不写 `out`），
     供两后端逐帧复用，不引入额外依赖。
2. **跨帧相机历史**（`frame-camera-prep.ts`、`render-backend.ts`、`render-pass.ts`、`renderer.ts`）
   - `FrameCameraShadowPrep` 维护两张 `Matrix4` 乒乓历史，记录**未抖动**的上一帧 `viewProjectionMatrix`。
   - `ResolvedFrameCamera` / `RenderPassContext` 输出 `previousViewProjectionMatrix` 与 `hasPreviousCamera`；
     第一帧无历史时不产生模糊。
   - `PostProcessTaaInput` 增加同名字段；`PostProcessRenderPass` 在 `motionBlur > 0.001` 时即使 TAA/DOF 关闭也会
     构造 `taa` 输入（无 TAA 状态更新影响），并将历史传给后端。
3. **WebGL2 实现**（`gl-motion-blur-shaders.ts`、`gl-motion-blur-pass.ts`、`gl-program-specs.ts`、`gl-postprocess.ts`）
   - 新增内置程序 `ure.motion-blur`（全屏顶点 + `MOTION_BLUR_FRAGMENT_SHADER`），由懒编译表统一管理
     （内置程序表含 `bloomDownsampleProgram` 后共 42 项）。
   - 片元重构：`min(depth, 1.0) -> NDC z (2d-1) -> invViewProjection -> world -> prevViewProjection -> prevUv`
     （天空/远平面像素按 `depth = 1.0` 参与重投影，消除硬轮廓光晕）；沿确定性 Interleaved Gradient Noise (IGN)
     抖动分层采样 `((i + ign) / N - 0.5) * shutter` 做最多 16 次线性 HDR 平均，抑制 8 采样条带/重影。
   - `GlMotionBlurPass` 新增 `release(gl)`，并在 `motionBlur <= 0.0001` 或无深度缓冲时立即释放全分辨率 HDR 目标
     （与 WebGPU 生命周期对齐）。渲染位于 DOF 之后、Bloom 之前。
4. **WebGPU 实现**（`motion-blur-pass.ts`、`wgsl-post.ts`、`post-pass.ts`、`post-prewarm.ts`）
   - `WGSL_POST` 新增独立 `MotionData` uniform（binding 8，144 字节：invVP、prevVP、params）与
     `fs_motion_blur` 入口（同样使用 `min(depth, 1.0)` 远平面重投影与 IGN 分层抖动采样）；不改变既有的
     112-float `Settings` 布局，避免破坏现有后处理/灯光测试断言。
   - `WebGpuMotionBlurPass` 管理目标纹理、motion uniform 缓冲、pipeline 与绑定组缓存（source/depth/target
     视图身份变化时重建）；`PostPass` 在 TAA/DOF 之后、Bloom 之前调用，计入 pass 统计并在关闭/销毁时释放目标。
   - `PostPass.prewarm` 委托 `prewarmPostPass`（`post-prewarm.ts`）并发的预编译基础后处理、Bloom 金字塔与
     `fs_motion_blur` 管线。

## 后果

- 正面：双后端获得一致的相机运动模糊；默认关闭且零额外目标/管线；启用后只增加 1 个全屏 pass 与 1 张 HDR 目标；
  历史缓冲不依赖 TAA；Naga/WGSL 结构与现有绑定布局兼容。
- 限制：这是**相机重投影**运动模糊，不含逐物体运动向量（动态物体表面用相机速度近似）；高速旋转/切镜依赖
  0.12 速度钳制；与 TAA 同时启用时分别维护各自历史，当前顺序为 TAA 后应用运动模糊。

## 验证

- `packages/renderer-core/tests/motion-blur.contract.test.ts`：参数归一化、4×4 逆矩阵往返、奇异拒绝、
  首帧无历史/后续帧未抖动前帧矩阵、仅开启运动模糊时 TAA 输入贯穿两帧历史。
- `packages/renderer-webgl2/tests/motion-blur.contract.test.ts`：uniform 上传（逆矩阵/前帧矩阵/快门/采样/
  速度上限）、目标复用/resize、关闭立即释放目标、奇异相机短路、IGN 抖动与无远平面硬裁切契约、销毁零泄漏。
- `packages/renderer-webgpu/tests/motion-blur.contract.test.ts`：异步预热 `fs_motion_blur`、绑定 `[0,1,6,8]`、
  36-float motion 数据、目标复用/resize、释放与 `PostPass` 预热集成、IGN 抖动与无远平面硬裁切契约。
- 浏览器 WebGL2/WebGPU 临时检查页（`bloomLevels=3` + `motionBlur=0.8`）双后端渲染、读回与截图通过；
  无 console error。
