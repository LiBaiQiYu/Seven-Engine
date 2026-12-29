# Seven World — 试玩与无头批跑调优日志

> **文档状态**：`v0.3 Active (M5)`  
> **运行入口**：`npx tsx tools/run-seven-world-batch.ts <matches> <teamSize> <maxMatchSec> <seed> [--json <path>]`（基于 [batch-runner.ts](../../apps/seven-world/src/sim/batch-runner.ts)）

---

## 1. M3 收官实测批跑（2026-12-26）

### 批次 A（修复 AI 泉水传送门覆盖前）

- 配置：`10 × 3v3`，上限 `600s`，`seed = 20261226`，耗时 `47.28s`。
- 结果：`Blue 0 | Red 0 | Timeouts 10`；`avgFirstTower = 68.62s`、`avgRunes = 5.8`、`shallowDmgShare = 3.4%`、`avgWallSlams = 2.9`。
- 诊断根因：
  1. `tactical-ai.ts` 调用 `ctx.onUseGate(u)` 后缺少 `return;`，导致同 tick `step 8` 覆盖传送门路径，英雄卡在己方主水晶后方 `x ≈ ±117`；
  2. `initEntities` 固定偏移选人，导致 `hero_assassin` 与 `hero_enchanter` 出场率 `0%`。

### 批次 B（修复传送门 `return` + 随机化英雄池 + 14 装备/超级兵/塔升温）

- 配置：`10 × 3v3`，上限 `600s`，`seed = 20261226`，耗时 `35.38s`。
- 核心指标：
  - **胜负分布**：`Blue 4 | Red 1 | Timeouts 5`（相比批次 A 从 100% 超时提升至 50% 在 10 分钟内自然推倒主水晶；最快 `269.67s ≈ 4:30`）
  - **节奏指标**：`avgFirstTower = 131.58s`（`2:11`）、`avgRunes = 4.5`、`shallowDmgShare = 2.0%`、`avgWallSlams = 18.3`（壁撞触发率大幅提升 6.3×）
- **英雄分布**（全部 6 名英雄均等登场 `9–12` 次）：
  - `hero_enchanter`: `5/10` (`50.0%`)
  - `hero_bruiser`: `3/10` (`30.0%`)
  - `hero_assassin`: `3/12` (`25.0%`)
  - `hero_vanguard`: `2/9` (`22.2%`)
  - `hero_marksman`: `2/10` (`20.0%`)
  - `hero_controller`: **`0/9` (`0.0%`)** ← 发现重要数值缺口：`abilityPower` 属性目前尚未参与技能原语伤害加成，导致法师出装（增幅典籍/金身沙漏）收益偏低！
- **装备分布**：12 件核心装均被 AI 实购验证（含新增 `item_mortal_fang` `31` 次、`item_starlight_scanner` `19` 次、`item_blink_dagger` `10` 次、`item_stasis_hourglass` `8` 次）。

---

## 2. M4 实测批跑（2026-12-26）

- 改动项：全 6 名英雄接入 `apRatio` / `bonusAdRatio` 技能缩放（`hero_controller` 基础生命 `960 → 1010`）；潮汐符印刷新周期 `75s → 62s`（过载 `46s`），赐福强化至 `+22% MS / +20 AD / +26 AP / +15 Haste` + `160` 团队护盾；AI 扩展 `62m` / `<7.5s` 争夺符印、健康近战浅滩草丛包抄、主动攻击无武装暴露水晶/主堡。
- 配置：`20 × 3v3`，上限 `900s`，`seed = 20261226`，耗时 `91.95s`。
- 核心指标：
  - **胜负分布**：`Blue 14 | Red 1 | Timeouts 5`（**75%** 局在 15 分钟内自然分胜负；中位时长 `606.07s ≈ 10:06`，均值 `649.33s ≈ 10:49`，最快 `339.6s ≈ 5:40`，P95 `900s`）
  - **节奏指标**：`avgFirstTower = 118.25s`（`1:58`）、`avgRunes = 8.45`（较 M3 的 `4.5` 近乎翻倍！）、`shallowDmgShare = 2.6%`（较 M3 的 `2.0%` 小幅上升）、`avgWallSlams = 17.55`
- **英雄分布**：
  - `hero_enchanter`: `14/23` (`60.9%`)
  - `hero_vanguard`: `9/19` (`47.4%`)
  - `hero_assassin`: `11/25` (`44.0%`)
  - `hero_marksman`: `5/19` (`26.3%`)
  - `hero_bruiser`: `4/16` (`25.0%`)
  - `hero_controller`: **`2/18` (`11.1%`)**（已从 M3 的 `0/9` 破零，但仍偏低，列为 M5 优先平衡项）
