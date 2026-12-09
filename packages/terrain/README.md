# `@ure/terrain`

Universal Realtime Engine 通用分块地形系统（URE-TD-001 §11，ADR-0008）。

## 职责与边界

- **核心能力**：`Heightmap`（程序化 fBm 山岭/盆地生成与自定义高度图加载）、与三角剖分严格一致的 `getHeightAt` / `getNormalAt`、`TerrainChunk` 分块管理与视锥剔除、多级距离 LOD 与 16 掩码零裂缝边界缝合（`STITCH_NORTH/EAST/SOUTH/WEST`）、2D DDA + 精确三角形射线检测 `raycast`、`TerrainSplatMap` 多生物群落纹理/法线/粗糙度/AO 合成，以及 `ITerrainChunkStreamer` 流式加载契约与 `TerrainModule`（`TERRAIN_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math`、`@ure/core`、`@ure/geometry`，零 Scene / Renderer / Physics / DOM 耦合。
