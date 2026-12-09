# `@ure/core`

Universal Realtime Engine 核心基础设施层（遵守 [URE-TD-001 §5](../../docs/architecture/URE-TD-001.md)、[ADR-0002](../../docs/adr/0002-monorepo-conventions.md) 与 [ADR-0003](../../docs/adr/0003-ai-native-low-coupling-and-responsive-architecture.md)）。

## 设计原则

- **零第三方运行时依赖、零平台类型泄漏**：纯 ES2022 实现，不引用 DOM、WebGL2、UI 框架或具体渲染/物理实现。
- **零全局可变单例**：所有状态归属具体 `Engine` 实例，支持同进程多引擎实例隔离运行。
- **强类型低耦合依赖倒置**：子系统通过 `ModuleToken<T>` 声明 `provides` / `requires` 契约，支持任意模块（如 Physics、Renderer Backend）在不改动调用方的前提下独立升级或整体替换。
- **全尺寸设备与移动端优先**：内置无 DOM 耦合的 `ViewportMetrics`、`SafeAreaInsets`、`QualityProfile` 与 `DynamicResolutionController`。

## 依赖规则

- 允许内部依赖：`[]`
- 允许第三方运行时依赖：`[]`

## 公共能力

- 生命周期与协调：`Engine`、`EngineContext`、`FrameDriver`（`ManualFrameDriver`、`ScheduledFrameDriver`）
- 低耦合模块管理：`ModuleManager`、`EngineModule`、`ModuleToken<T>`、`createModuleToken`
- 时间系统：`TimeSystem`、`Clock`（`SystemClock`、`ManualClock`）
- 通信与日志：`EventBus<TEvents>`（低频事件）、`Logger`、`ConsoleLogSink`、`MemoryLogSink`
- 性能与资源：`ObjectPool<T>`、`ManagedResource`、`DisposableRegistry`
- 多端显示与能力：`ViewportMetrics`、`QualityProfile`、`DynamicResolutionController`、`CapabilityRegistry`
- 联机/序列化基础：`Serializable<TState>`、`SimulationSnapshot<TState>`

## 验证命令

```bash
pnpm --filter @ure/core test
```
