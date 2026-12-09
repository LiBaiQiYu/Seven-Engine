# `@ure/assets`

Universal Realtime Engine 后端无关运行时资源加载、解析与引用计数缓存系统（遵守 [URE-TD-001 §15](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core', '@ure/geometry']`
- 零第三方运行时依赖，不耦合 WebGL2 或 DOM 全局类型。

## 公共能力

- 纯自研 glTF 2.0 / GLB 解析器：`parseGlb`、`parseGltfJson`、`buildGlbFromMesh`（支持多 Primitive、索引与非索引网格、缺失法线自动生成、材质参数与节点层级）
- 运行时资源管理：`AssetManager`（异步加载去重、引用计数缓存、失败恢复、未引用清理与统计）
- 引擎接入：`ASSETS_TOKEN`、`AssetsModule`
