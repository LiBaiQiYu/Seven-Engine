# Seven World — V1 核心系统架构与数据结构设计（v0.1 Living）

> **关联设计总纲**：[01-design-blueprint.md](./01-design-blueprint.md)  
> **文档性质**：活文档（概念契约与架构边界，零源码实现）。  
> **核心目标**：在不复用旧 `apps/the-seven-world/` 地图、模型与代码的前提下，确保 Seven World 从 Day 1 具备 **无头确定性、单一数据源白模管线、Seven Engine 零业务污染、平滑可扩展至三路 MOBA** 的工程骨架。

---

## 1. 独立工程落位与 Zero-Legacy 边界

### 1.1 目录与物理隔离 `[Invariant]`

M0 启动时，新建独立工作区包 **`apps/seven-world/`**（包名例如 `@seven-world/v1` 或 `@ure/app-seven-world`，按实际 workspace 规范确定）：

- **完全隔离** 旧展示原型 `apps/the-seven-world/`（保留作官网现有展示，不再往里堆新玩法）；
- **严格五层单向依赖**（禁止逆向引用，禁止循环依赖）：

```text
apps/seven-world/src/
  data/       纯声明式配置表（MapBlueprint / GameModeConfig / Hero / Ability / Item / Augment / VisualSpec）
              └─ 零运行时依赖，可被 Node / Vitest / 编辑器直接导入
  sim/        纯无头 30Hz 确定性模拟内核（零 DOM、零 WebGL/WebGPU、零渲染对象）
              └─ 仅依赖 data/ + @ure/math + @ure/core + @ure/ecs + @ure/nav + @ure/terrain(纯高度/视野)
  render/     表现与场景适配器（消费 WorldSnapshot + CombatEvent[]，驱动 Seven Engine 渲染）
              └─ 负责 Stage 0 程序化白模生成、插值同步、VFX、音频、镜头与战争迷雾纹理
  ui/         轻量交互 HUD（技能/道具栏、血条、商店、强化三选一、小地图、结算）
              └─ 只读 WorldSnapshot，只通过回调发出 SimCommand
  app/        启动入口与时钟调度（组合 sim + render + ui + 输入绑定）
```

> **AI 友好约束**：单文件建议 `100–300` 行，遵循仓库既有 `check-architecture.mjs` 规范（严禁 `any`、无全局可变单例、无跨包深路径导入）。

### 1.2 Seven Engine 能力复用与边界 `[Invariant]`

| Seven Engine 包                               | Seven World 的使用方式                                                                            | 严禁越界事项                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `@ure/math` / `@ure/core`                     | 向量/四元数/确定性时钟/`SeededRandom`/基础工具                                                    | —                                         |
| `@ure/ecs`                                    | 战斗实体 ID、稀疏组件存储、系统阶段调度                                                           | 不把 Hero/Tower 组件定义放进 `@ure/ecs`   |
| `@ure/nav`                                    | `NavGrid`（含 `addDynamicObstacle`）、`FlowField`（兵线群体寻路）、`RvoCrowdSolver`（防重叠推挤） | 寻路权重规则由 `sim/` 注入                |
| `@ure/terrain`                                | `Heightmap`、`HeightmapViewshedSolver`、`checkHeightmapLineOfSight`、`ExtraHeightSampler`（桥面） | 草丛隐匿与显形时长等 MOBA 规则留在 `sim/` |
| `@ure/geometry`                               | Stage 0 程序化白模网格生成（地形块/石桥/坡道/塔柱/英雄胶囊与朝向楔形/射程环）                     | 仅产出纯几何数据，不绑定业务规则          |
| `@ure/camera` / `@ure/input`                  | `TopDownCameraController`、MOBA 语义输入路由（右键移动/A 键攻击/QWER/1–3 主动道具）               | 输入必须先翻译为 `SimCommand`             |
| `@ure/renderer-*` / `@ure/vfx` / `@ure/audio` | WebGL2/WebGPU 双后端绘制、地面预警贴花、粒子与空间音效                                            | 表现层严禁回写 `sim/` 状态                |
| `@ure/graphics/advanced`                      | 世界空间血条/状态条、战争迷雾小地图基础渲染能力                                                   | —                                         |

