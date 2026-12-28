# ADR-0121 — 粒子 Billboard 景深散景（Bokeh）、可选深度写入与 Unlit 片元扩展钩子

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联缺口**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) `GAP-D02`、第 8 节背景项

## 背景

1. 此前 `InstancedBillboardBatch` 无法感知后处理 DOF 参数，亚像素浮尘在失焦处无法放大为能量守恒的散景圆盘；且粒子始终关闭 `depthWrite`，导致飘落的绒羽等半透明/镂空卡片无法让 DOF 按真实深度模糊。
2. `MaterialShaderExtension`（ADR-0112）此前仅将 `fragmentHeader` / `fragmentSurface` 注入 `pbr` 路径，导致程序化 360° 森林散景球（`unlit`）等背景着色器无法复用统一扩展机制。

## 决策

1. **Unlit 片元扩展钩子（WebGL2 & WebGPU）**：
   - WebGL2：`uploadDrawUniforms` 在 `unlit` 提前返回前上传 `u_cameraPos`；`UNLIT_FRAGMENT_SHADER` 暴露 `u_ext[8]` 与 `/*__URE_EXT_FS_HEADER__*/` / `/*__URE_EXT_FS_HOOK__*/`；新增 `patchGlslUnlitFragmentShader`。
   - WebGPU：`WGSL_PBR_SHADER` 的 `unlit` 分支新增 `/*__URE_EXT_UNLIT_FS_HOOK__*/`（保持 `unlit-parity.contract.test.ts` 断言不变）；`patchWgslPbrShader` 同步注入 `extViewDir` / `extAlbedo` / `extAlpha` / `extEmissive`。
2. **`InstancedBillboardBatch` 景深散景与深度控制**：
   - 新增 `bokeh?: boolean`、`bokehMinPixels?: number`（默认 `1.5`）、`depthWrite?: boolean`、`alphaCutoff?: number`。
   - `BackendPrewarmBillboardEntry` 与 `buildBackendPrewarmPlan` 同步传递 `depthWrite`，确保 WebGPU 预热缓存键一致。
   - WebGPU：抽出 `billboard-uniforms.ts`（`BILLBOARD_UNIFORM_FLOATS = 68`）保持 `billboard-pass.ts` 低于 450 行硬限制；在 `wgsl-billboard.ts` 按 view-space 深度与 `dofFocusDistance` / `dofFocusRange` / `dofMaxBlur` 展开散景直径并做面积能量守恒衰减；`depthWrite` 参与管线缓存键（bit `2048`）；`alphaCutoff` 接入标准与 FX 片元着色器。
   - WebGL2：`gl-billboards.ts` 与 `particle-fx-shader.ts` 同步支持 `gl.depthMask(Boolean(batch.depthWrite))`、`u_dofParams` / `u_viewRow2` / `u_dofScale` 与 `alphaCutoff` discard。
3. **蜂鸟示例迁移**：
   - `forest.ts` 替换为原版 `env/backdrop.ts` 的 48 个确定性林间散景圆盘 + 3D 噪声程序化球体（双后端 GLSL/WGSL，`cullMode: 'front'`、`depthWrite: false`、`renderOrder: 1000` 早深度剔除），关闭重复天空 pass 并居中随相机视差运动。
   - `ambient.ts` 浮尘贴图升级为带边缘光环的散景圆盘并开启 `bokeh: true`；落绒开启 `depthWrite: true, alphaCutoff: 0.12`。

## 后果

- 失焦浮尘随镜头光圈动态放大为柔和散景盘且不会闪灭；落绒写入深度后可被 DOF 按自身距离正确模糊。
- `feather-bird` 森林背景与预烘焙 IBL 来自同一组 48 个 `mulberry32(7)` 光斑分布，双后端一致且零额外天空 overdraw。
