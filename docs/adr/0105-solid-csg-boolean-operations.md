# ADR-0105: `@ure/geometry` 实体 CSG 布尔运算内核（双精度迭代 BSP）

- **Status:** Accepted
- **日期**: 2026-12-19
- **关联范围**: `packages/geometry`

## 背景

在机箱外壳打孔、散热开槽、倒角腔体与通用参数化建模场景中，仅依赖 2D 带孔挤出难以表达斜交切割、圆柱/球体与多面体的三维交并差运算。仓库坚持零第三方运行时依赖、严格 TypeScript 与无头确定性执行，因此需要在 `@ure/geometry` 内置独立且数值可靠的实体 CSG 内核。

## 决策

1. **模块拆分（一文件一职责）**
   - `packages/geometry/src/csg-bsp.ts`：双精度（IEEE 754 `Float64`）多边形与平面表达、共面/跨面分类分割、`pickSplitPlane` 均衡划分启发式（最多采样 16 个候选面，最小化 `|front - back| + spanning * 2`）以及**全迭代**（显式栈）`CsgBspNode`（`build` / `clipPolygons` / `clipTo` / `invert` / `allPolygons`），防止曲面网格触发调用栈溢出。
   - `packages/geometry/src/csg.ts`：AABB 不相交/空输入快速路径、并/差/交标准 BSP 布尔恒等式、`computeMeshSignedVolume`（散度定理 Float64 有向体积）、不可变链式封装 `CsgSolid` 以及便捷函数 `csgUnion` / `csgSubtract` / `csgIntersect` / `csgOperation`。

2. **数值稳健性与属性保留**
   - 输入 `Float32Array` 顶点在进入 BSP 前提升为 `Float64`，分裂时同步线性插值并归一化 `NORMAL`、`TEXCOORD_0`；`invert()` 时翻转顶点绕序、平面与法线。
   - 保留 `CsgBspNode.plane` 结构即使 `node.polygons` 被裁空，确保 `A - A = ∅`、不相交 `A ∩ B = ∅` 与贴合共面去重严格成立。
   - 过滤重合顶点（`dist² <= 1e-16`）与退化微三角形（`area² * 4 <= 1e-22`），输出通过 `createInterleavedVertexBuffer` 与 `createIndexArray` 生成标准 `Mesh` / `MeshPrimitive`。
   - 仅当输入属性包含 `float32` `POSITION` 且拓扑为 `'triangles'` 时参与运算；缺失法线时自动使用几何面法线，默认不重算硬边法线，亦可通过 `recomputeNormals: true` 切换为平面法线。

3. **打包体积边界**
   - CSG API 从 `@ure/geometry` 根入口导出，不自动再导出至独立轻量门面 `@ure/graphics`，避免推高 `seven-graphics.min.js` gzip 预算。

## 验证与回退

- 验证契约测试 `packages/geometry/tests/csg.contract.test.ts`：覆盖容斥定理体积恒等式、不相交、共面贴合、完全重合、共享三平面角缺口、嵌套空腔、斜交旋转切割、圆柱通孔、球体相交、多步链式 `CsgSolid` 及退化/空输入边界。
- 已知边界：高面数曲面布尔的精度与拓扑闭合受输入网格水密性与 `epsilon`（默认 `1e-5`）约束；极端共面薄片仍建议通过适度超出贯穿量（over-cut）建模。如后续引入精确有理数/安排（mesh arrangement）内核，可保持 `CsgSolid` 与 `csg*` 公共契约无损替换。
