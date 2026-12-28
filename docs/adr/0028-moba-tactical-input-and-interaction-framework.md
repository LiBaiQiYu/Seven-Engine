# ADR-0028: 可复用 MOBA / RTS 语义输入与战术交互框架（`@ure/input`）

- **Status:** Accepted
- 日期：2026-12-11
- 关联规范：[URE-TD-001 §17](../architecture/URE-TD-001.md)、[ADR-0004](./0004-m1-rendering-and-subsystem-boundaries.md)、[MOBA Input API 参考](../api/moba-input-interaction.md)

## 背景与问题

早期 `@ure/input` 仅提供底层键鼠/触控状态机 `InputManager` 与平面映射表 `ActionMap`。随着《第七世界（The Seven World）》等 MOBA / RTS / ARPG 实时项目演进，业务层需要一套**引擎级、后端无关、可配置、可运行时改键**的高层战术输入与交互框架，统一解决以下问题：

1. **语义化动作与上下文隔离**：聊天（`chat`）、商店（`shop`）、菜单（`menu`）、模态 UI（`ui`）、技能瞄准（`targeting`）、多单位编队（`multi-select`）、局内操作（`gameplay`）与观战（`spectator`）之间必须存在显式优先级与向下阻断机制，杜绝 UI/输入法状态下操作泄漏到游戏世界。
2. **修饰键特异性与冲突消解**：`Ctrl+1..9`（编队）与 `1..9`（召回编队 / LoL 物品栏）、`Shift+Enter`（全员聊天）与 `Enter`（队内聊天）、`Alt+Q`（自我施法）与 `Q`（常规施法）必须无冲突共存；同键在不同风格预设下通过显式上下文优先级与预设配置区分。
3. **独立鼠标交互语义**：区分左/右/中键按下、松开、点击（`< dragThresholdPx`）与拖拽，统一支持边缘滚屏（Edge Scrolling）、中键拖屏、滚轮缩放、UI 穿透拦截以及小地图左键导航 / 右键下达世界指令。
4. **标准 MOBA 指令与多模式施法**：右键上下文解析（敌人→攻击、友军→跟随、可交互物→交互、地面→移动、UI→拦截）、Attack-Move（索敌→接战→消灭后恢复前往原目标点）、Stop、Hold Position、Shift 队列，以及不假设固定技能数量的可变技能栏与四种施法模式（Normal Cast / Quick Cast / Quick Cast with Indicator / Self-Cast）。

## 架构决策

在严格遵守 `AGENTS.md` 单向依赖 DAG（`@ure/input` 仅允许依赖 `[@ure/math, @ure/core]`，禁止依赖 DOM 全局类型、`@ure/camera`、`@ure/scene`、`@ure/renderer-*` 或任何具体游戏业务）的前提下，在 `packages/input/src/` 新增 6 个低耦合子模块：

| 模块文件                   | 核心导出                                                                               | 职责                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `input-context.ts`         | `SemanticActionRouter`, `InputContextConfig`, `InputBinding`, `InputPreset`            | 优先级上下文栈、`blocksLowerContexts` 阻断、修饰键特异性匹配、运行时改键与冲突检测                            |
| `mouse-interaction.ts`     | `MouseInteraction`, `MouseButtonState`, `EdgeScrollResult`, `MinimapInteraction`       | 左/右/中键独立点击与拖拽判定、UI 阻塞守卫、视口边缘滚屏、小地图左右键分离                                     |
| `target-selection.ts`      | `TargetSelectionSystem`, `resolveRightClickContext`, `acquireAttackMoveTarget`         | 右键上下文解析、可配置优先级 Attack-Move 索敌、主英雄/多选切换与 1–9 编队管理                                 |
| `unit-commands.ts`         | `UnitCommandDispatcher`, `evaluateUnitOrder`, `UnitCommand`                            | 单位指令派发、Shift 指令队列、纯确定性 Attack-Move / Hold / Stop 状态机求值                                   |
| `ability-input.ts`         | `AbilityInputController`, `AbilitySlotConfig`, `AbilityCastMode`                       | 可变槽位技能输入、Normal / Quick / Quick+Indicator / Alt Self-Cast / Esc·RMB 取消                             |
| `tactical-camera-input.ts` | `CameraInputController`, `CameraInputFrame`                                            | 与 `@ure/camera` 解耦的镜头输入驱动（方向键 + 边缘滚屏 + 中键拖拽 + 滚轮 + `Y` 锁定 + `Space` 居中 + 小地图） |
| `moba-presets.ts`          | `MOBA_ACTIONS`, `createDota2InputPreset`, `createLolInputPreset`, `formatInputBinding` | 两套内置零冲突键位预设（Dota 2 Style / League of Legends Style）与键帽格式化工具                              |

### 解耦策略

- **零 `@ure/camera` 依赖**：`CameraInputController` 输出纯数据 `CameraInputFrame`，调用方直接传入 `@ure/camera` 的 `TopDownCameraController.update(...)`，保持严格单向依赖。
- **零 DOM 依赖**：`bindDomInput` 仅通过结构化接口可选开启 `preventContextMenu`、`ignoreEditableTargets` 与 `preventDefaultKeys`，所有核心逻辑在 Node / Vitest 无头环境下 100% 确定性运行。
- **零游戏强绑定**：目标实体、技能槽位、队伍阵营、冷却与伤害均通过纯数据契约 `TargetableEntity` / `AbilitySlotConfig` / `UnitCommand` 传递，可直接复用于 MOBA、RTS、ARPG 等实时品类。

## 验证与后果

- **正面影响**：消除业务层手写散乱 `keydown`/`pointerdown` 监听；支持 Dota 2 与 LoL 键位一键切换及玩家运行时改键；通过 `findConflicts()` 自动保证预设零键位冲突。
- **回归保障**：新增 `packages/input/tests/moba-input.test.ts`（单元测试）与 `tests/integration/moba-input-camera-interaction.test.ts`（`@ure/input` + `@ure/camera` 无头联调集成测试）。
