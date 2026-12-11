# MOBA & Tactical Input / Interaction API Reference (`@ure/input`)

本文档说明 Seven-Engine（URE）`@ure/input` 中面向 MOBA、RTS、ARPG 的可复用语义输入与战术交互架构（[ADR-0028](../adr/0028-moba-tactical-input-and-interaction-framework.md)），包括全部默认预设键位、上下文优先级、施法模式与运行时定制 API。

---

## 1. 模块架构总览

| 组件                     | 说明                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `InputManager`           | 底层键鼠/触控状态采集与每帧不可变 `InputSnapshot`                                              |
| `bindDomInput`           | 结构化 DOM 适配器（支持 `preventContextMenu`、`ignoreEditableTargets`、`preventDefaultKeys`）  |
| `SemanticActionRouter`   | 多上下文优先级路由、UI/Chat/Shop 向下阻断、修饰键特异性匹配、运行时改键与冲突检测              |
| `MouseInteraction`       | LMB / RMB / MMB 独立按下/松开/点击/拖拽状态、UI 阻断守卫、边缘滚屏、小地图左右键解析           |
| `CameraInputController`  | 镜头输入驱动（方向键 / 边缘滚屏 / 中键拖屏 / 滚轮缩放 / `Y` 锁定 / `Space` 居中 / 小地图导航） |
| `TargetSelectionSystem`  | 右键上下文解析、Attack-Move 索敌优先级、`F1` 主英雄、`Tab` 切选、`1–9` / `Ctrl+1–9` 编队       |
| `UnitCommandDispatcher`  | 单位指令派发、Shift 指令队列及确定性 `evaluateUnitOrder`（Attack-Move / Hold / Stop）          |
| `AbilityInputController` | 可变数量技能栏、Normal Cast / Quick Cast / Quick Cast with Indicator / Self-Cast               |

---

## 2. 上下文栈与冲突消解优先级

上下文按 `priority` 从高到低依次求值；当 `blocksLowerContexts: true` 时，低优先级上下文不接收任何输入：

| Context ID     | Priority | `blocksLowerContexts` | 典型用途                                                                 |
| -------------- | -------: | :-------------------: | ------------------------------------------------------------------------ |
| `chat`         |      500 |        `true`         | 聊天输入中：仅响应 `Enter` 提交与 `Esc` 关闭，彻底拦截游戏操作           |
| `menu`         |      450 |        `true`         | 设置 / 暂停菜单：拦截局内指令，`Esc` 关闭菜单                            |
| `shop`         |      400 |        `true`         | 商店界面：`P` / `Esc` 关闭，阻断技能与移动指令                           |
| `ui`           |      300 |        `true`         | 通用模态面板 / 改键监听弹窗                                              |
| `targeting`    |      200 |        `false`        | 技能瞄准 / Attack-Move 选点：优先拦截 `LMB` 确认、`RMB` 与 `Esc` 取消    |
| `multi-select` |      150 |        `false`        | 多单位选中状态：`Tab` 切换当前子单位（否则穿透至 `gameplay` 打开计分板） |
| `gameplay`     |      100 |        `false`        | 常规局内控制（默认启用）                                                 |
| `spectator`    |       50 |        `false`        | 观战模式（镜头、计分板、截图，无单位指令）                               |

---

## 3. 内置默认预设键位表（QWERTY）

### 3.1 鼠标操作（两套预设通用）

| 输入               | 语义动作 / 行为                             | 说明                                                                      |
| ------------------ | ------------------------------------------- | ------------------------------------------------------------------------- |
| 左键点击 `LMB`     | `mouse.select` / `targeting.confirm`        | 选中单位/目标、UI 交互或确认瞄准施法                                      |
| 右键点击 `RMB`     | `mouse.contextCommand` / `targeting.cancel` | 上下文指令（敌→攻击、友→跟随、交互物→交互、地→移动、UI→忽略）；瞄准时取消 |
| 中键按住拖拽 `MMB` | `camera.drag`                               | 拖拽平移世界镜头                                                          |
| 滚轮上 / 下        | `MouseInteraction.wheelDeltaY`              | 镜头拉近 / 拉远                                                           |
| 鼠标贴近视口边缘   | `MouseInteraction.evaluateEdgeScroll`       | 边缘滚屏移动镜头                                                          |
| 小地图 + 左键      | `MinimapInteraction('camera-nav')`          | 镜头跳转 / 拖拽巡览地图                                                   |
| 小地图 + 右键      | `MinimapInteraction('world-command')`       | 直接向小地图坐标下达移动 / Attack-Move 指令                               |

### 3.2 键盘预设对比：`createDota2InputPreset()` vs `createLolInputPreset()`

