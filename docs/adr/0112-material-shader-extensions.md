# ADR-0112: 用户材质着色器扩展（`MaterialShaderExtension`）

- **Status:** Accepted
- **Date:** 2026-12-22
- **关联缺口**: `GAP-M01`（见 [feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)）
- **关联 ADR**: [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md)、[ADR-0107](./0107-feather-material-and-custom-vertex-streams.md)、[ADR-0110](./0110-pipeline-prewarm-and-async-compilation.md)

## 背景

`MaterialShadingModel` 为封闭枚举（`unlit / lit-basic / pbr / distortion / water / feather / shadow-only`）。应用侧需要逐顶点变形（悬臂树枝弯曲、14 层 shell fur 法线外推）或程序化片元效果（眼球天空间隙反射、自定义噪声 alpha 裁剪）时，此前只能修改引擎内部 GLSL/WGSL 或以矩阵剪切/离线贴图近似。

## 决策

1. **在 `@ure/renderer-core` 新增零 GC、后端无关的 `MaterialShaderExtension` 契约（`packages/renderer-core/src/shader-extension.ts`）**：
   - 每个扩展包含稳定缓存键 `id`、可选 `glsl` / `wgsl` 代码块（`vertexHeader`、`vertexTransform`、`fragmentHeader`、`fragmentSurface`）、`affectsShadow`（默认 `true`），以及固定长度 `uniforms: Float32Array`（`SHADER_EXT_VEC4_COUNT = 8`、`SHADER_EXT_UNIFORM_FLOATS = 32`）。
   - 提供 `createShaderExtension(options)` 与 `cloneShaderExtension(ext)`；`Material.clone()` 深拷贝 `uniforms` 数组但共享 `id`，使多个实例可独立动画而无需重新编译着色器。

2. **统一双后端钩子变量契约**：
   - **顶点 / 阴影阶段**：`extLocalPos`、`extLocalNormal`、`extWorldPos`、`extUv`、`u_ext[0..7]`（阴影阶段仅执行 `vertexHeader` + `vertexTransform`，默认同步弯曲/外推阴影）。
   - **片元阶段**：`extAlbedo`、`extAlpha`、`extRoughness`、`extMetallic`、`extEmissive`、`extNormal`、`extWorldPos`、`extViewDir`、`extUv`、`extLocalY`、`u_ext[0..7]`（支持 `discard`；写回后自动 clamp 粗糙度/金属度、归一化法线并重算 `F0`）。

3. **双后端按 `id` 缓存与零漂移预热**：
   - **WebGPU**（`packages/renderer-webgpu/src/shader-ext-wgsl.ts`）：在 `Uniforms` / `ShadowUniforms` 末尾追加 16 字节对齐的 `ext: array<vec4f, 8>`；按 `ext.id` 缓存补丁后的 `GPUShaderModule`，管线键追加 `|e:${ext.id}`，并与 `ForwardRenderer.prewarm()` 完全一致（异步编译、0 帧内重复编译）。
   - **WebGL2**（`packages/renderer-webgl2/src/gl-shader-ext.ts`）：按 `${kind}:${ext.id}`（`pbr` / `unlit` / `shadow`）缓存编译后的程序并绑定 `SkinPalette` 与 `LightsUbo` UBO；修复 `gl-passes.ts` 中原先以 `program.id === builtIn.pbrProgram.id` 判断 PBR 的硬编码，确保扩展 PBR 材质完整接收全部光照、GI、阴影与 IBL。上下文丢失与释放时统一清理。

4. **在 `apps/examples/feather-bird` 落地验证**：
   - 树枝 `sway` 从近似线性剪切升级为真正的逐顶点二次悬臂弯曲与花枝/花苞滞后（`id: 'feather-bird.branch-sway'`，`affectsShadow: true`，双端阴影同步弯曲）。
   - 蜂鸟眼球材质接入程序化树冠天空间隙高光反射（`id: 'feather-bird.eye-glint'`，`affectsShadow: false`）。

## 后果

- **正面**：应用无需修改引擎源码即可实现逐顶点变形、shell fur 外推与程序化表面着色，uniform 更新零重编译、零 GC，并与管线预热无缝衔接。
- **约束**：扩展需同时提供 `glsl` 与 `wgsl` 代码块以支持双后端；每个扩展固定携带 8 个 `vec4`（32 floats）uniform 槽位。

## 验证标准

1. `@ure/renderer-core` 契约测试：校验 32-float 分配、空 `id` 拒绝、`Material.clone()` 独立 `uniforms` 拷贝。
2. `@ure/renderer-webgpu` 与 `@ure/renderer-webgl2` 契约测试：校验补丁注入（含 14 层 shell fur 外推与 alpha discard）、按 `id` 单次编译缓存、`prewarm()` + `renderFrame()` 同步编译为 **0**、阴影扩展与上下文丢失清理。
3. `check:arch`、`check:graphics`、`tsc`、`eslint`、`prettier`、全量 Vitest、`demo:feather-bird:build` 及双后端浏览器实跑（0 着色器/验证错误）全部通过。
