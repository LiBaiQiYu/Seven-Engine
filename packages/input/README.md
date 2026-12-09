# `@ure/input`

Universal Realtime Engine 统一输入抽象层（遵守 [URE-TD-001 §17](../../docs/architecture/URE-TD-001.md) 与 [ADR-0004](../../docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)）。

## 依赖规则

- 允许内部依赖：`['@ure/math', '@ure/core']`
- 核心状态机不依赖 DOM 全局类型，通过结构化接口 `bindDomInput` 隔离浏览器事件。

## 公共能力

- 统一输入状态：`InputManager`（Keyboard / Mouse / Touch / Pointer、双指捏合手势 `PinchGesture`、按帧清零增量、不可变模拟快照 `InputSnapshot`）
- 可配置按键映射：`ActionMap`
- 平台适配器：`bindDomInput`
- 引擎模块：`INPUT_TOKEN`、`InputModule`
