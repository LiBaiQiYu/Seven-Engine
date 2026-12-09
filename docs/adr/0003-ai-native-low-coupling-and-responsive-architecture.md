# ADR-0003: 面向高性能、多尺寸设备兼容、低耦合可扩展与 AI 强代码能力的架构规范

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related Docs:** [URE-TD-001](../architecture/URE-TD-001.md), [ADR-0001](./0001-math-conventions.md), [ADR-0002](./0002-monorepo-conventions.md)

## Context

URE 定位为长期演进的通用实时游戏引擎，需要同时满足四个关键工程诉求：

1. **高性能**：面向移动端与桌面端实时渲染与物理模拟，拒绝热路径隐式 GC 与无约束抽象开销。
2. **多尺寸设备兼容**：无缝适配小屏竖屏手机、全面屏刘海/安全区、折叠屏、平板、高 DPI 屏幕与超宽桌面显示器。
3. **模块极低耦合与可升级/可替换**：特别是物理引擎（未来可能替换 BroadPhase、升级 Solver、引入 Worker/SIMD/WASM）以及渲染后端、音频、资源、动画等模块，必须能在不牵连上层业务或其他子系统的前提下独立演进或整体替换。
4. **面向 AI 强代码能力设计**：随着 AI 编码能力持续增强，仓库结构、接口契约、校验工具与测试体系应当最大化降低 AI 的上下文负担与误改风险，使 AI 能够高速、安全、可验证地迭代和重构任意模块。

## Decision

### 1. 高性能工程纪律（Performance by Design）

- **冷热路径严格分离**：
  - 热路径（每帧渲染提交、视锥剔除、变换传播、固定步长物理积分、碰撞检测、粒子更新）严禁使用 `EventBus` 做逐实体通信，严禁隐式分配临时对象或闭包。
  - 冷路径（引擎初始化、模块注册、配置变更、设备尺寸变化、资源加载/卸载）采用清晰事件与强类型接口。
- **面向数据与零 GC 设施**：
  - 在 `@ure/core` 提供轻量 `ObjectPool<T>`，与 `@ure/math` 的 `out` 参数 / `Float32Array` 配合，形成全引擎统一的无 GC 热点编程范式。
  - 每个里程碑必须维护可运行的微基准测试（`tests/performance/*.bench.ts`），作为后续重构与 AI 迭代的性能回归基线。

### 2. 多尺寸设备与响应式显示契约（Device & Viewport Agnosticism）

- 在 `@ure/core` 建立与 DOM/浏览器解耦的显示与质量契约（`ViewportMetrics`、`QualityProfile`、`DynamicResolutionController`）：
  - 区分 **逻辑尺寸（Logical CSS px）**、**受控像素比（Effective DPR = min(devicePixelRatio, maxDpr)）** 与 **实际渲染缓冲尺寸（Physical RenderBuffer px）**。
  - 显式表达 **横竖屏方向（Orientation）**、**宽高比（Aspect Ratio）**、**安全区边距（SafeAreaInsets）** 与 **分辨率缩放因子（RenderScale）**。
  - 任何系统（Camera、Renderer、UI/HUD 适配、输入坐标转换）禁止写死固定宽高比（如 16:9）或直接读取 `window.innerWidth`；统一消费 `ViewportMetrics` 快照。
  - 质量档位（`performance` / `balanced` / `quality`）与动态分辨率缩放策略从 M0 即纳入核心配置契约，确保低端移动设备与高分屏桌面设备均有一致的降级/自适应机制。

### 3. 极低耦合与可替换模块架构（Contract-First & Port-Adapter）

