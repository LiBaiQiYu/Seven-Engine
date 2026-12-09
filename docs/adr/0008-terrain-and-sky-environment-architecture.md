# ADR-0008：通用分块地形系统 `@ure/terrain` 与程序化大气天空管线架构

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** URE-TD-001 §9.4（Render Pass）、§11（Terrain System）、§23（M3 Terrain & Environment）、ADR-0004、ADR-0006

---

## 1. 背景与问题

M3 要求构建一套通用、独立、高性能的地形与环境系统：

- **地形能力**：高度图（`Heightmap`）、分块网格（`TerrainChunk`）、多级距离 LOD 与无缝边界拼接（Boundary Stitching）、多材质 Splat 混合贴图、精确高度/法线查询及射线检测（`Terrain.raycast`），并保留分块流式加载接口（`ITerrainChunkStreamer`）。
- **环境能力**：在正向管线中增加 `SkyRenderPass`，渲染与方向光太阳联动的程序化大气天空穹顶，同时零过绘且不破坏现有透明/后处理通道顺序。
- **架构约束**：`@ure/terrain` 严禁依赖 Scene Graph、Renderer 具体实现、Physics 或 DOM/WebGL2；高度查询必须与渲染三角剖分严格一致。

---

## 2. 架构决策

### 2.1 包位置与单向依赖边界

- 新增独立包 `@ure/terrain`（路径 `packages/terrain`）。
- 允许内部依赖仅限 **`[@ure/math, @ure/core, @ure/geometry]`**（零第三方运行时依赖、零平台类型引用）。
- 导出强类型令牌 `TERRAIN_TOKEN` 与 `ITerrain` / `ITerrainChunkStreamer` 契约，跨系统渲染或物理适配通过应用层薄 Adapter 完成。

### 2.2 高度一致的三角剖分与精确查询

- 地形采样网格采用统一对角线剖分：每个单元 `(gx, gz)` 划分为 `(0,0)-(0,1)-(1,1)` 与 `(0,0)-(1,1)-(1,0)` 两个逆时针（`+Y` 朝上）三角形。
- `Heightmap.getHeightAt(x, z)` 按同一对角线执行精确重心插值，确保高度查询、法线计算与 LOD 0 渲染网格在任意陡坡脊线上保持浮点级一致（URE-TD-001 §11.2）。
- `Terrain.raycast(ray)` 采用全局 AABB 粗筛 + 2D 网格步进遍历（DDA）+ 精确 Möller-Trumbore 三角形求交，兼顾高频拾取性能与零穿透精度。

### 2.3 Chunk 分块、多级 LOD 与 16 掩码零裂缝边界缝合

- 地形切分为 `chunksX × chunksZ` 个 `TerrainChunk`（每块 `chunkCells × chunkCells`，推荐 16 格以整除 `2^lod`）。
- 每帧依据相机距离与滞回区选择每块 LOD（`0, 1, 2...`），并计算四邻接位掩码 `stitchMask`（`North=1, East=2, South=4, West=8`，当相邻块 LOD 更粗糙时置位）。
- 网格构建器对块周边的 `2×2` 边界单元采用以中心顶点为枢纽的对称扇形剖分：未缝合边输出 2 个三角形，向更粗邻块缝合的边输出 1 个跨步三角形，覆盖全部 16 种邻接与四角组合，无需额外裙边过绘即可消除全部 T-junction 裂缝。

### 2.4 Splat Map 与 PBR 地形表面纹理合成

- `TerrainSplatMap` 根据高程、坡度（`1 - normal.y`）及可注入自定义权重规则生成 4 通道生物群落权重（砂土/草地/陡岩/积雪）。
- 基于 `TerrainSplatMap` 生成配套后端无关 CPU 纹理描述（`albedo`、`normal`、`metallicRoughness`、`ambientOcclusion`），直接驱动既有 PBR + PCF 阴影管线，避免着色器变体爆炸并天然兼容未来 WebGPU 后端。

### 2.5 零过绘程序化大气天空 Pass (`SkyRenderPass`)

- 正向管线顺序扩展为：`ShadowRenderPass` → `OpaqueRenderPass` → `SkyRenderPass` → `TransparentRenderPass` → `PostProcessRenderPass`。
- `SkyRenderPass` 在 `OpaqueRenderPass` 之后以 `depthTest = true`、`depthCompare = 'lequal'`、`depthWrite = false` 绘制深度固定在远平面 `z = 1.0` 的无 VBO 全屏三角形，利用逆视图投影矩阵重建世界空间视线方向，渲染瑞利天空渐变、地平线雾带与 HDR 太阳圆盘/米氏光晕；被不透明地形遮挡的像素经早期深度测试直接丢弃。

---

## 3. 影响与取舍

- **优点**：地形数学真值、渲染网格与射线拾取三位一体；无缝 LOD 零裙边开销；天空穹顶零额外几何且无缝衔接 ACES HDR 后处理。
- **边界**：首期采用单块高度图驱动的有限尺寸分块地形，无限世界异步流式分页可通过已定义的 `ITerrainChunkStreamer` 在后续阶段无破坏接入。
