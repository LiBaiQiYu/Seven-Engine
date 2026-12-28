# ADR-0113 — 局部世界空间裁剪平面与材质/提交临时覆写（`GAP-R03`）

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)（`GAP-R03`）、[ADR-0107](./0107-feather-material-and-custom-vertex-streams.md)、[ADR-0112](./0112-material-shader-extensions.md)

## 背景

剖面展示、角色解剖线框（如 `feather-bird` 的 `H` 头部线框剖切）与局部遮罩等场景需要按世界空间平面裁剪材质像素，并在单个渲染 pass 或帧提交中临时覆写/隐藏部分对象材质，而不修改原始场景对象或触发着色器重编译。

此前 `Material` 不支持裁剪平面，内置 PBR / Unlit / LitBasic / Feather / TerrainSplat 及阴影深度着色器均无平面裁剪逻辑；渲染提交层也缺少可复用的零 GC 材质覆写与过滤助手。

## 决策

1. **统一裁剪平面契约（`@ure/renderer-core/src/clipping.ts`）**：
   - 每个 `Material` 最多携带 `MAX_CLIPPING_PLANES = 4` 个世界空间裁剪平面（Hesse 法线式：`dot(n, p) + d >= 0` 保留，`< 0` 丢弃）。
   - `clipShadows` 默认 `true`，开启时方向光/CSM 阴影深度 pass 同步按相同平面裁剪。
   - 提供 `createClippingPlane`、`setClippingPlaneFromNormalAndPoint`（原地更新零分配）、`cloneClippingPlanes` 与 `packClippingPlanes`（固定 `CLIPPING_UNIFORM_FLOATS = 20` 个 `float`：`vec4 clipMeta` + `vec4 clipPlanes[4]`）。
   - `Material.clone()` 深拷贝 `clippingPlanes` 数组与平面对象，避免克隆材质相互串联。

2. **双后端零重编译统一接入**：
   - 所有内置片元着色器（`pbr`、`unlit`、`lit-basic`、`feather`、`terrain-splat` 以及方向光/CSM `shadow-depth`）统一读取裁剪平面 uniform 并在片元阶段 `discard`。
   - **WebGPU**：在 `Uniforms` / `ShadowUniforms` 尾部追加 `clipMeta: vec4f` 与 `clipPlanes: array<vec4f, 4>`（主网格 `EXT_FULL_MESH_FLOATS = 372` → `CLIP_FULL_MESH_FLOATS = 392`），**所有 `isClipped()` 判定均置于纹理采样 / `fwidth` 之后**以严格满足 WGSL uniform control flow。`Slot` 跟踪 `hasClip`，当槽位从裁剪态复用到非裁剪态时精确清零 `clipMeta` 防止残留。
   - **WebGL2**：共享 `CLIPPING_PLANES_CHUNK` 与 `uploadClippingUniforms`，使用 `UniformUploadScratch.clipPlanes`（`Float32Array(16)`）每后端复用，避免全局可变单例与热点分配；在 `uploadDrawUniforms` 的 `unlit` 提前返回之前统一上传，确保 `unlit` 与扩展程序同样生效。

3. **零 GC 材质/提交覆写助手（`@ure/renderer-core/src/submission-override.ts`）**：
   - 提供 `SubmissionOverrideOptions`、`applyMaterialOverrides(items, options, out?)` 与可复用池化的 `SubmissionOverrideBuilder`，支持按条件过滤、`layerMask`、`castShadow` 及静态/回调式 `overrideMaterial` 临时替换，不污染原提交数组与原材质。

4. **实景验证（`apps/examples/feather-bird`）**：
   - `BirdHandle` 暴露 `bonePosition(name, out)`；`H` 模式沿 `neck2 → head` 动态计算正反双平面：`bird.featherMaterial`、`bird.loft`、`bird.bare` 保留切面以下，过滤掉实体头部部件并用 `headWireMaterial`（`depthTest: true`、`clippingPlanes: [keepHeadPlane]`）提交全部 6 个鸟体部件线框保留切面以上。

## 边界与后续

- 当前每材质上限为 4 个平面且仅采用片元丢弃（兼容 WebGPU/WebGL2 与无扩展移动端）；如后续需更高平面数或光栅硬件 `clip_distance`，可在保持 `Material.clippingPlanes` 契约不变前提下扩展后端实现。
- 阴影深度 pass 在 WebGPU 下复用 `fs_shadow_dissolve`（新增 `shadowU.dissolve.x > 0.001` 守卫）以零额外管线变体支持裁剪阴影。
