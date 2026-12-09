# `@ure/core` API 参考

> 规范依据：[URE-TD-001 §5, §19, §20](../architecture/URE-TD-001.md)、[ADR-0002](../adr/0002-monorepo-conventions.md)、[ADR-0003](../adr/0003-ai-native-low-coupling-and-responsive-architecture.md)  
> 导出入口：`packages/core/src/index.ts`

---

## 1. 架构定位与零耦合边界

`@ure/core` 为纯 ES2022 零第三方依赖底座，不引入任何 DOM、WebGL2、UI 框架、渲染或物理具体实现；允许同进程创建多个完全隔离的 `Engine` 实例。

---

## 2. 核心模块说明

### 2.1 `Engine` 与生命周期状态机

状态流转：`uninitialized -> initializing -> initialized -> running <-> paused -> disposing -> disposed`（初始化失败进入 `failed` 并自动逆序回滚已初始化模块）。

- `registerModule(module)`: 注册子系统模块（仅限 `uninitialized` 状态）。
- `initialize()`: 按依赖与服务令牌拓扑排序执行异步初始化。
- `start()` / `pause()` / `resume()`: 启停主循环；`resume()` 自动清空时间累加器并重置帧时间戳，避免切后台恢复时产生时间突刺。
- `tick(rawDeltaSeconds?)`: 执行单帧闭环（0..N 次 `fixedUpdate` → `update` → `render(alpha)` → 可选动态分辨率评估）。
- `resizeViewport(input)` / `setQualityTier(tier, overrides?)` / `setManualRenderScale(scale)`: 全尺寸设备与质量档位热切换，自动派发 `display:resized` / `display:quality-changed`。
- `setModuleEnabled(name, enabled)`: 运行时独立启停指定模块。
- `dispose()`: 停止驱动、逆序释放模块（容错收集异常不中断其余清理）、逆序释放引擎级资源；幂等安全。

### 2.2 `ModuleToken<T>` 与 `ModuleManager`（极低耦合核心）

- `createModuleToken<TContract>(id, description?)`: 定义强类型服务契约令牌。
- `EngineModule`:
  - `provides?: readonly ModuleToken<unknown>[]` — 声明本模块对外提供的契约令牌；
  - `requires?: readonly ModuleToken<unknown>[]` — 声明本模块依赖的契约令牌（拓扑排序自动绑定到提供方模块，无需知道提供方具体类名或模块名）；
  - `dependencies?: readonly string[]` — 可选显式模块名依赖；
  - `initialize(context)`、`fixedUpdate?(fixedDt)`、`update?(dt)`、`render?(alpha)`、`dispose()`。
- **可替换性保证**：未来升级或更换物理引擎（如 `Euler -> Verlet -> Worker/WASM`）或渲染后端（`WebGL2 -> WebGPU`）时，仅需在组合根注册新提供方模块，所有消费方零改动。

### 2.3 `TimeSystem` 与可注入 `Clock`

- `Clock`（`SystemClock` / `ManualClock`）：将模拟时钟与浏览器时钟解耦，支持无头 100% 确定性测试。
- `TimeSystem`：默认 `fixedDeltaTime = 1/60s`、`maxFrameDelta = 0.1s`、`maxFixedStepsPerFrame = 5`；同时提供 `simulationTime`、`fixedTickCount`（明确 Simulation Tick）、`alpha`（渲染插值因子）、`timeScale`、防 Spiral of Death 与暂停/异常输入保护。

### 2.4 多尺寸设备适配与动态分辨率（`display.ts`）

- `QUALITY_PRESETS`: 内置 `performance` / `balanced` / `quality` 三档只读预设。
- `computeViewportMetrics(input, profile, renderScale)`: 从逻辑宽高、`devicePixelRatio`、`SafeAreaInsets` 计算受控 `effectiveDpr`、`physicalWidth/Height`（保证 ≥ 1）、`aspectRatio`、`orientation`（`portrait | landscape | square`）与 `safeWidth/safeHeight`。
- `DynamicResolutionController`: 基于指数平滑帧时间 + 冷却滞回自动调节内部 `renderScale`，支持手动锁定与恢复自动调节。

### 2.5 通信、日志、对象池、资源与能力

- `EventBus<TEvents>`: 类型安全低频事件总线；派发期间支持 Copy-on-Write 安全增删监听，常规派发零临时数组分配。**严禁用于逐实体每帧热点数据传播。**
- `Logger` + `ConsoleLogSink` / `MemoryLogSink`: 支持 `child(scope)` 与父子共享日志级别。
- `ObjectPool<T>`: 热路径通用零 GC 对象池，提供 `prewarm`、`acquire`、`release`、`clear` 与统计 `getStats()`。
- `ManagedResource` & `DisposableRegistry`: 引用计数防误释（`ResourceInUseError`）、防释后复用（`ResourceDisposedError`）、`lost`/`active` 状态追踪与严格 LIFO 逆序销毁。
- `CapabilityRegistry`: 运行时能力探测 + 多后端键值能力注册（零 WebGL2/DOM 类型泄漏）。
- `Serializable<TState>` / `SimulationSnapshot<TState>`: 为未来联机回放与状态同步预留快照契约。
