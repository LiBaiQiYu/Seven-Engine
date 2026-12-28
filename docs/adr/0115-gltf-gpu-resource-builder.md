# ADR-0115：通用 glTF → GPU 资源构建器（`GAP-A01`）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**：[ADR-0010](./0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0103](./0103-gltf-pbr-extensions-and-vertex-attributes.md)、[ADR-0109](./0109-gltf-ext-texture-webp-and-branch-glb.md)、[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)

## 背景

此前 `@ure/assets` 的 `parseGlb` / `parseGltfJson` 仅输出后端无关的 CPU `GltfAsset`，未提供统一的图像解码、GPU 纹理上传、多图元材质拆分、节点层级世界矩阵计算与资源释放能力。示例（如 `apps/examples/feather-bird/src/scene/branch-glb.ts`）只能手写 loader，并且存在三个缺陷：

1. 仅读取 `meshPrimitiveMaterials[mesh][0]`，未拆分多图元多材质网格。
2. 未消费 `normalTexture.scale`、`occlusionTexture.strength`、`KHR_materials_clearcoat` 及非 `baseColor` 槽位的 `KHR_texture_transform`。
3. 手工上传的纹理未标注 `srgb` / `linear` 色彩空间，且 `dispose()` 未释放 GPU 纹理。

## 决策

1. **增强 glTF 材质解析（`packages/assets/src/types.ts`、`gltf-parser.ts`）**：补齐 `normalScale`、`occlusionStrength`、`clearcoatFactor`、`clearcoatRoughnessFactor`，并按 `baseColor → normal → metallicRoughness → emissive` 顺序回退解析 `KHR_texture_transform`。
2. **新增纯泛型构建器（`packages/assets/src/gltf-resource-builder.ts` + `gltf-material-options.ts`）**：
   - 保持 `@ure/assets` 零 DOM / 平台类型、零 `@ure/renderer-core` 依赖。
   - 提供 `toGltfMaterialOptions()` 映射全部 PBR / `unlit` / `sheen` / `iridescence` / `anisotropy` / `transmission` / `emissiveStrength` / `uvOffset` / `uvScale` / `normalScale` / `occlusionStrength`。
   - 提供 `buildGltfResources(asset, target, options?)`：支持多图元拆分为独立 `Mesh`、父子节点层级世界矩阵计算（防环）、按 `(imageIndex, colorSpace, sampler)` 去重上传、默认 `'hardware'`（`srgb` / `linear`）与可选 `'legacy'` 兼容模式，以及幂等 `dispose()`。
3. **新增 `@ure/graphics` 浏览器解码器与一行式入口（`packages/graphics/src/gltf.ts`）**：导出 `createBrowserGltfImageDecoder()`（`createImageBitmap` + `OffscreenCanvas` / `<canvas>`）、`buildGlbResources(asset, renderer, options)` 与 `loadGlbResources(url, renderer, options)`，自动对接 `ForwardRenderer.uploadMesh / uploadTexture / destroyMesh / destroyTexture`。
4. **迁移 `apps/examples/feather-bird/src/scene/branch-glb.ts`**：删除手写解码/上传/材质函数，改用 `buildGltfResources` + `toGltfMaterialOptions`（保留 `colorSpaceMode: 'legacy'` 确保既有观感一致），并真正释放已上传纹理。

## 影响与验证

- 依赖 DAG 不变：`@ure/assets` 仅依赖 `[@ure/math, @ure/core, @ure/geometry]`。
- 新增 `packages/assets/tests/gltf-resource-builder.test.ts`，覆盖多图元拆分、节点层级世界矩阵、纹理去重与 `srgb`/`linear` 标注、扩展材质参数映射与幂等 `dispose()`。