- **强类型模块令牌（`ModuleToken<T>`）与依赖倒置**：
  - 模块间依赖通过强类型 `ModuleToken<T>` 声明与解析，禁止字符串强转或依赖具体实现类。
  - 未来每个重型子系统（物理、渲染、音频、资源、地形、动画）拆分为：
    1. **稳定公共契约（Contract / Port）**：纯接口 + 扁平数据结构（例如物理的 `PhysicsWorldContract`、`ColliderDesc`、`RaycastHit`、`BodyTransformView`）。
    2. **可插拔内部实现（Implementation）**：如物理引擎内部将 `BroadPhase`、`NarrowPhase`、`CollisionSolver`、`Integrator`、`ForceField` 全部接口化，允许单独替换任意子阶段（如 `SpatialHash -> DynamicBVH`、`Impulse -> XPBD`、`CPU -> Worker/WASM`）。
    3. **独立同步桥接层（Bridge / Adapter）**：例如 `Physics <-> Scene` 变换同步作为独立适配层，物理模块永远不引用 Scene 或 Renderer，Scene 也永远不引用 Physics。
- **组合优先于继承**：禁止超过 2 层的深继承树；优先使用扁平数据结构、纯函数和组合模块。

### 4. 面向 AI 强代码能力的仓库架构（AI-Native Engineering）

- **单文件高内聚、小上下文窗口友好**：
  - 严格执行“一文件一职责”，单个源文件建议控制在 **100–300 行**（超过 400 行由自动化检查提示拆分），禁止“上帝文件”。
  - 目录扁平直观，命名与概念一一对应，AI 只需读取目标文件、其接口契约与对应测试即可完成精准修改。
- **机器可验证的架构护栏（Automated Architecture Guardrails）**：
  - 在 `tools/check-architecture.mjs` 中以脚本形式固化架构规则，并接入统一的一键门禁命令 `pnpm verify`：
    1. 包依赖白名单（DAG）校验与循环依赖检测；
    2. 禁止跨包深路径导入（必须通过包根公共出口）；
    3. 禁止 `WebGL2` / `WebGL` / DOM 类型泄漏到 `@ure/math` 与 `@ure/core`；
    4. 单文件行数预算与公共导出卫生检查；
    5. 联动 `typecheck`（TypeScript Strict）+ `lint`（禁止 `any`）+ `test`（单元/契约/集成测试）。
- **契约测试（Contract Tests）驱动安全重构**：
  - 针对关键公共接口编写黑盒行为契约测试（`*.contract.test.ts`）。未来更强 AI 重写底层算法或更换物理/渲染实现时，只要通过契约测试 + 性能基准，即可证明行为兼容且无性能退化。
- **无头确定性优先（Headless-First Determinism）**：
  - 所有非纯 GPU 渲染核心模块（Math、Core、ECS、Scene、Physics、Animation）必须支持在 Node.js / Vitest 中无浏览器快速运行，借助可注入 `Clock`、`SeededRandom`、`ManualFrameDriver` 实现秒级全量回归。
- **根目录 `AGENTS.md` 宪法**：
  - 维护高信噪比的 [AGENTS.md](../../AGENTS.md)，为任意 AI Agent 提供仓库地图、依赖矩阵、性能禁忌、验证命令与改动规范。

## Consequences

### Positive

- 模块升级与替换成本极低：物理引擎、渲染后端、资源加载等重型模块可在不改动外部调用方的前提下持续迭代升级。
- AI 辅助迭代速度快且风险可控：机器校验门禁（`pnpm verify`）+ 小文件局部性 + 契约测试大幅降低回归风险。
- 从 M0 起即内置多尺寸设备与高 DPI 适配模型，避免后期强行改造移动端兼容。

### Trade-offs & Risks

- 需要维护契约接口、架构检查脚本和 `AGENTS.md` 与实际代码的同步。
- **缓解措施**：将架构检查脚本纳入 `pnpm verify` 必跑门禁；保持接口精简务实，仅为真实存在的系统边界建抽象，避免无意义空壳层。

## Alternatives Considered

- **仅在文档中口头约定低耦合与代码规范**：随着仓库扩大及多次 AI 迭代，纯文档约束极易漂移失效，因此必须转化为自动化门禁与强类型契约。
- **前期直接把所有模块都做成动态插件注册中心**：会造成不必要的复杂度与运行时开销；通过静态强类型 `ModuleToken<T>` + 清晰包边界即可在零额外热路径开销下实现同等解耦效果。