**潜在反向推动 Seven Engine 的通用候选缺口（仅在实测成为瓶颈时立项，需 ADR）**：

1. `@ure/terrain` 多观察者增量 Viewshed 刷新性能优化；
2. `@ure/nav` 单障碍增删的局部导航修复效率；
3. 通用地面技能预警贴花（圆/扇/矩形/倒计时环）双后端批渲染。

---

## 2. 30Hz 无头确定性模拟循环架构

### 2.1 输入输出契约 `[Invariant]`

- **唯一写入入口**：所有玩家操作与 AI 决策均转化为纯数据 **`SimCommand`**：
  ```ts
  export interface SimCommand {
    readonly tick: number;
    readonly actorId: number; // 玩家或 AI 槽位 ID
    readonly kind:
      | 'move'
      | 'attackMove'
      | 'attackUnit'
      | 'stop'
      | 'hold'
      | 'castAbility'
      | 'useItem'
      | 'buyItem'
      | 'sellItem'
      | 'pickHero'
      | 'rerollHero'
      | 'pickAugment'
      | 'rerollAugment'
      | 'upgradeAbility';
    readonly payload: Record<string, number | string | boolean>;
  }
  ```
- **固定步长**：`SIM_HZ = 30`（`dt = 1 / 30 s`），渲染帧通过accumulator驱动固定步长，并使用 `alpha ∈ [0, 1]` 在上一帧与当前帧 `WorldSnapshot` 之间做位置与朝向插值。
- **确定性保证**：`sim/` 内严禁调用 `Math.random()` 或 `Date.now()`，所有随机（如潮汐符印侧翼、暴击、强化抽卡）统一消费挂载在 `SimWorld` 实例上的 `SeededRng`；支持计算每帧/每阶段 **State Hash** 用于 Vitest 重放校验。

### 2.2 单 Tick 10 步确定性执行管线

```text
1. ConsumeCommands     按 (actorId, order) 顺序校验并消费当前 tick 的 SimCommand
2. MatchAndSpawners    推进对局时钟、兵线波次、浅滩潮汐符印预告/刷新、裂隙过载与重生计时
3. AiDecision          运行本地 AI（微操效用 + 目标选择），产出下帧/当帧 SimCommand
4. AbilityAndAttack    推进施法前摇/生效/后摇、引导、充能与普攻相位
5. MotionAndPhysics    冲刺/强制位移积分、NavGrid/RVO 避障与可走性校验、触发「壁撞 Wall Slam」
6. ProjectilesAndZones 弹道 Swept-Circle 推进与命中、持续地面领域周期判定、地形高度层校验
7. CombatResolution    执行 7 步统一结算管线（伤害/抗性/护盾/生命/击杀助攻/经济经验）
8. ModifierLifecycle   更新 Buff/Debuff 剩余时间、DOT/HOT 脉冲、重算派生 StatBlock 与 StatusFlags
9. VisionUpdate        更新阵营 VisionSource（单位/塔/小兵/照明弹）与高地/草丛遮蔽结果
10. EmitSnapshot       生成只读 WorldSnapshot 视图与本 tick CombatEvent[]（伤害/击杀/音效/VFX 提示）
```

---

## 3. 核心数据结构契约（概念设计，非最终源码）

以下接口用于冻结模块边界与数据语义，M0/M1 落地时再按需拆分文件。

### 3.1 游戏模式配置（解耦单路与三路） `[Invariant]`

