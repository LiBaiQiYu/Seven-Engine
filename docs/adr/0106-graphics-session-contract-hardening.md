# ADR-0106: NUC13 压力样本驱动的 `GraphicsSession` 契约加固

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联**：[ADR-0090](./0090-standalone-graphics-entry.md)、[ADR-0091](./0091-lightweight-core-graphics-path.md)、[ADR-0099](./0099-alpha-mask-shadows-transparent-instancing-srgb-and-bvh.md)、[ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md)、[ADR-0104](./0104-compute-particles-and-instanced-emissive.md)

## 背景

`@ure/example-nuc13-explorer` 使用独立 `createGraphicsSession` 路径承载 335+ 网格、320 个实例、4× MSAA、4K 动态阴影、WebGPU Compute IBL 与持续交互动画。在这个真实压力样本上暴露了六类契约缺口：

1. `createGraphicsSession({ quality, environment })` 在构造时无条件把 `quality` 配置写回调用方的显式 `environment`（例如调用方要求 2048 阴影与关闭 FXAA，最终静默变成 4096 阴影与开启 FXAA）。
2. Compute IBL、GPU 设备获取和计时能力没有后端无关的会话入口，示例必须 `instanceof WebGPUBackend` 并直接调用具体后端包。
3. 剔除依赖调用方手动提供包围体；实例化批次没有包围体字段；Core 路径用 `localBounds`、Full 路径用 `worldBounds`，未提供时静默全量提交。
4. `InstancedMeshBatch` 把 `material`、`version`、`castShadow`、`emissiveData` 声明为 `readonly`，但实例化淡出/高亮与动画更新要求每帧可变，调用方被迫使用类型断言。
5. `GraphicsSession` 没有暴露内部 `renderScale` 与自适应分辨率接口；核心包已有 `DynamicResolutionController` 却无法接入会话。
6. 会话没有场景级拾取接口；应用只能自己维护 BVH、世界变换和实例矩阵。

## 决策

全部新增 API 均为向后兼容的可选字段/方法；仅当调用方显式传入 `environment` 时改变旧的覆盖行为。

1. **`quality` 与 `environment` 优先级**
   - `CreateGraphicsSessionOptions.environment` 与 `CreateCoreGraphicsSessionOptions.environment` 为权威配置：传入时不再套用 `quality` profile 对阴影/后期/SSR/体积雾等字段的覆盖。
   - 未传 `environment` 时保持旧行为：使用默认环境并按 `quality` profile 适配。
   - 需要再次应用质量档位时显式调用 `GraphicsSession.setQuality()`。

2. **后端无关的环境烘焙**
   - 新增 `EnvironmentBakeOptions` / `EnvironmentBakeResult` 与 `GraphicsBackendAdapter.bakeEnvironment?()`。
   - `GraphicsSession.bakeEnvironment(source, options)` 优先调用适配器实现；缺失时回退到 `@ure/renderer-core` 的 CPU LKG 烘焙。烘焙成功后统一上传预过滤 cubemap、BRDF LUT 并绑定到会话环境，返回可复用的 `GraphicsBakedEnvironment`。
   - `openWebGPUGraphicsBackend` 在内部使用 `bakeHdrEnvironmentAuto`（Compute 优先 + CPU 回滚）；`createWebGL2GraphicsBackend` 使用 CPU LKG。

3. **自动裁剪与实例包围体**
   - `RendererResourceTracker`（Full 路径）与 `CoreRenderer`（Core 路径）在上传网格时保留本地 AABB；`RenderSubmissionItem` 同时接受 `localBounds` 与 `worldBounds`，未提供时由渲染器自动推导世界包围体并参与视锥裁剪。
   - `InstancedMeshBatch` 新增可选 `worldBounds`；未提供时渲染器用 `computeInstancedMeshBounds()` 从网格本地 AABB 与每个实例矩阵聚合世界 AABB，并按 `version` + 数据引用缓存结果。
   - 网格顶点被 `updateMeshVertices` 修改后，自动裁剪依赖的 CPU 边界/源网格失效，避免使用过期包围体。
   - Core 参考实现与 Full 路径都支持自动本地包围体；Core 仍然只接受 `localBounds` 覆盖（与既有契约一致），Full 额外接受 `worldBounds`。

4. **`InstancedMeshBatch` 可变字段**
   - `material`、`castShadow`、`emissiveData`、`version` 改为非 `readonly`；`mesh`、`instanceData`、`instanceCount`、`id` 保持只读。
   - 新增纯函数 `computeInstancedMeshBounds()`（零分配）。

5. **自适应分辨率接入**
   - `GraphicsSession` 新增 `renderScale`、`setRenderScale(scale | null)`、`enableAdaptiveResolution(options?)`、`disableAdaptiveResolution()`、`sampleFrameTime(ms)` 与 `adaptiveResolutionEnabled`。
   - `CreateGraphicsSessionOptions.adaptiveResolution` 可在创建时启用；自适应边界会被限制在 `QualityProfile.minRenderScale..maxRenderScale` 内。
   - 内部使用 `@ure/core` 的 `DynamicResolutionController`；渲染缩放变化时同步 viewport 与后端 surface 尺寸。

6. **场景级拾取**
   - 新增 `ScenePicker`、`ScenePickInput`、`ScenePickHit` 与 `ForwardRenderer.pick()` / `GraphicsSession.pick()`。
   - BVH 由 `RendererResourceTracker` 按网格/图元懒构建并缓存；支持普通提交与 `InstancedMeshBatch`，返回命中网格、材质、图元/三角形索引、距离、实例索引与批次 id；支持复用调用方提供的 `ScenePickHit`，拾取路径不产生临时矩阵/射线/向量分配。

7. **NUC13 示例同步**
   - 显式 `?backend=webgpu` 只保留 WebGPU 候选，不再静默回退；WebGPU 候选启用 `gpuTiming`。
   - 示例使用 `session.bakeEnvironment()`、`session.pick()`、`adaptiveResolution` 与 `session.sampleFrameTime()`，移除对 `WebGPUBackend` 具体类的依赖与手写 DPR 调节循环，移除对 `InstancedMeshBatch` 的类型断言；IBL 失败有明确捕获与 UI 状态。

## 影响与验证

- 新增 `packages/renderer-core/tests/nuc13-hardening.test.ts` 覆盖环境优先级、自适应分辨率、适配器烘焙、常规/实例拾取、自动网格与实例裁剪。
- 现有渲染、会话与 NUC13 无头测试保持通过。
- 对显式传入 `environment` 的现有调用方，质量档位不再隐式覆盖自定义阴影/后期字段，需要在需要时显式调用 `setQuality()`。
