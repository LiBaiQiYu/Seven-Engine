# ADR-0126: WebGL2 内置着色器延迟编译与 `KHR_parallel_shader_compile` 并行预热

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0110](./0110-pipeline-prewarm-and-async-compilation.md)、[ADR-0081](./0081-graphics-contracts.md)

## 背景

WebGL2 Full 管线在 `initialize()`（以及每次上下文恢复）中急切编译全部 40 个内置片元/顶点程序。绝大多数
会话只使用其中少数子集，但首帧前仍需同步支付全部 GLSL 编译/链接耗时；同时 `prewarmPipelines()` 只是
返回 `cachedPipelines: 1` 的空壳，无法在允许时利用浏览器的 `KHR_parallel_shader_compile` 扩展。

## 决策

1. **内置程序按首次访问编译**（`packages/renderer-webgl2/src/gl-programs.ts` + `gl-program-specs.ts`）
   - `createBuiltInResources(gl)` 只创建全屏 VAO 与 1×1 回退纹理/立方体/3D 纹理，不再调用 `compileGlProgram`。
   - 40 个内置程序属性改为 `LazyGlBuiltInResources` 的 getter：首次访问时查表编译并缓存，之后命中缓存。
     依赖共享 32 灯/扩展 UBO 的程序（`pbr` / `instancedPbr` / `terrainSplat` / `feather`）在链接后绑定 UBO 块。
   - 释放仍通过 `disposeBuiltInResources` 完成；延迟对象实现 `disposeBuiltIns`，仅删除实际已编译的程序，
     不会因 getter 触发未使用程序的编译；上下文丢失时直接丢弃资源表。
   - `probeWebGL2Capabilities()` 增加 `lazyShaderCompilation: true` 与 `parallelShaderCompile` 能力位。
2. **真正的异步/并行预热**（`gl-utils.ts`、`gl-prewarm.ts`、`webgl2-backend.ts`）
   - `gl-utils.ts` 新增两阶段编译 API（`beginGlProgramCompile` / `isGlProgramComplete` /
     `completeGlProgram` / `abandonPendingGlProgram`），同步 `compileGlProgram` 复用同一实现。
   - 存在 `KHR_parallel_shader_compile`（扩展暴露数值型 `COMPLETION_STATUS_KHR`）时，`prewarmBuiltIns`
     为所有未编译程序一次性 `shaderSource + compileShader + attach + linkProgram`，随后轮询
     `getProgramParameter(program, COMPLETION_STATUS_KHR)`；每个 tick 完成就绪程序的状态校验与缓存。
   - 缺少扩展时按顺序同步编译；取消（`AbortSignal`）、上下文丢失或释放时清理所有挂起 program/shader。
   - `WebGL2Backend.prewarmPipelines(plan)` 委托 `runWebGl2Prewarm`：按 `selectBuiltInProgramKeysForPlan(plan)`
     （`gl-prewarm-plan.ts`）仅推导计划实际用到的内置程序子集（空计划不编译任何程序，避免预热全量 42 个内置
     着色器而架空延迟编译）；`GlShaderExtensionCache` 亦提供 `prewarmPlanAsync` 并行编译扩展变体，二者通过
     `Promise.all` 并发发起与轮询。
   - **重入去重**：`LazyGlBuiltInResources.program(key)` 与 `GlShaderExtensionCache.getMeshProgram`/`getShadowProgram`
     在同步访问仍处于 `pending` 的程序时，直接调用 `completeGlProgram` 收口并移出 `pending`，避免重复
     `linkProgram` 与句柄泄漏；取消时仅放弃当前调用 `watched` 集合内尚未完成的挂起项。
3. **兼容性**：不改变 `GlBuiltInResources` 的属性访问方式（仍是 `builtIn.pbrProgram` 等），对上层渲染 pass
   透明；测试可继续用结构化 stub 注入部分内置资源。

## 后果

- 正面：`initialize()` 不再为未使用 Full 功能支付 GLSL 编译；首帧按需只编译实际用到的程序；支持
  `KHR_parallel_shader_compile` 的浏览器可在 `prewarm()` 中并行完成全部内置程序，显著缩短 WebGL2 全管线首帧等待。
- 代价/限制：首个使用某程序的 draw 会触发一次同步编译（推荐应用在加载阶段调用 `prewarm()`）；无扩展环境
  `asyncSupported` 仍为 `false`；`cachedPipelines` 现在统计实际已编译程序数而非固定哨兵值。

## 验证

- `packages/renderer-webgl2/tests/shader-compile-lazy.contract.test.ts`：初始化 0 程序、首次访问仅编译 1 个、
  空计划编译 0 个内置程序、计划按需选择子集（排除未用的 water/terrainSplat 等）、并行扩展同时覆盖内置程序与
  `MaterialShaderExtension`、pending 中同步访问不触发重复 `linkProgram`、二次预热全缓存、取消后程序/着色器零泄漏。
- `packages/renderer-webgl2/tests/webgl2-backend.contract.test.ts`：既有 M2 完整帧 / 上下文恢复契约更新为
  懒初始化断言并通过；全量门禁另见 HANDOFF。