```ts
export interface GameModeConfig {
  readonly id: 'aram-3v3' | 'aram-5v5' | 'classic-3lane';
  readonly teamSize: number; // 1..5
  readonly startingLevel: number; // ARAM: 3, Classic: 1
  readonly startingGold: number; // ARAM: 1200
  readonly allowRecall: boolean; // ARAM: false
  readonly shopRules: {
    readonly allowAtFountain: boolean;
    readonly allowWhileDead: boolean;
    readonly airdropWindowSec: number; // 破塔/占符印后战场空投买装时长（如 10s，不回血）
  };
  readonly passiveGoldPerSec: number;
  readonly passiveXpPerSec: number;
  readonly xpShareRadius: number;
  readonly nonLastHitGoldRatio: number; // 如 0.4
  readonly maxActiveItems: number; // V1: 2
  readonly augmentLevels: readonly number[]; // 如 [0, 5, 10, 14]（0 表示开局 0:00）
  readonly overloadStartSec: number; // 如 14 * 60
  readonly respawnSecFormula: 'aram-fast' | 'classic';
}
```

### 3.2 单位、属性与状态标志 `[Invariant]`

```ts
export type StatusFlag =
  | 'slow'
  | 'root'
  | 'silence'
  | 'disarm'
  | 'stun'
  | 'airborne'
  | 'stasis'
  | 'unstoppable'
  | 'untargetable'
  | 'invulnerable'
  | 'stealth'
  | 'revealed'
  | 'grievous';

export interface StatBlock {
  maxHp: number;
  maxResource: number;
  attackDamage: number;
  abilityPower: number;
  armor: number;
  magicResist: number;
  moveSpeed: number;
  attackSpeed: number;
  attackRange: number;
  cooldownHaste: number;
  tenacity: number;
}

export interface ModifierDef {
  readonly id: string;
  readonly polarity: 'buff' | 'debuff';
  readonly dispelTier: 'basic' | 'strong' | 'undispellable';
  readonly stackRule: 'refresh' | 'stack-independent' | 'highest-only';
  readonly maxStacks: number;
  readonly durationSec: number;
  readonly statusFlags?: readonly StatusFlag[];
  readonly statMods?: readonly StatModifierEntry[];
  readonly hooks?: readonly ModifierHookDef[]; // onBeforeDamage / onShieldBreak / onDash / onWallSlam ...
}
```

### 3.3 统一伤害事件（防无限递归） `[Invariant]`

```ts
export type DamageType = 'physical' | 'magical' | 'true';

export interface DamageEvent {
  readonly sourceUnitId: number;
  readonly targetUnitId: number;
  readonly abilityOrItemId: string;
  readonly damageType: DamageType;
  readonly rawAmount: number;
  readonly sourceFlags: {
    readonly isAutoAttack: boolean;
    readonly isDot: boolean;
    readonly isDerivedAugment: boolean; // true 时严禁再次触发递归型强化钩子
    readonly bonusVsShieldMultiplier?: number; // 如破盾装 2.0
  };
}
```

### 3.4 技能、装备与强化（声明式 + 标签驱动） `[Invariant]`

```ts
export type MechanicTag =
  | 'projectile'
  | 'aoe'
  | 'zone'
  | 'dash'
  | 'blink'
  | 'knockback'
  | 'pull'
  | 'cc:slow'
  | 'cc:root'
  | 'cc:silence'
  | 'cc:disarm'
  | 'cc:stun'
  | 'shield'
  | 'heal'
  | 'dispel:basic'
  | 'dispel:strong'
  | 'reveal'
  | 'dot'
  | 'wall-slam';

export interface AbilityDef {
  readonly id: string;
  readonly slot: 'passive' | 'q' | 'w' | 'e' | 'r';
  readonly castType: 'instant' | 'cast-point' | 'channel' | 'charge';
  readonly windupSec: number;
  readonly backswingSec: number;
  readonly cooldownSec: readonly number[];
  readonly resourceCost: readonly number[];
  readonly range: number;
  readonly canCrossCliff?: boolean;
  readonly projectileHeight?: 'ground' | 'air'; // ground 遇崖阻挡，air 跨崖仅被单位/盾墙拦截
  readonly mechanicTags: readonly MechanicTag[];
  readonly primitives: readonly AbilityPrimitiveDef[]; // 组合式行为原语列表
  readonly visualId: string; // 仅引用表现层特效/动作，sim 不感知渲染细节
}

export interface ItemDef {
  readonly id: string;
  readonly tier: 1 | 2;
  readonly cost: number;
  readonly buildsFrom?: readonly string[]; // 最多 1 层前置 T1
  readonly stats: readonly StatModifierEntry[];
  readonly active?: AbilityDef; // 主动战术道具直接复用 AbilityDef 管线！
  readonly passives?: readonly ModifierDef[];
  readonly tags: readonly MechanicTag[];
}

export interface AugmentDef {
  readonly id: string;
  readonly tier: 1 | 2 | 3;
  readonly matchTags: readonly MechanicTag[]; // 用于智能三选一加权
  readonly internalCooldownSec: number; // 防失控 ICD
  readonly powerBudget: number;
  readonly modifier: ModifierDef; // 强化本身即是一个带钩子的高级 Modifier！
}
```

