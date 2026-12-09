# ADR-0010：M6 资源管线（KTX2 / glTF 优化）、`@ure/debug` 调试剖析与 `@ure/audio` 空间音频架构

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** URE-TD-001 §15（Asset System）、§16（Audio System）、§18（Debug & Profiling）、§23（M6 Asset Pipeline & Tooling）

---

## 1. 背景与问题

M6 目标是将引擎从“核心能力完备”升级为“可观测、可诊断、可精细管理资源与音频的工程化引擎”：

1. **资源管线 (`@ure/assets`)**：补充 KTX 2.0 纹理容器解析、glTF 几何检查/顶点焊接优化、资产依赖追踪（防止被引用子资产提前卸载）、预加载进度与内存估算。
2. **调试与性能剖析 (`@ure/debug`)**：提供零前置依赖的 3D 调试线框收集（AABB / Collider / Contact / Raycast / Frustum / Axes）、低开销 120 帧环形剖析器、显存估算与自动化场景体检工具。
3. **空间音频 (`@ure/audio`)**：提供平台解耦的 `AudioListener`、`AudioSource`（Play/Pause/Stop/Volume/Loop/3D 空间衰减与声像）及可替换后端契约。
4. **渲染调试可视化**：在不破坏主 PBR 渲染路径的前提下，支持 `DebugRenderPass`（批量 `gl.LINES` 绘制）以及 `normals` / `depth` 全局渲染调试视图。

---

## 2. 架构决策

### 2.1 新包边界与单向 DAG

- 新增 **`@ure/debug`**（`packages/debug`）与 **`@ure/audio`**（`packages/audio`），两者允许内部依赖均严格限定为 **`[@ure/math, @ure/core]`**（零外部依赖、零 DOM / WebGL2 / Scene / Renderer / Physics 依赖）。
- 严格满足 URE-TD-001 §3.2：`@ure/debug` 与 `@ure/audio` 绝不成为任何核心系统运行的前置依赖；跨系统调试绘制（如绘制物理碰撞体与接触法线、场景 AABB、相机视锥）由应用层薄 Adapter 从各系统读取只读快照并写入 `DebugDrawBuffer`。

### 2.2 KTX2 2.0 解析与可插拔转码契约 (`@ure/assets`)

- 在纯 ES2022 环境下完整解析 KTX 2.0 80 字节文件头、压缩方案标识（None / BasisLZ / Zstandard）及逐级 `MipLevelIndex`。
- 未压缩 `RGBA8 / SRGB8_ALPHA8` 纹理直接零拷贝提取像素视图；压缩格式（`ETC2 / BC7 / ASTC / BasisU`）通过可插拔 `IKtx2Transcoder` 接口转码或交由支持硬件压缩纹理的渲染后端消费，避免在核心包硬绑定重型 WASM 解码器。
- `AssetManager` 引入有向依赖边表（`registerDependency(parent, dep)`），`acquire` / `release` 自动递归维护依赖引用计数，确保“子资产在父资产存活期内永不提前卸载”。

### 2.3 零 GC 批量调试线渲染与着色器调试模式

- `DebugDrawBuffer` 使用预分配可增长 `Float32Array` 打包每顶点 7 float（`[x, y, z, r, g, b, a]`），经 `DebugRenderPass`（位于 `ParticleRenderPass` 与 `PostProcessRenderPass` 之间）以**单次 `gl.drawArrays(gl.LINES)`** 渲染全部线框。
- `RenderEnvironment.debugViewMode`（`'none' | 'normals' | 'depth'`）复用现有 PBR 着色器并在片元输出阶段切换法线/深度可视化，无需额外着色器变体；`RendererResourceTracker` 实时追踪 `geometryMemoryBytes` 与 `textureMemoryBytes`。

### 2.4 平台解耦的空间音频系统 (`@ure/audio`)

- `@ure/audio` 在 CPU 侧执行确定性反距离衰减与左右耳立体声 Panning 计算，底层播放委托给可插拔 `IAudioBackend`（内置无头 `MockAudioBackend` 供自动化测试，浏览器侧可接入轻量 Web Audio 后端实现程序化或解码音频播放）。

---

## 3. 影响与取舍

- **优点**：核心引擎具备完整的“资源检查与优化 → 实时线框/法线/深度调试 → 帧耗时与显存剖析 → 空间音频”闭环，且零破坏既有包依赖树。
- **边界**：外部 Basis Universal WASM 转码器与 GPU `EXT_disjoint_timer_query_webgl2` 精确硬件计时留待 M7 跨平台性能专项按已定义契约按需接入。
