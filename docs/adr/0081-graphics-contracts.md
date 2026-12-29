# ADR-0081 · 分离图形算法契约、着色器编译与硬件执行

- **Status:** Superseded by ADR-0143
- **Date:** 2026-12-16
- **范围** Seven Graphics 研发与验证方式。首个试验为 [G001](../graphics/G001-ggx.md)，不改变当前生产 API 或默认画面。
- **关联** [ADR-0003](0003-ai-native-low-coupling-and-responsive-architecture.md)、[ADR-0004](0004-m1-rendering-and-subsystem-boundaries.md)、[ADR-0006](0006-m2-pbr-shadows-and-postprocess-architecture.md)、[ADR-0029](0029-webgpu-parity-lab.md)、[ADR-0143](0143-core-full-boundary-and-p4-shader-parity.md)、[长期计划](../architecture/URE-PLAN-001.md)

## Context

现有 WebGL2 和 WebGPU 通过 [IRenderBackend](../../packages/renderer-core/src/render-backend.ts) 接收绘制命令。两端可独立优化，也有重复的数学公式。GGX 样例说明两个实现可以同时偏离同一个标准。另一个问题是最小 PBR 构建里出现了地形、水体和奇点相关模块。统一公式、减少构建依赖和统一 GPU 指令分别需要不同的手段。

## Decision

建议按以下边界开展实验，先用现有包验证，不预建新包。

| 职责           | 共享内容                                                   | 可以因目标而变化的内容                             |
| -------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| 数学与物理语义 | 算法版本、单位、坐标、参数域、异常条件、参考输出、允许误差 | 近似策略显式声明，单独验证                         |
| 编译与资源布局 | 数据含义、资源读写、阶段、必需能力、变体键                 | 语言、编译器、对齐、绑定、目标代码和宿主写入器     |
| 执行           | 通道依赖、资源所有权、可用性与失败行为                     | WebGL2 状态和程序、WebGPU 管线与命令、未来原生适配 |
| 验证           | 独立参考、固定输入、反例与回退条件                         | 各精度档的误差预算和设备性能基线                   |

例如法线矩阵语义相同。[WebGL2 上传](../../packages/renderer-webgl2/src/gl-uniforms.ts) 的普通 mat3 uniform 接收 9 个连续的 float，[WebGPU uniform 写入](../../packages/renderer-webgpu/src/mesh-uniforms.ts) 的 mat3x3f 每列按 16 字节跨距排列。用非对称矩阵及下一字段的哨兵值检查转置、覆盖和对齐错误。

固定材质优先评估构建时生成与按需加载，动态材质按实际编辑需求保留节点组合或原生代码。浏览器仍要完成设备相关的管线编译。能力不足时采用经过独立验证的替代方案，或返回明确的不支持原因。例如需要工作组同步的算法不能在 WebGL2 上直接删去同步操作。

### P0 设计复核 · 2026-12-16

[职责、版本与回退细则](../graphics/P0-boundaries.md) 将上述分层应用到 [G001 v1](../graphics/G001-ggx.contract.json)。现有 `IRenderBackend` 已有提交与生命周期边界。G001 无需扩展令牌、统一绑定编号或向核心暴露编译器。保留 [ADR-0066](0066-webgpu-playground-and-device-recovery.md) 和 [ADR-0067](0067-webgpu-world-and-app-recovery.md) 的启动回退与运行中恢复语义。实验额外记录请求后端与实际后端，回退数据只归实际路径。

暂不决定通用 IR、编译器和独立包形态。纯标量实验无法覆盖纹理布局和工作组同步。跨过这些用例后再评估共享范围。P0 的工具检查通过不改变本提案状态。

## Alternatives Considered

- **手写 GLSL 和 WGSL** 是当前基准，适合专项优化。重复公式需要共用性质测试，防止参数漂移。
- **Three.js TSL** 参考其节点组合和目标代码生成。运行时场景依赖、变体缓存及工具体积需要测量。Three.js 只作示例和参考，不进入核心渲染实现。
- **WGSL + [Naga](https://github.com/gfx-rs/wgpu/tree/trunk/naga)** 与 **[Slang](https://github.com/shader-slang/slang)** 是候选。按具体版本验证 GLSL ES 3.00 兼容性、采样器、精度、坐标与绑定。尚未选型。
- **SPIR-V 与 [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross)** 可在原生需求明确后评估。浏览器 WebGPU 需要 WGSL。Vulkan、Metal 或 D3D12 还需原生宿主、窗口、资源和同步，可比较 [Dawn](https://dawn.googlesource.com/dawn/) 或 [wgpu](https://github.com/gfx-rs/wgpu) 与专用后端的成本。
- 自研完整 Shader IR 暂缓。已有工具无法覆盖的需求先保留最小反例，再决定是否自研。

## Consequences

**收益**是在不改变数学约定时允许更换代码生成工具与硬件实现。**代价**是需要维护独立参考、设备矩阵和多版本样本。AI 可以生成或优化候选，评价标准要独立复核，不能用候选实现自行生成唯一预期值。

**评审与迁移**按 [路线](../graphics/README.md) 先验证纯数学 GGX、带纹理与 uniform 的 PBR、依赖同步的计算任务。对比数值误差、资源布局、冷启动、构建大小、GPU 耗时和修改成本。保留编译失败记录和实际设备信息。加入核心依赖、修改后端接口或切换默认行为前另做兼容评审。

**回退**保留现有手写路径和输入样本。候选失败时切回已验证路径，保持实验和失败记录可运行。若旧路径本身存在数学偏差，在能力说明中保留限制。