| 类别                   | Action ID                                   | Dota 2 Style                   | League of Legends Style        |
| ---------------------- | ------------------------------------------- | ------------------------------ | ------------------------------ |
| 技能 1–3               | `ability.slot1` / `slot2` / `slot3`         | `Q` / `W` / `E`                | `Q` / `W` / `E`                |
| 技能 4–5 / 召唤师技能  | `ability.slot4` / `slot5`                   | `D` / `F`                      | `D` / `F`                      |
| 终极技能               | `ability.ultimate`                          | `R`                            | `R`                            |
| 物品栏 1–6             | `item.slot1` .. `item.slot6`                | `Z` `X` `C` `V` `B` `N`        | `1` `2` `3` `4` `5` `6`        |
| 传送 / 特殊物品        | `item.special`                              | `T`                            | `T`                            |
| 攻击移动               | `unit.attackMove`                           | `A`                            | `A`                            |
| 强制移动               | `unit.move`                                 | `M`                            | `M`                            |
| 停止当前动作           | `unit.stop`                                 | `S`                            | `S`                            |
| 原地保持               | `unit.holdPosition`                         | `H`                            | `H`                            |
| 选中主英雄             | `unit.selectHero`                           | `F1`                           | `F1`                           |
| 切换多选单位           | `unit.cycleSelected`                        | `Tab`（`multi-select` 上下文） | `Tab`（`multi-select` 上下文） |
| 召回编队               | `unit.controlGroup1..9`                     | `1`–`9`                        | `7`–`9`                        |
| 分配编队               | `unit.assignControlGroup1..9`               | `Ctrl+1`–`Ctrl+9`              | `Ctrl+1`–`Ctrl+9`              |
| 方向键平移镜头         | `camera.panUp/Down/Left/Right`              | `↑` `↓` `←` `→`                | `↑` `↓` `←` `→`                |
| 镜头锁定开关           | `camera.toggleLock`                         | `Y`                            | `Y`                            |
| 临时居中英雄           | `camera.focusHero`                          | `Space`                        | `Space`                        |
| 计分板                 | `ui.scoreboard`                             | `Tab`                          | `Tab`                          |
| 队内 / 全体聊天        | `ui.teamChat` / `ui.allChat`                | `Enter` / `Shift+Enter`        | `Enter` / `Shift+Enter`        |
| 回城                   | `unit.recall`                               | `Alt+B`                        | `B`                            |
| 信号轮盘 / 撤退信号    | `ui.pingWheel` / `ui.dangerPing`            | `G` / `Alt+V`                  | `G` / `V`                      |
| 商店 / 暂停菜单 / 截图 | `ui.shop` / `ui.menu` / `system.screenshot` | `P` / `Esc` / `F12`            | `P` / `Esc` / `F12`            |

---

## 4. 快速接入与运行时定制示例

```ts
import {
  AbilityInputController,
  CameraInputController,
  InputManager,
  MOBA_ACTIONS,
  MouseInteraction,
  SemanticActionRouter,
  TargetSelectionSystem,
  UnitCommandDispatcher,
  bindDomInput,
  createDota2InputPreset,
  createLolInputPreset,
} from '@ure/input';

const input = new InputManager();
const mouse = new MouseInteraction({ dragThresholdPx: 6 });
const router = new SemanticActionRouter().applyPreset(createDota2InputPreset());
const cameraInput = new CameraInputController({ edgeScrollEnabled: true, edgeMarginPx: 18 });
const selection = new TargetSelectionSystem();
const commands = new UnitCommandDispatcher();

// 可变技能数量（无需假定 6 个技能）
const abilities = new AbilityInputController({
  defaultCastMode: 'quick-cast-indicator',
  slots: [
    {
      slotId: 'q',
      actionId: MOBA_ACTIONS.abilitySlot1,
      abilityId: 'arcane-bolt',
      targetType: 'point-target',
      range: 18,
    },
    {
      slotId: 'w',
      actionId: MOBA_ACTIONS.abilitySlot2,
      abilityId: 'void-nova',
      targetType: 'no-target',
      radius: 6.5,
    },
    {
      slotId: 'e',
      actionId: MOBA_ACTIONS.abilitySlot3,
      abilityId: 'aegis',
      targetType: 'unit-target',
      allowSelfCast: true,
      range: 12,
    },
    {
      slotId: 'r',
      actionId: MOBA_ACTIONS.abilityUltimate,
      abilityId: 'tempest',
      targetType: 'point-target',
      range: 22,
      radius: 5.5,
    },
  ],
});

// 运行时一键切换预设或改键
router.applyPreset(createLolInputPreset());
router.rebindAction('gameplay', MOBA_ACTIONS.abilityUltimate, [
  { device: 'keyboard', code: 'KeyT', allowExtraModifiers: true },
]);

// 打开商店或聊天时自动屏蔽 gameplay 输入
router.setContextActive('shop', true);
router.setContextActive('chat', true);
```
