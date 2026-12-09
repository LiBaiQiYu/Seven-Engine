# `@ure/ecs`

Universal Realtime Engine (URE) 的通用轻量稀疏集 ECS 运行时（遵循 [URE-TD-001 §7.1](../../docs/architecture/URE-TD-001.md) 与 [ADR-0012](../../docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)）。

## 核心能力

- **代际实体句柄（Generational `EntityId`）**：20-bit 索引 + 12-bit 代际计数，零对象分配且杜绝悬空实体误用。
- **稀疏集存储（`ComponentStore<T>`）**：`O(1)` 增删查与连续密集数组迭代（Swap-and-Pop 零空洞）。
- **零 GC 多组件查询**：自动选择最小组件池驱动遍历，支持 `forEach1` / `forEach2` / `forEach3` / `forEach4` 与通用 `query(...)`。
- **延迟命令缓冲（`CommandBuffer`）**：支持在系统迭代中安全排队实体创建/销毁与组件变更。
- **双阶段调度与快照序列化**：支持 `fixedUpdate` / `update` 优先级调度、`Serializable<EcsWorldSnapshot>` 及 `EcsModule` (`ECS_TOKEN`)。