> **设计亮点**：主动战术道具直接复用 `AbilityDef`，强化本质就是带钩子的 `ModifierDef` —— 整个战斗内核只有 **1 套施法管线 + 1 套 Modifier 管线**，极大降低 bug 率与扩展成本。

### 3.5 参数化地图蓝图（从零白模的单一数据源） `[Invariant]`

```ts
export interface MapBlueprint {
  readonly id: string;
  readonly worldSize: readonly [number, number]; // e.g. [220, 120]
  readonly playableLength: number; // Stage 0 初设 180 m (-90..+90)
  readonly cellSize: number; // 1.0 m 采样格
  readonly symmetry: 'mirror-x' | 'rotational-180' | 'none';
  readonly elevationTiers: readonly ElevationTierDef[]; // 如 base(+2.4) / lane(0) / river(-1.4)
  readonly ramps: readonly RampDef[]; // 连接不同高程的坡道（自动约束坡度 ≤ 18°）
  readonly bridges: readonly BridgeSurfaceDef[]; // 独立高地平面，注入 ExtraHeightSampler 与 NavGrid
  readonly waterLevel: number; // e.g. -0.8 m
  readonly riverNavCostMultiplier: number; // 引导兵线走桥、英雄自由涉水
  readonly brushPolygons: readonly BrushZoneDef[];
  readonly lanes: readonly LaneDefinition[]; // V1 1 条主线，V3 3 条无改动扩展
  readonly structures: readonly StructurePlacementDef[]; // 含 prerequisiteIds[] 构成 DAG 保护链
  readonly objectiveAnchors: readonly ObjectiveAnchorDef[]; // 浅滩潮汐符印等战略点
  readonly spawnZones: readonly SpawnZoneDef[];
}

export interface VisualSpec {
  readonly id: string;
  readonly stage: 'graybox' | 'stylized' | 'final';
  readonly primitive?: 'box' | 'cylinder' | 'capsule' | 'wedge-arrow'; // Stage 0 白模几何
  readonly dimensions?: readonly [number, number, number];
  readonly glbUri?: string; // Stage 2 替换时仅填此项，无需改 sim/
  readonly tintRole: 'blue' | 'red' | 'neutral' | 'terrain-high' | 'terrain-mid' | 'terrain-low';
}
```

---

## 4. 从零构建的标准规范白模场景管线（Stage 0 Graybox）

### 4.1 单一数据源编译流程 `[Invariant]`

杜绝“渲染显示能走、导航走不过去”或“模型位置改了、塔射程没改”的历史顽疾：

```text
MapBlueprint (单一数据源, 纯 TS/JSON)
   │
   ├─► HeightmapCompiler     生成 2D Float32 高度场 + slope/walkable 掩码（坡道 ≤ 18°, 崖 ≥ 55°）
   │                         + 桥面 ExtraHeightSampler（保证每 (x,z) 只有一个可走面，避免多层 navmesh 复杂度）
   │
   ├─► NavCompiler           基于 walkable + 桥面 + 浅滩代价构建 @ure/nav NavGrid & FlowField
   │                         建筑占地通过 addDynamicObstacle 注册（破塔自动解除阻挡）
   │
   ├─► VisionCompiler        绑定 HeightmapViewshedSolver + 草丛多边形遮蔽区 + 高地遮挡层
   │
   └─► GrayboxMeshBuilder    基于完全同一组 Heightmap/Bridge/Ramp/Brush/Structure 数据
                             通过 @ure/geometry 生成高可读性白模渲染网格 + 1m/5m 标尺网格 + 射程环
```

