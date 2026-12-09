# `@ure/geometry`

Universal Realtime Engine 后端无关几何数据与程序化基础几何体包（遵守 [URE-TD-001 §10](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math']`
- 禁止引用材质、Shader、WebGL2 或 DOM。

## 公共能力

- 顶点属性布局与交错缓冲：`VertexBufferData`、`MeshPrimitive`、`Mesh`、`createInterleavedVertexBuffer`
- 程序化几何体：`createPlaneGeometry`、`createSpriteQuadGeometry`、`createBoxGeometry`、`createSphereGeometry`、`createCylinderGeometry`、`createConeGeometry`、`createCapsuleGeometry`
- 包围体计算：精确 `AABB` 与 `Sphere` 生成与缓存。
