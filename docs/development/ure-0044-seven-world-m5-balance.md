### URE-0044 · Seven World M5 3v3 蓝红阵营平衡调优与 `hero_controller` 胜率收敛

- **完成日期**：2026-12-30
- **分支与隔离边界**：`dev-7w`；遵循 [ADR-0140](../adr/0140-governance-convergence-and-tier0.md) 海关纪律，**`URE-0044` 对 `packages/@ure/*` 零改动**（全部改动限定于 `apps/seven-world/`、`tools/run-seven-world-batch.ts`、`tests/integration/` 与 `docs/`）。

#### 1. 定位并修复的根因

1. **`hero_enchanter` 自施法双倍叠加（修复前 70 局非镜像 `27–0` 全胜）**：
   - `tactical-ai.ts` 防御施法分支传入 `targetId = u.id`，而 `ability-executor.ts` 的 `findAllyTarget` 未排除 `u.id === caster.id`，导致 `enc_w_ward` 与 `enc_e_mend` 的 `ally-*` 原语与自身原语同时叠在星穹司祭本人身上。
   - 同时叠加 3 件生命装与高生命续航强化，使其平均最大生命（`3,072`）超过 `hero_vanguard`（`3,054`），团队总治疗达 `56,742`（无星穹司祭队伍 `21,382`）。
2. **`enemyTeam` 结构性先手偏差（`20×450s` A/B 实验稳定多拿 `+1.3` 击杀/局）**：
   - `sim-world.ts` 的 `aiHeroesList` 原使用 `reverseOrder = (tickCount & 1) === 1`，因 `tactical-ai.ts` 采用 4-tick 交错调度 `(ctx.tick + slotIndex) % 4 === 0`，奇偶位对每个 `slotIndex` 恒不变，导致后半数组队伍恒在后执行、可同帧 `0ms` 躲避延迟 AOE。
   - 改为 `aiReverseOrder = ((this.tickCount >> 2) & 1) === 1` 后彻底消除周期相位偏置。
3. **共享单一塔仇恨槽**：
   - `structure-system.ts` 原共享一个 `heroAggroTeam / heroAggroUnitId / heroAggroTimer`，双队同帧互攻会覆盖对方塔仇恨；现拆分为 `heroAggro.blue` 与 `heroAggro.red` 独立槽位。
4. **其余对称性收口**：
   - `sim-world.ts`：蓝红两队独立 Fisher-Yates 洗牌；移除 `aiAllHeroes` 下蓝方 slot 0 的 A* 优先级特权。
   - `minion-wave-system.ts`：刷兵顺序按 `waveIndex % 2` 交替，战斗遍历支持 `reverseOrder`。
   - `navigation-system.ts`：A* 优先级、`repathThreshold` 与 `navGrid.version` 自动重寻路统一使用 `u.isPlayer && !u.isAi`。

#### 2. 修改文件清单

- 模拟内核（`apps/seven-world/src/sim/`）：`sim-world.ts`、`structure-system.ts`、`minion-wave-system.ts`、`navigation-system.ts`、`ability-executor.ts`、`tactical-ai.ts`、`batch-runner.ts`
- 数据配置（`apps/seven-world/src/data/`）：`heroes-defs.ts`、`items-defs.ts`、`augments-defs.ts`
- 工具与测试：`tools/run-seven-world-batch.ts`（新增 `--json` 与 `blueShareOfDecided` 输出）、`tests/integration/seven-world-m5-balance.test.ts`（5 用例）、`tests/integration/seven-world-moba-combat-nav.test.ts`（同步 `con_r_pulse.radius = 5.6`）
- 文档：`docs/seven-world/05-playtest-tuning-log.md`、`docs/seven-world/README.md`、`docs/development/engine-tasks.json`、`docs/development/changelog-handoff.md`

#### 3. 批跑与回归验证

- `npx vitest run tests/integration/seven-world`：**13/13 文件，78/78 用例通过**（含镜像蓝图对称性、确定性哈希、英雄/装备不变量、`enc_w_ward` 不双倍自盾、双队塔仇恨独立回归）。
- 无头 3v3 批跑（均基于 `tools/run-seven-world-batch.ts`）：
  - `20×900s, seed=20261226`：`Blue 5 | Red 5 | Timeouts 10`（`blueShareOfDecided = 50.0%`），`avgFirstTower = 169.93s`，`avgRunes = 10.5`，`shallowDmgShare = 3.9%`。
  - `30×1200s, seed=20261226`：`Blue 10 | Red 12 | Timeouts 8`（`blueShareOfDecided = 45.5%`），`median = 866s`，全 7 英雄 **`35.0%–66.7%` dec**（`hero_controller = 43.8%`、`hero_enchanter = 62.5%`）。
  - `30×1200s, seed=100001`：`Blue 11 | Red 11 | Timeouts 8`（`blueShareOfDecided = 50.0%`），`median = 1021.1s`。
  - **合并 60 局（`B + C`）**：`Blue 21 | Red 23 | Timeouts 16`（**`blueShareOfDecided = 47.7%`**），`avgFirstTower = 202.47s`，`avgRunes = 12.70`，`shallowDmgShare = 3.54%`，`avgWallSlams = 17.83`。
  - **合并 60 局七英雄已分胜负胜率**：`hero_bruiser 65.9% (27/41)`、`hero_enchanter 64.4% (29/45)`、`hero_enigma 53.1% (17/32)`、`hero_assassin 51.2% (21/41)`、`hero_vanguard 37.1% (13/35)`、`hero_controller 36.1% (13/36)`、`hero_marksman 35.3% (12/34)`。
- 全量对比表与数值明细见 [05-playtest-tuning-log.md](../seven-world/05-playtest-tuning-log.md) §4。
- 注：`hero_controller` 在 `seed=20261226` 为 `43.8%` dec，60 局合并为 `36.1%` dec（距早期参考线 `38%` 仅差 1 局波动；全部 7 英雄已稳定落入 `35.3%–65.9%`）。