**收益**：改一次 `playableLength: 180 → 200` 或 `bridgeWidth: 9 → 11`，地形、碰撞、导航、视野、小地图、白模网格 **全自动同步一致**。

### 4.2 Stage 0 白模视觉可读性规范 `[Baseline]`

虽然零外部美术模型，但白模绝不等于“一团灰砖头”，必须遵守以下工程化可读标准：

1. **高程色阶编码**：高地（冷灰蓝 `#7d8fa3`）、主路与桥面（中性暖灰 `#a8adb5`）、浅滩河床（低饱和蓝灰 `#4c6b7c` + 半透水面）、不可走崖壁（深岩灰 `#3e4652`），53° 俯视角下一眼分清高低层次。
2. **标准标尺网格**：可行走地面叠加程序化 `1 m` 细格 + `5 m` 粗格，便于目测技能射程、位移距离与推杖 `6 m` 力度。
3. **清晰阵营与朝向**：蓝方（`#3b82f6`）、红方（`#ef4444`）、中立/符印（`#eab308`）；英雄白模为「胶囊躯干 + 底座阵营环 + 前向指示楔形」，朝向与碰撞半径 100% 匹配。
4. **战术边界显性化**：草丛区域用半透明柔和绿框 + 轻微高度体块标出；防御塔地面绘制射程虚线环（默认低透明度，仇恨锁定时变亮红）；所有技能施法预警、AOE、壁撞墙体碰撞点均有即时线框/色环反馈。
5. **调试视图开关**：支持一键切换 `高度层` / `NavGrid 可走网格` / `阵营视野遮罩` / `草丛归属` / `建筑 DAG 状态` / `AI 意图箭头`。

### 4.3 独立远景视差层（`VistaBlueprint` & `AbyssVistaLayer`） `[Baseline]`

针对悬崖高桥场景的宏大纵深感与视觉透视需求，远景系统采用与玩法**物理隔离**的纯表现层设计：

- **零模拟耦合**：`VistaBlueprint`（`data/vista-blueprint.ts`）与 `AbyssVistaLayer`（`render/abyss-vista.ts`）不进入 `Heightmap`、`NavGrid`、`Vision` 或碰撞检测，`sim/` 完全不感知远景存在。
- **阴影视锥隔离**：主方向光阴影仍锁定 `cameraController.target`（`orthoExtent ≈ 52 m`），全部远景几何 `castShadow = false` / `receiveShadow = false`（仅近景承重桥墩保留 `receiveShadow = true`），避免扩大远裁剪面导致桥面阴影变糊。
- **四层透视纵深**：
  1. **近景深渊落差层**：桥墩、外塔翼侧扶壁与基地堡垒扶壁下延至 `y ≈ -68 m`，强化镜头平移视差；
  2. **深渊横梁与中景峡谷巨构层**：深渊下方横梁（`y ∈ [-28, -46]`）与两侧低多边形玄武岩尖塔（`|z| ≥ 56` 或 `|x| ≥ 165`），严格避开可玩走廊；
  3. **多层深渊云雾带**：深 / 中 / 上三层半透云雾（`y = -78 / -44 / -18 m`），隔离前景与深渊纵深；
  4. **远景天穹与超远山脉环**：扩大相机 `near/far = 0.8 / 1600 m`，启用程序化渐变天穹，外环 `220–520 m` 低对比巨峰剪影（后期可随 `QualityProfile` 分级叠加体积云、距离雾与 GPU 实例化巨构）。
- **可读性对比度上限**：背景严格限制在低对比、低饱和冷蓝灰区间，不抢占英雄轮廓、阵营色、地面预警圈和弹道视觉焦点。

---

## 5. 渐进式研发里程碑（M0 → M5）

