# ADR-0118 — 材质独立透明贴图（`alphaMap`）与可选顶点 Alpha（`useVertexAlpha`）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联缺口**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) `GAP-M03`
- **相关契约**：`packages/renderer-webgpu/tests/unlit-parity.contract.test.ts`（`GAP-M02`）

## 背景

`Material` 此前只有 `baseColor.a`、`baseColorTexture.a` 和 `alphaMode/alphaCutoff`：

- 无法像 Three.js / 参考工程那样通过独立灰度/绿通道 `alphaMap` 将运动模糊条纹、羽绒包络与基础颜色解耦。
- 为对齐 WebGL2 与 WebGPU `unlit` 语义（`GAP-M02`），`unlit` 路径默认忽略 `COLOR_0` 顶点色，导致 `wingBlur` 等非光照透明扇面无法仅启用顶点 alpha 包络。

## 决策

1. **`@ure/renderer-core` 材质契约**（`material-types.ts`、`material.ts`、`material-clone.ts`）：
   - 新增 `alphaMap?: TextureHandle | null`（默认 `null`，按 glTF/Three.js 惯例采样 `.g` 通道）。
   - 新增 `useVertexAlpha?: boolean`（默认 `false`）。仅在 `unlit` / `lit-basic` 路径上按需将 `COLOR_0.a` 乘入输出 alpha，确保 `GAP-M02` 默认 `unlit` 语义不变；`pbr` 路径本来已将 `v_instanceColor`（含 `COLOR_0`）乘入 `albedo`，**绝不**重复相乘。
   - `Material.clone()` 完整复制 `alphaMap` 与 `useVertexAlpha`。
2. **`@ure/renderer-webgl2`**：
   - `uploadDrawUniforms` 在 `unlit` 提前返回前统一绑定 `u_alphaMap`（纹理单元 `12`）与 `u_hasAlphaMap`、`u_useVertexAlpha`。
   - `gl-passes.ts` 对所有非 feather 网格程序（含 `unlit` 与 `lit-basic`）统一上传 `u_hasVertexColor`。
   - `UNLIT_FRAGMENT_SHADER`、`LIT_BASIC_FRAGMENT_SHADER` 与 `PBR_FRAGMENT_SHADER` 均在 `u_alphaCutoff` discard 之前应用 `alphaMap.g`（`PBR` 同时支持 triplanar 采样）。
3. **`@ure/renderer-webgpu`**：
   - 将 `rotateEnvY` / `evalEnvIrradianceSh` / `specularAlphaFloor` / `filterDirectRoughness` 抽离至 `wgsl-common.ts`（`WGSL_PBR_HELPERS`），使 `wgsl-pbr.ts` 保持在 450 行硬限制以内。
   - 在 `@group(0) @binding(22)/(23)` 绑定 `alphaMap` 与 `alphaSampler`（无贴图时回退到 `base`）。
   - 复用 `u.transition.w` 位标志：`128u` 表示存在 `alphaMap`，`256u` 表示开启 `useVertexAlpha`。
   - `unlit` 分支严格保持 `unlitAlbedo = u.base.rgb * tex.rgb` 不受 `input.tint` 影响，`unlitAlpha = u.base.a * tex.a * mapAlpha * optVertAlpha`；`pbr` 分支为 `alpha = u.base.a * tex.a * input.tint.a * mapAlpha`。

## 后果

- 羽毛拖影、草叶/绒羽卡片等透明材质可分离颜色纹理、滚动条纹 `alphaMap` 与顶点 alpha 包络，双后端一致。
- 默认 `useVertexAlpha = false` 下，既有 `unlit` 与 `unlit-parity.contract.test.ts` 契约完全保持。
- 注：`alphaToCoverage` 仍受 MSAA 开启状态（`msaaSamples: 4`）约束；透明材质按 `TransparentRenderPass` 从后向前排序绘制。
