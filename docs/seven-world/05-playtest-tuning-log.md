# Seven World — 试玩与无头批跑调优日志

> **文档状态**：`v0.2 Active (M3 Exit)`  
> **运行入口**：`npx tsx tools/run-seven-world-batch.ts <matches> <teamSize> <maxMatchSec> <seed>`（基于 [batch-runner.ts](../../apps/seven-world/src/sim/batch-runner.ts)）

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