| 里程碑                               | 交付内容                                                                                                                                                   | 可运行验收标志（Exit Gate）                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **M0：骨架与标准白模战场**           | 新建 `apps/seven-world/`；建立五层目录；完成 `MapBlueprint` → 地形/导航/视野/白模网格编译器；接入 `TopDownCameraController` 与右键点击移动；叠加调试视图。 | 浏览器双后端打开一个干净、尺度精确、高程分明、带 1m/5m 标尺、石桥/浅滩/草丛/塔位齐全的白模单路竞技场；角色可沿桥或涉水顺滑走动、不穿崖。 |
| **M1：30Hz 战斗内核与契约测试**      | 完成 `SimWorld` 固定步长循环、`StatBlock`、7 步结算管线、`Modifier`（含两级驱散/连控递减）、弹道/AOE/冲刺/闪烁/壁撞（Wall Slam）、状态哈希重放。           | Vitest 无头契约测试全覆盖；实机可操控白模测试单位释放测试技能完成壁撞、驱散、躲弹道、护盾破碎验证。                                      |
| **M2：完整单局推进闭环**             | 兵线生成（FlowField + RVO）、防御塔仇恨/偷塔减伤/DAG 无敌锁、浅滩潮汐符印、经济经验复活、4 格商店与 5 件核心主动道具、裂隙过载与胜负结算。                 | 一场无人干预或单人参与的对局可以从 0:00 自然推进至推倒主堡结算并重新开始。                                                               |
| **M3：原型英雄、强化与 3v3 战术 AI** | 落地 4–6 名差异化原型英雄（覆盖 6 大原语）、18–24 张标签驱动强化、Draft-3 选人、改良死亡消费空投、3v3 战术 AI（补刀/躲圈/撤退/争滩/道具）及 5v5 切换开关。 | 可完整畅玩 3v3 大乱斗；AI 批跑 100 局输出时长/胜率/强化选取/浅滩交火报表。                                                               |
| **M4：实玩调优与渐进视听升级**       | 依据试玩日志迭代参数；从 Stage 0 渐进升级至 Stage 1（程序化地表/水体/草丛交互/基础 VFX/空间音效）；完善战斗 UI 可读性。                                    | 连打 5 局以上体感顺畅、反馈明确，达到“好玩”的第一阶段门槛。                                                                              |
| **M5：V2 扩展准备（可选分支）**      | 接入 Stage 2 定制美术资产（仅改 `VisualSpec`）；评估输入回放/联机原型；验证新增第二张地图蓝图或三路模式配置的可行性。                                      | 零重写战斗内核，验证长期架构承诺。                                                                                                       |

---

## 6. 变更弹性边界（What Must Stay Clean vs Easy to Change）

| 刻意保持**极易推翻重调**的部分（不要过度工程化）            | 必须保持**整洁稳固**的部分（Day-1 纪律）                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------- |
| 地图长度/宽度/高程高度/塔数/草丛位置（全在 `MapBlueprint`） | `sim/` 零 DOM/零渲染依赖、30Hz 固定步长与 `SimCommand` 入口       |
| 所有英雄数值、技能 CD、伤害公式常数、装备价格、强化数值     | 7 步统一结算管线、`Modifier` 驱散层级与 `isDerivedAugment` 防递归 |
| AI 效用打分权重与行为策略参数                               | `MapBlueprint` 单一数据源编译（禁止绕过蓝图手摆碰撞框）           |
| Stage 0 白模颜色/几何体/UI 布局样式                         | `packages/@ure/*` 零 MOBA 业务污染                                |
| 3v3 vs 5v5、符印奖励类型、空投持续时长                      | `GameModeConfig` 与战斗内核解耦（不把 ARAM 规则写死）             |

---

## 下一步建议

审阅完本组文档后，如果我们对核心边界与 Stage 0 白模方案达成共识，即可：

1. 产出简明的 `03-v1-graybox-map-spec.md`（或直接进入 **M0 编码**），新建独立目录 `apps/seven-world/`；
2. 第一步先交付 **“可走、可测高程/视野/桥滩/塔射程的 Stage 0 参数化白模战场”** 并在浏览器中亲自检视比例与视角手感。
