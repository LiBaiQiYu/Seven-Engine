# `@ure/scene`

Universal Realtime Engine 通用空间场景图系统（遵守 [URE-TD-001 §7.2](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 禁止依赖具体 Renderer、Physics 实现及任何游戏业务规则。

## 公共能力

- 层级节点：`SceneNode`（父子关系、环检测、局部/世界变换脏标记传播、启停与可见性继承、局部/世界 `AABB` 包围体）
- 场景容器：`Scene`（索引查找、批量更新世界矩阵、零分配可见渲染项收集、序列化/反序列化快照）
- 引擎模块接入：`SCENE_TOKEN`、`SceneModule`