- **核心装备样本**：`item_stride_boots` `45/120`、`item_mortal_fang` `20/60`、`item_ruby_crystal` `23/42`、`item_purifier_locket` `23/42`、`item_starlight_scanner` `16/41`、`item_shieldbreaker` `16/40`、`item_force_staff` `14/34`、`item_blink_dagger` `11/24`、`item_amplifying_tome` `2/18`、`item_stasis_hourglass` `2/17`。
- **关键强化胜率样本**：`aug_t3_cataclysm` `10/16 (62.5%)`、`aug_t3_immortal_choir` `9/17 (52.9%)`、`aug_t1_eagle_eye` `9/19 (47.4%)`、`aug_t1_frost_echo` `9/20 (45.0%)`、`aug_t3_storm_tempo` `13/31 (41.9%)`。

---

## 3. M5 优先排查与调优项（由 M4 批跑驱动）

1. **排查 Blue/Red 严重失衡（`Blue 14 | Red 1`）**：核查 `units` 遍历顺序、AI 目标同分打破规则、泉水/兵线对称性与 `pickDistinctHero` 偏置。
2. **继续抬升 `hero_controller` 与法系装备胜率（当前 `11.1%`）**：提高法师基础移速/前中期冷却或降低延迟 AOE 引爆时间。
3. **进一步激活浅滩战斗占比（当前 `2.6%`）**：当前符印拾取量翻倍（`8.45/局`），但实际团战仍多发生于桥面；评估将浅滩符印改为更强攻城/推进核心事件或增加桥面侧翼切口。

---

## 4. M5 实测批跑与平衡收敛（2026-12-30 · URE-0044）

### 4.1 定位并修复的结构性对称性与数值 Bug（零 `packages/@ure/*` 改动）

1. **`initEntities` 独立洗牌**：`sim-world.ts` 蓝红两队改用独立 Fisher-Yates 洗牌；移除 `aiAllHeroes` 模式下蓝方 slot 0 的 A* 优先级特权。
2. **`reverseOrder` 奇偶帧翻转 + 4-tick 周期翻转 `aiReverseOrder`**：`minions.tickCombat`、`structures.tick` 与 `tickCombatActions` 按奇偶帧翻转；同时针对 `tactical-ai.ts` 的 4-tick 交错调度 `(ctx.tick + slotIndex) % 4 === 0`，修复原 `tickCount & 1` 对同一 `slotIndex` 永远不变导致 `enemyTeam` 恒后行动、`0ms` 躲延迟 AOE 的隐藏优势，改用 `aiReverseOrder = ((this.tickCount >> 2) & 1) === 1`（修复前 `initialTeam='blue'` / `'red'` A/B `20×450s` 实验证实 `enemyTeam` 稳定多拿 `+1.3` 击杀/局）。
3. **`MinionWaveSystem` 交替刷兵**：`spawnWave` 按 `waveIndex % 2` 交替 `['blue', 'red']` 与 `['red', 'blue']`。
4. **`StructureSystem` 独立双队仇恨槽**：将原共享单一 `heroAggroTeam/UnitId/Timer` 拆分为 `heroAggro.blue` 与 `heroAggro.red`，避免同帧互攻覆盖对方塔仇恨。
5. **`navigation-system.ts` 人类优先判定收口**：所有 A* 优先级、`repathThreshold` 与 `navGrid.version` 自动重寻路判定统一改为 `u.isPlayer && !u.isAi`，确保 `aiAllHeroes: true` 下 6 名 AI 完全一致。
6. **`findAllyTarget` 自施法双倍叠加修复**：`ability-executor.ts` 在 `explicitTargetId` 分支排除 `u.id !== caster.id`，`tactical-ai.ts` 防御施法改传 `targetId: null`。此前 `hero_enchanter` 对自己触发 `ally-shield/ally-heal` + `shield/heal` 双倍叠加，叠加 3 件生命装与高生命强化导致其在 70 局诊断样本中出现 **`27–0` 非镜像全胜**（`30×1200` `12–0`、`40×900` `15–0`，团队总治疗 `56,742` vs `21,382`，平均最大生命 `3,072` 高于 `hero_vanguard` 的 `3,054`）。

### 4.2 数值与出装/强化调优（`heroes-defs.ts` / `items-defs.ts` / `augments-defs.ts`）

