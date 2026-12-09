# M3 — `@ure/terrain` 地形系统与 `SkyRenderPass` 大气天空 API 参考

通用分块 LOD 地形系统与程序化大气天空渲染管线（URE-TD-001 §9.4 / §11，详见 [ADR-0008](../adr/0008-terrain-and-sky-environment-architecture.md)）。

- `@ure/terrain` 依赖边界：仅依赖 `@ure/math`、`@ure/core`、`@ure/geometry`，零 Scene / Renderer / Physics / DOM 耦合。

---

## 1. 高度图与精确高度/法线查询 (`Heightmap`)

```ts
import { Heightmap, generateProceduralHeightmap } from '@ure/terrain';

// 1) 程序化 fBm 山岭（支持中心平坦草地平台用于摆放场景建筑/角色）
const heightmap = generateProceduralHeightmap({
  cellsX: 64,
  cellsZ: 64,
  worldWidth: 48,
  worldDepth: 48,
  minHeight: -0.4,
  maxHeight: 7.4,
  seed: 42,
  flatCenterRadius: 5.2,
  plateauHeight: 0,
});

// 2) 从 8-bit 灰度或 RGBA 像素数组加载
const loaded = Heightmap.fromPixels(grayscaleBytes, 65, 65, 64, 64, 0, 12, 1);

// 高度查询按与渲染网格一致的对角线 (0,0)-(1,1) 执行精确重心插值
const y = heightmap.getHeightAt(4.2, -3.5);
const normal = heightmap.getNormalAt(4.2, -3.5);
```

---

## 2. 分块 LOD、16 掩码零裂缝缝合与射线检测 (`Terrain`)

```ts
import { Terrain, TerrainModule, TERRAIN_TOKEN } from '@ure/terrain';

const terrain = new Terrain({
  id: 'alpine-valley',
  heightmap,
  chunkCells: 16,
  maxLod: 2,
  lodDistances: [14, 26],
  lodHysteresis: 1.5,
  // 可选：接入自定义分块流式加载策略 ITerrainChunkStreamer
});

// 每帧按相机位置与视锥更新 LOD、邻块约束（|lodA-lodB| <= 1）、16 掩码边界缝合与剔除
const stats = terrain.update(camera.position, camera.frustum);
for (const chunk of terrain.getVisibleChunks()) {
  // chunk.mesh 已按 (lod, stitchMask) 缓存，仅在切换时重建
}

// 2D 网格 DDA + Möller-Trumbore 精确三角形射线检测
const hit = terrain.raycast(ray, 200);
```

---

## 3. Splat Map 与 PBR 地形表面贴图 (`TerrainSplatMap`)

```ts
import { TerrainSplatMap } from '@ure/terrain';

const splat = new TerrainSplatMap(heightmap, {
  resolution: 256,
  sandMaxElevation: 0.14,
  snowMinElevation: 0.64,
  rockSlopeStart: 0.13,
});
const [sand, grass, rock, snow] = splat.getWeightsAt(x, z);
const maps = splat.buildSurfaceMaps(); // albedoRgba, normalRgba, metallicRoughnessRgba, occlusionRgba, splatRgba
```

---

## 4. 零过绘程序化大气天空 (`SkyRenderPass`)

- `ForwardRenderer` 管线顺序：`ShadowRenderPass` → `OpaqueRenderPass` → **`SkyRenderPass`** → `TransparentRenderPass` → `PostProcessRenderPass`。
- 启用方式：设置 `renderer.environment.sky.enabled = true`，太阳圆盘与米氏散射光晕自动跟随 `renderer.environment.sun.direction` 与 `sun.color`。
- 在不透明几何之后绘制远平面 `z = 1.0` 全屏三角形（`depthCompare = 'lequal'`、`depthWrite = false`），被地形或物体遮挡的像素经早期深度测试零过绘丢弃，同时兼容透视与正交相机。
