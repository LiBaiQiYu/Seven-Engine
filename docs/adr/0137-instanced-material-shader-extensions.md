# ADR-0137: 实例化网格 `MaterialShaderExtension` WebGL2 对齐与 `extModel` 顶点钩子

- **Status:** Accepted
- **Date:** 2026-12-27
- **关联 ADR**: [ADR-0112](./0112-material-shader-extensions.md)、[ADR-0026](./0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)、[ADR-0032](./0032-webgpu-instancing-and-skinning.md)、[ADR-0130](./0130-instanced-vat-skinning.md)

## 背景

ADR-0112 的 `MaterialShaderExtension` 已覆盖普通网格、蒙皮网格与 WebGPU 实例化网格（`vs_instanced_ext` 调用 `buildInstancedOut` → `applyExtVertex`），但 WebGL2 的 `GlInstancedMeshRenderer.drawMain` 始终绑定内置 `instancedPbrProgram`，既不读取 `material.shaderExtension`，也不上传 `u_ext`；`collectExtSpecs` 亦未收集实例化扩展变体。

同时，顶点钩子只暴露 `extLocalPos`/`extWorldPos` 而没有矩阵别名：扩展若在本地空间做形变（例如火焰摆动、扭转与径向呼吸），无法在不依赖固定实例尺寸的前提下重建世界坐标。Seven World 的环境火焰系统需要在两个后端上以**单个共享材质的 GPU 实例化批次**绘制 28 个火盆的程序化火焰主体，因此必须补齐该能力。

## 决策

1. **实例化顶点钩子（`packages/renderer-webgl2/src/instanced-mesh-shader.ts`）**
   - 增加 `uniform vec4 u_ext[8]`、`/*__URE_EXT_VS_HEADER__*/`、`/*__URE_EXT_VS_HOOK__*/` 与可变 `localNorm`。
   - 钩子变量与 ADR-0112 对齐（`extLocalPos`、`extLocalNormal`、`extWorldPos`、`extUv`、`u_ext`），并新增 `extModel`（当前实例矩阵）。
   - 保留原 `normalMatrixFromMat3(mat3(instModel)) * a_normal` 生产表达式以维持 G007 契约提取，同时在钩子改写 `extLocalNormal` 时应用修正法线。

2. **`extModel` / 可变 `extLocalPos` 双后端契约**
   - WebGL2 `patchGlslVertexShader` 与 `patchGlslShadowVertexShader` 暴露 `mat4 extModel = u_model;`，新增 `patchGlslInstancedVertexShader` 暴露 `mat4 extModel = instModel;`。
   - WebGPU `shader-ext-wgsl.ts` 的 `applyExtVertex` 与 `patchWgslShadowShader` 均暴露可变 `extLocalPos` 与 `let extModel = model;`。
   - 现有只写 `extWorldPos` 的扩展保持兼容；新扩展可在本地空间变形后执行 `extWorldPos = (extModel * vec4(extLocalPos, 1.0)).xyz`，或读取 `extModel[3].xz` 作为实例稳定种子。

3. **WebGL2 实例化扩展程序缓存与预热**
   - `GlShaderExtensionCache.getInstancedMeshProgram(gl, kind, ext)` 按 `instanced-${kind}:${ext.id}` 缓存补丁后的 `INSTANCED_MESH_VERTEX_SHADER` + PBR/unlit 片段着色器；PBR 变体绑定 `LightsBlock` UBO。
   - `collectExtSpecs` 根据 `entry.instanced` 生成 `instanced-unlit:${id}` / `instanced-pbr:${id}` 条目，使 `prewarm()` 与运行时使用同一缓存键且帧内零同步编译。
   - `GlInstancedMeshRenderer.drawMain` 选择补丁程序并上传 `u_ext`；仅在真正运行 `instanced-unlit` 扩展程序时跳过 PBR 片段级灯光/IBL/探针/表面扩展绑定，同时始终上传风动与 VAT 顶点状态，确保无扩展的 `unlit` 实例化回退 `instancedPbrProgram` 时不遗留脏状态。`GlSubRenderers.drawInstancedMesh` 统一转发内部子渲染器引用，避免扩大 `WebGL2Backend` 行数。
   - `gl-prewarm-plan.ts` 对无扩展的实例化 `unlit` 预热 `instancedPbrProgram`，对齐运行时回退。

4. **边界与限制**
   - 实例化阴影深度通道仍使用内置 `instancedShadowProgram`，不执行扩展 `vertexTransform`；火焰材质声明 `castShadow: false`，不依赖该路径。未来需要实例化变形阴影时另立契约。
   - 未携带扩展的 WebGL2 unlit 实例化批次仍沿用既有 `instancedPbrProgram` 回退行为，本次不改变。

## 后果

- **正面**：WebGL2 与 WebGPU 的实例化材质扩展行为对齐；应用无需把 GPU 程序化火焰拆成逐实例普通 draw；预热命中率与编译缓存键明确。
- **约束**：扩展仍受固定 8×vec4 uniform 槽位限制；实例化阴影变形暂不支持。
- **验证**：
  - `packages/renderer-webgl2/tests/shader-extension.contract.test.ts`：实例化顶点补丁、`extModel`、缓存键与预热命中；`packages/renderer-webgpu/tests/shader-extension.contract.test.ts` 双后端既有契约保持通过。
  - `packages/renderer-webgl2/tests/gl-instanced-emissive.test.ts`：实例化绘制回归（部分 mock 保留真实着色器常量导出）。
  - `tests/integration/seven-world-flame.test.ts`：共享实例化火焰材质、双后端代码块与预热批次。
  - `pnpm check:graphics` 59/59、`pnpm check:arch`、`pnpm typecheck`、`pnpm lint`、WebGL2/WebGPU 浏览器实跑均通过。