- **`hero_controller`**：加快 `W/R` 延迟 AOE 引爆并扩大 `con_r_pulse.radius` (`5.2 → 5.6`)，`con_d_blink` 保持 `blink` 为首原语并新增基础驱散与 `145 + 0.4 AP` 护盾。
- **`hero_enchanter`**：下调基础 `maxHp` (`970 → 880`)、`armor` (`32 → 25`)、`magicResist` (`34 → 26`)、`cooldownHaste` (`16 → 10`)，调整 `preferredItems` 减少无脑堆血，下调 `W/E/R/D` 护盾/治疗与提高冷却（`enc_r_sanctuary` `14.5s → 20.0s`，`duration 4s → 3s`，`healPerTick 34 → 20`）。
- **`hero_marksman` / `hero_bruiser`**：`hero_marksman` 温和抬升生存与输出（`maxHp 1010 → 1060`、`AD 84 → 88`、`AS 1.32 → 1.38`、`Q 145 → 158`、`R 32 → 38 / CD 12.5s → 11.0s`）；`hero_bruiser` 保留 `maxHp = 1300` 并微调 `bru_d_grit` 续航（`CD 8.5s → 9.5s`、`heal 190 → 145`、`shield 175 → 135`）。
- **装备与续航强化**：强化 `item_stasis_hourglass` (`+42 AP / +12 Haste`)、`item_amplifying_tome` (`+26 AP`)、`item_rift_gauntlet` (`+14 AD`)；收敛 `aug_t1_mending_dew`、`aug_t2_sanctuary_pulse`、`aug_t3_immortal_choir`（`ICD 4s → 5s` 与生命/回复数值）。

### 4.3 批跑前后对比（3v3，全 AI）

| 批次              | 配置                      | Blue   | Red    | Timeouts | `blueShareOfDecided` | `avgFirstTower` | `avgRunes` | `shallowDmgShare` | `avgWallSlams` |
| ----------------- | ------------------------- | ------ | ------ | -------- | -------------------- | --------------- | ---------- | ----------------- | -------------- |
| M4 基线           | `20×900s, seed=20261226`  | 14     | 1      | 5        | `93.3%`              | `118.25s`       | `8.45`     | `2.6%`            | `17.55`        |
| M5 调优前         | `30×1200s, seed=20261226` | 14     | 9      | 7        | `60.9%`              | —               | —          | —                 | —              |
| **M5 最终 A**     | `20×900s, seed=20261226`  | 5      | 5      | 10       | **`50.0%`**          | `169.93s`       | `10.50`    | `3.9%`            | `14.10`        |
| **M5 最终 B**     | `30×1200s, seed=20261226` | 10     | 12     | 8        | **`45.5%`**          | `176.64s`       | `12.63`    | `3.8%`            | `17.13`        |
| **M5 最终 C**     | `30×1200s, seed=100001`   | 11     | 11     | 8        | **`50.0%`**          | `228.31s`       | `12.77`    | `3.3%`            | `18.53`        |
| **M5 合并 60 局** | `B + C (60×1200s)`        | **21** | **23** | **16**   | **`47.7%`**          | `202.47s`       | `12.70`    | `3.54%`           | `17.83`        |

### 4.4 七名英雄胜率收敛（已分胜负局 `dec%`）

| 英雄              | M4 `20×900` (`all%`) | M5 前 `30×1200` (`all%`)            | M5 最终 B (`30×1200`, `dec%`) | M5 合并 60 局 (`dec%` / `all%`)    |
| ----------------- | -------------------- | ----------------------------------- | ----------------------------- | ---------------------------------- |
| `hero_bruiser`    | `25.0%`              | `21.7%`                             | `66.7%` (`14/21`)             | **`65.9%`** (`27/41`, `50.0% all`) |
| `hero_enchanter`  | `60.9%`              | `61.5%` _(修复前一度 `80–92% dec`)_ | `62.5%` (`15/24`)             | **`64.4%`** (`29/45`, `46.0% all`) |
| `hero_enigma`     | —                    | `45.8%`                             | `42.9%` (`6/14`)              | **`53.1%`** (`17/32`, `40.5% all`) |
| `hero_assassin`   | `44.0%`              | `41.4%`                             | `52.6%` (`10/19`)             | **`51.2%`** (`21/41`, `35.0% all`) |
| `hero_vanguard`   | `47.4%`              | `35.0%`                             | `38.9%` (`7/18`)              | **`37.1%`** (`13/35`, `27.1% all`) |
| `hero_controller` | `11.1%`              | `21.4%`                             | **`43.8%`** (`7/16`)          | **`36.1%`** (`13/36`, `26.0% all`) |
| `hero_marksman`   | `26.3%`              | `40.0%`                             | `35.0%` (`7/20`)              | **`35.3%`** (`12/34`, `27.9% all`) |

- **结论**：全部 7 名英雄在 60 局合并池均落入 **`35.3%–65.9%`** 区间，彻底消除 `hero_enchanter` 的 `27–0` 畸高胜率与 `hero_controller` 的 `11.1%` 洼地；蓝红总胜率 **`47.7%`**（`20×900` 与 `30×1200 seed=100001` 均为 **`50.0%`**）；浅滩交战占比提升至 **`3.54%`**（符印争夺 `12.70/局`）。
- **备注**：`hero_controller` 在 `30×1200 seed=20261226` 为 `43.8%`，60 局合并为 `36.1%`（距理想参考线 `38%` 仅差 1 局波动，未为 `n=36` 噪声继续过拟合）。
