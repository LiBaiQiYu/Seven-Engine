# ADR-0108: GPU 蒙皮骨骼上限提升至 128（WebGL2 统一缓冲 + WebGPU 统一缓冲）

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联**：[ADR-0007](./0007-animation-architecture-and-skinning-pipeline.md)、[ADR-0104](./0104-compute-particles-and-instanced-emissive.md)、[ADR-0107](./0107-feather-material-and-custom-vertex-streams.md)

## 背景

移植 codevember-2026 `12/Feather`（全程序化羽毛蜂鸟）需要保留参考工程的 84 根骨骼：
身体/头/颈/翼骨之外，每根飞羽与尾羽都有独立骨，才能逐羽做折叠、展开、扇尾与次级运动。
引擎原有 GPU 蒙皮上限为 `MAX_GPU_SKIN_JOINTS = 48`，不足以容纳 84 骨；且原 WebGL2 实现通过
`uniform mat4 u_jointMatrices[48]` 上传（3 KiB），直接扩到 128 会达到 8 KiB，超过移动端
`MAX_VERTEX_UNIFORM_VECTORS` 的 WebGL2 最低保证（256 个 vec4）下的安全余量。

## 决策

1. **统一常量 `MAX_GPU_SKIN_JOINTS = 128`**（`packages/renderer-core/src/handles.ts`）
   - 128 × 64 B = 8 KiB 蒙皮调色板，足以覆盖参考工程 84 骨并留出扩展余量。
   - 每顶点仍为 4 骨骼索引 + 4 权重，顶点格式不变。
2. **WebGL2 改用专用 `SkinPalette` std140 UBO**
   - 新增 `packages/renderer-webgl2/src/gl-skinning-ubo.ts`：
     - `SKINNING_UBO_CHUNK` 定义 `layout(std140) uniform SkinPalette { mat4 u_jointMatrices[MAX_SKIN_JOINTS]; }`；
     - UBO 绑定在绑定点 `1`（`LightsBlock` 使用 `0`）；
     - 每个上下文复用一块 8 KiB 缓冲，逐次绘制只上传实际骨骼数对应的矩阵切片；
     - 首次使用时按程序惰性绑定块索引（`uniformBlockBinding`），上下文丢失时只清引用，`dispose` 时删除缓冲。
   - 所有使用蒙皮的标准/地形/羽毛/深度/阴影/折射/扭曲着色器均移除 `uniform mat4 u_jointMatrices[]`，改为拼接 `SKINNING_UBO_CHUNK`（`shaders.ts`、`postprocess-shaders.ts`、`feather-vertex-shader.ts`）。
   - `uploadSkinningUniforms()` 只设置 `u_skinningEnabled`，并在启用时调用 `uploadSkinningPalette()`。
   - `WebGL2Backend` 在上下文丢失时调用 `invalidateSkinningUbo()`，在 `dispose()` 中调用 `disposeSkinningUbo()`。
3. **WebGPU 沿用统一缓冲调色板**
   - `VertexStreams.bindSkin` 已按 `MAX_GPU_SKIN_JOINTS * 64` 分配/上传 `ure.joints` 统一缓冲，并带零尾清理；只需常量从 48 提升到 128。
   - `wgsl-vertex.ts` 的 `palette: array<mat4x4f, ${MAX_GPU_SKIN_JOINTS}>` 与 WebGL2 保持一致，8 KiB 远低于 WebGPU 统一缓冲绑定大小下限（64 KiB）。
4. **既有契约与兼容性**
   - 所有 shader/管线的顶点属性位置、材质、命令与上传格式不变；非蒙皮路径不分配 UBO。
   - `Material.shadingModel: 'feather'` 的顶点形变与阴影仍先于蒙皮执行，逐羽骨（84 骨）可在双后端使用。

## 影响与验证

- WebGL2 上下文每个上下文新增 1 个 UBO 缓冲（仅首次蒙皮绘制时创建）；现有测试中缓冲计数由 12 更新为 13（`webgl2-backend.contract.test.ts`）。
- 全量单元/契约测试、`tsc -b`、ESLint、`check:arch`、`check:graphics` 通过；真实浏览器分别验证 WebGL2 与 WebGPU 启动。
- `@ure/example-feather-bird` 已按参考工程 84 骨逐羽移植；初版（羽毛 + 硬部件）为 84 骨 / 约 244k 三角形 / 21 draws；2026-12-23 完整场景（实时 Reveal + 着色器扩展 + 空间音频 + 新后处理/阴影）开场收口实测约 `329,190 tris / 26 draws`，双后端真实浏览器验证了静立、展翼、理羽、鸣叫、调色、hop/flee、`H` 头部剖切、投食吞咽与空间音频，无 console error。
- 后续：种子捕食、跳跃与起飞等行为层已全部落地（`ForageLayer / HopLayer / FleeLayer` 等）；如未来骨骼继续增长，可沿用 128 上限或评估 StorageBuffer（WebGPU）/ 纹理调色板（WebGL2）。完整收口说明见[示例 README](../../apps/examples/feather-bird/README.md)，双后端/图形库缺口见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)。
