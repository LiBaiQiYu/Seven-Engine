# ADR-0101: `@ure/geometry` 扩展顶点属性、参数化体素、拓扑工具与空间加速升级

- **Status:** Accepted
- **Date:** 2026-12-19
- **关联**：[ADR-0098](./0098-anisotropy-polygon-offset-and-geometry-ops.md)、[ADR-0099](./0099-alpha-mask-shadows-transparent-instancing-srgb-and-bvh.md)

## 决策

全部新增 API 保持向后兼容（旧函数签名与默认返回不变）：

1. **扩展顶点语义与工具**（`types.ts`、`vertex-utils.ts`、`uv-weld.ts`）：
   - 新增 `TEXCOORD_1`（`location = 12`，避开 `7..11` 实例化槽位，落在 WebGL2/WebGPU 16 属性最小保证内）。
   - 提供 `createExtendedVertexBuffer`（`POSITION/NORMAL/TEXCOORD_0/TANGENT/COLOR_0/TEXCOORD_1`）、`generateTangents`、`quantizeNormalizedAttribute`、`createWireframeIndices`、`cleanDegenerateTriangles`、`weldVertices` 及盒/平面/柱面 UV 投影与缩放。
2. **体素与建模扩展**（`primitives-flat.ts`、`primitives-curved.ts`、`extrude-shape.ts`、`shape-2d.ts`、`lathe-loft.ts`）：
   - `Box` 分段与 UV 缩放；`Plane` 六方向朝向与 UV 缩放；`Sphere` 球冠/楔形范围；`Cylinder` `heightSegments`、扇形范围、单端开口与 `x/y/z` 轴向。
   - `extrudeShape2D` 支持独立 `bevelThickness` / `bevelSize` 与多段圆角 `bevelSegments`。
   - 新增 Sutherland–Hodgman `clipPolygon2D`、2D 圆弧/二次/三次贝塞尔、基础 SVG Path 解析 `svgPathToLoops2D`、线性/网格实例矩阵生成、`createLatheGeometry`、`createLoftGeometry`。
3. **拓扑与空间加速**（`mesh-normals.ts`、`mesh-ops.ts`、`bounds-advanced.ts`、`bvh.ts`、`tlas.ts`）：
   - 新增按折角拆分硬边的 `computeCreasedNormals` 与 `subdivideMeshMidpoint`。
   - `transformMeshPrimitive` 保留并变换 `TANGENT`（在 `det < 0` 时翻转手性 `w`）、`COLOR_0`、`TEXCOORD_1`。
   - 新增 `OBB`、`computeConvexHull`、`refitMeshBVH` 以及世界空间两级加速 `createTLASInstance` / `intersectSceneTLAS`。
