# ADR-0103: glTF 扩展解析、运行期负缩放剔除翻转、顶点属性与 PBR 扩展

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0098](./0098-anisotropy-polygon-offset-and-geometry-ops.md)、[ADR-0100](./0100-offscreen-hdr-msaa-alpha-to-coverage-and-contact-scale.md)、[ADR-0101](./0101-geometry-attributes-primitives-and-spatial-ops.md)

## 决策

1. **`@ure/assets` glTF 解析扩展**：
   - 网格若包含 `TANGENT` / `COLOR_0` / `TEXCOORD_1`，自动走 `createExtendedVertexBuffer` 保留全部属性（常规 3 属性网格仍走 `createInterleavedVertexBuffer`）。
   - 解析 `KHR_texture_transform`、`KHR_materials_unlit`、`KHR_materials_emissive_strength`、`KHR_materials_ior`、`KHR_materials_transmission`、`KHR_materials_sheen`、`KHR_materials_iridescence`、`KHR_materials_anisotropy` 到 `GltfMaterialAsset`。
2. **运行期负缩放（`det < 0`）剔除自动翻转**：
   - `resolveTransformPipelineState(state, modelElements)` 在 `ForwardRenderer` 与 `CoreRenderer` 绘制前按 3×3 行列式自动翻转 `back <-> front`（`none` 不变），零堆分配、双端一致。
3. **WebGL2 顶点属性与双端 PBR 扩展 / `RectAreaLight`**：
   - `Material` 新增 `sheenColor` / `sheenRoughness` / `iridescence` / `iridescenceIor` / `anisotropy` / `anisotropyRotation`；`RenderEnvironment` 新增 `rectAreaLights`（最多 4 盏，`createRectAreaLight`）。
   - WebGL2 接入 `a_tangent` (loc 3)、`a_color` (loc 4，受 `u_hasVertexColor` 控制) 与 `a_texcoord1` (loc 12)，并在 `pbr-ext-chunk.ts` 实现 Charlie Sheen、薄膜 Iridescence、各向异性 GGX 与最近点 `RectAreaLight`（Karis 2013）。
   - WebGPU 提供对等 `wgsl-pbr-ext.ts` 计算内核（保持既有 `Uniforms` 布局零破坏、并通过单独测试验证数学一致）。
4. **2026-12-19 增补 — WebGPU Full 后端顶点属性对齐**：
   - 在 `packages/renderer-webgpu/src/mesh-pipeline.ts`、`mesh-upload.ts` 与 `wgsl-pbr.ts` 中补齐 `TANGENT`（loc 3）、`COLOR_0`（loc 4）、`TEXCOORD_1`（loc 12）的独立扩展变体（`vs_main_ext` / `vs_skinned_ext` / `vs_instanced_ext` / `vs_instanced_emissive_ext`），通过 WGSL `override` 常量区分缺失属性并保留默认零缓冲 16 B 以承载 `float32x4`；草地布局仍严格限定 `0/1/2` 槽位避免与草地实例属性 `3/4` 冲突；`shade_normal` 在存在有效切线时直接使用 Gram-Schmidt TBN（含 `det < 0` 副切线手性翻转与退化回退 `cotangentFrame`）。
   - 契约测试：`packages/renderer-webgpu/tests/gpu-ext-attribs.contract.test.ts`。
