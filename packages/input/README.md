# `@ure/input`

Universal Realtime Engine 统一输入抽象层与可复用 MOBA / RTS / ARPG 战术交互框架（遵守 [URE-TD-001 §17](../../docs/architecture/URE-TD-001.md)、[ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md) 与 [ADR-0028](../../docs/adr/0028-moba-tactical-input-and-interaction-framework.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 核心状态机不依赖 DOM 全局类型、渲染后端或具体游戏规则，通过结构化接口 `bindDomInput` 隔离浏览器事件。

## 公共能力

- **基础输入状态**：`InputManager`（Keyboard / Mouse / Touch / Pointer、双指捏合手势 `PinchGesture`、按帧清零增量、不可变模拟快照 `InputSnapshot`）、`ActionMap`、`bindDomInput`、`INPUT_TOKEN` / `InputModule`
- **语义化上下文路由**：`SemanticActionRouter`（`gameplay` / `targeting` / `multi-select` / `ui` / `shop` / `chat` / `menu` / `spectator` 优先级上下文栈、修饰键特异性、运行时改键与冲突检测）
- **鼠标战术交互**：`MouseInteraction`（左/右/中键点击与拖拽区分、UI 阻断守卫、视口边缘滚屏、小地图左右键分离）
- **镜头与单位控制**：`CameraInputController`、`TargetSelectionSystem`（右键上下文解析、Attack-Move 索敌、编队管理）、`UnitCommandDispatcher`（Attack-Move / Hold / Stop / Shift 队列）、`AbilityInputController`（可变技能栏与 Normal / Quick / Quick+Indicator / Self-Cast）
- **零冲突预设**：`createDota2InputPreset()`、`createLolInputPreset()`、`formatInputBinding()`（完整键位文档见 [docs/api/moba-input-interaction.md](../../docs/api/moba-input-interaction.md)）
