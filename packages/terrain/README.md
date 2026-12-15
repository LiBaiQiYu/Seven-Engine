# `@ure/terrain`

Universal Realtime Engine 通用分块地形系统（URE-TD-001 §11，ADR-0008）。

## 职责与边界

- **核心能力**：`Heightmap`（程序化 fBm 山岭/盆地生成与自定义高度图加载）、与三角剖分严格一致的 `getHeightAt` / `getNormalAt`、`TerrainChunk` 分块管理与视锥剔除、多级距离 LOD 与 16 掩码零裂缝边界缝合（`STITCH_NORTH/EAST/SOUTH/WEST`）、2D DDA + 精确三角形射线检测 `raycast`、`TerrainSplatMap` 多生物群落纹理/法线/粗糙度/AO 合成，以及 `ITerrainChunkStreamer` 流式加载契约与 `TerrainModule`（`TERRAIN_TOKEN`）。
- **严格依赖边界**：仅依赖 `@ure/math`、`@ure/core`、`@ure/geometry`，零 Scene / Renderer / Physics / DOM 耦合。

## 运行时编辑

在两次 `Terrain.update` 之间使用 `heightmap.setSample(gx, gz, height)`。高度、法线、射线和全图范围立即可查。下一次更新在加载和剔除前刷新块边界，按需重建涉及共享边和法线的块。直接批量写入 `heightmap.heights` 后调用一次 `heightmap.recomputeBounds()`，使全部块重新验证。

见 [ADR-0070](../../docs/adr/0070-terrain-edit-invalidation.md)。同一 LOD 和拼接掩码下网格 ID 保持不变，应用需要跟踪 `meshRevision` 或网格对象变化并同步上传。`cachedMeshCount` 可核对当前缓存数量。
