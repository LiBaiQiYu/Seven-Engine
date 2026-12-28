# ADR-0130: GPU 实例化骨骼动画纹理蒙皮（Bone-Palette VAT）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0007](./0007-animation-architecture-and-skinning-pipeline.md)、[ADR-0026](./0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)、[ADR-0108](./0108-gpu-skinning-128-joints.md)

## 背景

MOBA / RTS / ARPG 场景往往同屏存在 60–120+ 个带骨骼动画的小兵、野怪或士兵。引擎此前已有：

- 静态/风动网格的 GPU 实例化（`InstancedMeshBatch`）；
- 单角色的 128 骨 GPU 蒙皮（`SkinPalette`）。

但二者无法组合，动画单位群只能逐单位提交独立 draw 与独立骨骼调色板上传，限制了兵线与团战规模。

## 决策

1. **无头骨骼 VAT 烘焙器**（`packages/animation/src/vat-baker.ts`，零 DOM / GPU 依赖）
   - `bakeBoneAnimationVat(skeleton, clips, { fps?, maxBones? })` 按固定帧率（默认 30 Hz）将一组 `AnimationClip` 采样到单张紧凑 `rgba16f` 纹理数据（`Uint16Array`）：
     - 纹理宽度 = `boneCount × 3`（每根骨骼的仿射 4×4 蒙皮矩阵压缩为 3 行 `vec4`，省去恒等第 4 行 `[0, 0, 0, 1]`）；
     - 纹理高度 = 所有片段总帧数；返回 `clips: ReadonlyMap<string, VatClipRange>` 供运行时按片段查表。
   - 提供纯 JS IEEE-754 binary16 `encodeFloat16` / `decodeFloat16` 与 `sampleVatClipRow(range, time, wrapMode)`，确定性运行于 Node/Worker/浏览器。
2. **渲染核心契约**（`packages/renderer-core/src/instanced-mesh.ts`）
   - `InstancedMeshBatch` 新增可选 `vatTexture?: TextureHandle | null` 与 `animData?: Float32Array`（`MESH_INSTANCE_ANIM_FLOATS = 4`：`[row0, row1, blend, enabled]`）。
   - 新增 `packMeshInstanceAnim(...)` 与 `createVatTextureDesc(...)`（固定 `rgba16f`、`nearest`、`clamp-to-edge`、无 mipmap）。
3. **WebGL2 实现**（`instanced-mesh-shader.ts`、`gl-instanced-mesh.ts`）
   - 共享 `VAT_SKIN_CHUNK` 通过 `texelFetch(u_vatTex, ivec2(bone * 3 + 0..2, row), 0)` 读取并按 `blend` 线性混合相邻帧矩阵；同时接入主着色器（位置 + 法线同步蒙皮）与实例化阴影着色器（动画阴影同步）。
   - `vatTexture` 绑定在专用纹理单元 `16`（避开片元 `0..15`），`animData` 绑定在顶点属性 `location 14`（`divisor = 1`），绘制后复位；缓冲随 `dispose()` 完整释放。
4. **WebGPU 实现**（`wgsl-vertex.ts`、`wgsl-pbr.ts`、`wgsl-shaders.ts`、`mesh-layout.ts`、`vertex-streams.ts`、`mesh-pass.ts`、`shadow-pass.ts`）
   - `@group(1) @binding(1)` 绑定 `vatTex: texture_2d<f32>`（与单角色蒙皮 `@binding(0)` 同组但各自独立出现在 auto layout 中，零冲突）；新增 `vs_instanced_vat`、`vs_shadow_instanced_vat`、`vs_shadow_instanced_vat_mask` 与 `instancedVat` 布局。
   - `VertexStreams.bindVatInstances` 管理每批次 `animBuffer` 与按 `vatView × pipeline` 缓存的绑定组；`endFrame()` / `dispose()` 自动回收缓冲。

## 边界与后果

- 严守依赖 DAG：`@ure/animation` 不依赖渲染包，`@ure/renderer-core` 不依赖 `@ure/animation`。
- 正面：数十上百个带独立动作/相位的动画单位只需 **1 次实例化主 draw + 1 次阴影 draw**，且每单位运行时数据从 `boneCount × 64B` 降至 `16B`（`vec4` 帧索引与混合权重）。
- 限制：仅支持仿射骨骼矩阵线性混合（未做双四元数蒙皮）；跨片段过渡需应用层驱动两批或单批权重；不支持逐单位 IK。

## 验证

- `packages/animation/tests/vat-and-events.contract.test.ts`：float16 往返、VAT 布局尺寸、逐帧仿射行与 `SkeletonInstance.jointMatrices` 对齐、`sampleVatClipRow` 循环/单次/往返模式。
- `packages/renderer-webgl2/tests/instanced-vat.contract.test.ts`：单元 `16` / `location 14` / `u_hasVatSkin` 绑定、主 pass 与阴影 pass 同步、缓冲复用与零泄漏释放。
- `packages/renderer-webgpu/tests/instanced-vat.contract.test.ts`：`vs_instanced_vat` / `vs_shadow_instanced_vat` 管线与 `@group(1) @binding(1)` 绑定、slot 2/3 顶点流绑定、缓冲回收零泄漏。
