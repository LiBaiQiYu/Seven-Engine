# ADR-0133: 表面面积加权采样 `MeshSurfaceSampler` 与双后端 GPU 实例化微卡片/丝状毛发管线

- **状态**：已采纳（Implemented）
- **日期**：2026-12-23
- **关联文档**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md)（`GAP-A02`）、[ADR-0112](./0112-material-shader-extensions.md)、[ADR-0120](./0120-graphics-capability-layering.md)、[ADR-0127](./0127-render-lod-and-static-batching.md)

---

## 1. 背景与动机

在 `feather-bird` 移植中，栖枝苔藓与细毛此前依赖示例侧手写三角面面积 CDF，并将 36,000 根发卡烘焙成静态三角形网格（约 5 MB 顶点/索引缓冲），存在以下通用短板：

1. **缺少公共表面采样器（`GAP-A02`）**：`@ure/geometry` 没有可复用的面积加权表面采样工具与 RGBA8 像素缓冲 UV 采样辅助。
2. **显存与带宽浪费**：静态烘焙发卡每根需存储 3 个顶点（位置/法线/UV/颜色），无法复用单实例参数。
3. **画质与远景闪烁**：普通静态三角形发卡在侧视角度易缩成零宽消失，远景亚像素闪烁明显，且缺乏根部 AO、Kajiya-Kay 丝绒光泽与逆光透射。
4. **缺乏距离减密 LOD**：无论相机远近都全量绘制 36,000 根发卡。

---

## 2. 核心设计决策

### 2.1 `@ure/geometry`：`MeshSurfaceSampler` 与 `samplePixelBuffer`

- 新增 `packages/geometry/src/surface-sampler.ts`（零 DOM、仅依赖 `@ure/math`）：
  - `MeshSurfaceSampler.fromMesh(mesh, primitiveIndex, { seed, triangleWeight })`：预构建面积加权 CDF（支持索引/非索引网格与每三角形权重过滤），零分配重心坐标插值输出位置、法线（缺失/退化时回退面法线）、`TEXCOORD_0`、`COLOR_0`。
  - `samplePixelBuffer(buffer, u, v, out, { wrap, filter, linearize })`：内置静态 256 项 IEC sRGB → linear 查找表，支持 `repeat`/`clamp` 与 `bilinear`/`nearest` 采样，可直接用 glTF 解码的 `baseColor` 像素缓冲驱动苔藓配色与密度。

### 2.2 `@ure/renderer-core`：紧凑实例协议 `SurfaceStrandBatch`

- 新增 `packages/renderer-core/src/surface-strands.ts`：`SURFACE_STRAND_FLOATS = 12`（48 bytes/实例：`[baseXYZ, length, dirXYZ, halfWidth, r, g, b, tipBoost]`）。
- `computeSurfaceStrandLodCount(batch, cameraPos)`：基于 `lodCenter`/`lodNear`/`lodFar`/`minDensity` 计算平滑前缀实例数，交错采样时远景可均匀减密。
- 在 `IRenderBackend` 新增可选 `drawSurfaceStrands?(command)`，于 `OpaqueRenderPass` 中调度并计入 `FrameRenderStats`。

### 2.3 WebGL2 与 WebGPU 双后端渲染路径

- **零模板 VBO**：WebGL2（`gl_VertexID`）与 WebGPU（`@builtin(vertex_index)`）直接生成 3 顶点尖锥微卡片。
- **扩展钩子兼容**：支持 `MaterialShaderExtension` 顶点注入（`/*__URE_STRAND_EXT_VS_HEADER__*/` / `/*__URE_STRAND_EXT_VS_HOOK__*/`），无缝兼容 `feather-bird` 的树枝悬臂弯曲（ADR-0112）。
- **视图对齐与抗闪烁**：沿 `cross(toCam, axis)` 展开卡片宽度，使用 `minPixelWidth` 下限钳制并结合 `widthCoverage` 与 LOD 尾部淡出衰减避免亚像素闪烁。
- **光影着色**：root AO（`rootOcclusion`）+ 尖端提亮 + 半球环境光 + 主光与最多 4 盏附加方向光（wrap diffuse + Kajiya-Kay 高光 + 前向逆光透射）+ 单图/CSM 阴影 + 输出编码与 MRT 表面输出。
- 复用既有 `OUTPUT_ENCODING_CHUNK` / `WGSL_ENCODING` 与 `OCT_NORMAL_CHUNK` / `WGSL_SURFACE`，不复制色调映射与 sRGB 编码函数。

### 2.4 `@ure/graphics/advanced` 与 `feather-bird` 集成

- 新增 `packages/graphics/src/surface-fuzz.ts`（`createSurfaceFuzz`）并仅通过 `@ure/graphics/advanced` 暴露（同步重导出 `MeshSurfaceSampler`、`samplePixelBuffer` 与 `SurfaceStrandBatch` 辅助），保持默认 Core `@ure/graphics` 瘦身。
- `feather-bird`：`branch-glb.ts` 在 `buildGltfResources` 上传贴图时保留 `baseColorPixels`；`branch-extras.ts` 改用 `MeshSurfaceSampler` + `samplePixelBuffer` 生成交错 36,000 根 `SurfaceStrandBatch` 并复用 `sway.createBranchSwayExtension('branch.fuzz')`；`stage.ts` 改由 `renderFrame` 第 12 参数提交。

---

## 3. 验证与影响

- 契约测试：
  - `packages/geometry/tests/surface-sampler.contract.test.ts`
  - `packages/renderer-core/tests/surface-strands.contract.test.ts`
  - `packages/renderer-webgl2/tests/surface-strands.contract.test.ts`
  - `packages/renderer-webgpu/tests/surface-strands.contract.test.ts`
  - `packages/graphics/tests/surface-fuzz.contract.test.ts`
- `feather-bird`：关闭 `GAP-A02`，`check:arch`、`check:graphics`、类型检查、ESLint、Vitest 回归与 WebGPU 实机截图验收通过。
