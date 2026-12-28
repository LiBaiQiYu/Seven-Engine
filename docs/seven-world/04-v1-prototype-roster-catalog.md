# Seven World V1 — 原型英雄、装备与标签强化目录

> **文档状态**：`v0.2 Active (M3 Exit)`  
> **数据单一来源**：[heroes-defs.ts](../../apps/seven-world/src/data/heroes-defs.ts)、[items-defs.ts](../../apps/seven-world/src/data/items-defs.ts)、[augments-defs.ts](../../apps/seven-world/src/data/augments-defs.ts)。

---

## 1. 七名原型英雄（覆盖全部 6 种定位与技能原语族）

| ID                | 名称       | 定位                      | 色调      | 射程 | 基础 HP | 移速 | Q / W / E / R / D 技能原语摘要                                                                                                                                                          |
| ----------------- | ---------- | ------------------------- | --------- | ---- | ------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hero_vanguard`   | 壁垒先驱   | 先锋坦克 (`vanguard`)     | `#3b82f6` | 2.4  | 1320    | 5.7  | 震荡波(弹道/减速) · 撞墙冲撞(击退/壁撞) · 岩壁震击(延迟AOE/晕眩) · 跨崖跳斩(冲刺/护盾) · 圣盾净化(强驱散/护盾)                                                                          |
| `hero_bruiser`    | 裂潮斗士   | 重装战士 (`bruiser`)      | `#f97316` | 2.5  | 1220    | 5.95 | 钩锁牵引(拉取/减速) · 旋风领域(领域/DoT) · 怒火突进(冲刺/加速) · 裂地猛击(AOE/击退/壁撞) · 浴血坚毅(弱驱散/治疗/护盾)                                                                   |
| `hero_controller` | 深渊织法者 | 控场法师 (`controller`)   | `#a855f7` | 8.2  | 960     | 5.75 | 奥术飞弹(弹道/减速) · 禁锢力场(延迟AOE/禁锢) · 寒霜冰域(领域/减速/DoT) · 沉默脉冲(显形/沉默) · 折跃步(跨崖闪现)                                                                         |
| `hero_marksman`   | 潮汐游侠   | 射手输出 (`marksman`)     | `#10b981` | 9.2  | 940     | 5.9  | 穿甲劲箭(弹道/破盾) · 照明信号弹(显形/延迟AOE) · 翻滚后撤(冲刺/攻速) · 齐射箭雨(领域/DoT) · 猎手疾行(弱驱散/加速)                                                                       |
| `hero_assassin`   | 暗影刃舞者 | 刺客突袭 (`assassin`)     | `#ec4899` | 2.3  | 1020    | 6.25 | 影刃飞镖(弹道/裂伤) · 瞬步背刺(闪现/沉默) · 烟幕刀阵(领域/缴械/DoT) · 绝命突袭(跨崖冲刺/真伤AOE) · 影遁净化(强驱散/护盾)                                                                |
| `hero_enchanter`  | 星穹司祭   | 守护辅助 (`enchanter`)    | `#06b6d4` | 7.8  | 1040    | 5.8  | 圣光弹(弹道/减速) · 星辉护佑(友军护盾) · 潮汐疗愈(友军治疗) · 圣域降临(显形/治疗领域) · 群体净化(强驱散/护盾)                                                                           |
| `hero_enigma`     | 谜团       | 虚空掌控者 (`controller`) | `#5b21b6` | 7.2  | 1050    | 5.75 | 憎恶(3段周期晕眩/可基础驱散) · 恶魔转化(召唤3虚灵/6攻分裂/上限6) · 午夜凋零(最大生命%虚空领域) · 黑洞(引导3.2s/双区引力牵引+真实伤害+高空视野+广义相对论透镜) · 虚空跃迁(跨崖闪现/护盾) |

> **架构不变量**：`sim/` 内零 `if (heroId === ...)` 硬编码；所有技能行为均由声明式 `AbilityPrimitiveDef` 驱动。

---

## 2. 14 件精简战术装备（4 格上限 / 最多 2 主动槽 `C`/`F`）

### I 阶基础散件（5 件）

- `item_longsword`（长剑，`350g`）：+14 攻击力
- `item_amplifying_tome`（增幅典籍，`400g`）：+20 法强
- `item_cloth_armor`（布甲，`300g`）：+18 护甲
- `item_null_mantle`（抗魔斗篷，`300g`）：+18 魔抗
- `item_ruby_crystal`（红水晶，`400g`）：+180 生命

### II 阶核心成装与主动对策装（9 件）

- `item_stride_boots`（疾行靴，`750g`）：+1.15 移速 +15 急速
- `item_force_staff`（推推杖，`1100g`）：+12 急速 +150 生命 · 主动：短距冲刺（`16s`）
- `item_blink_dagger`（闪烁短匕，`1250g`）：+0.35 移速 +10 急速 · 主动：跨崖闪烁 `11m`（`15s`，受敌方英雄伤害锁 `3.0s`）
- `item_stasis_hourglass`（金身沙漏，`1300g`）：+32 法强 +22 护甲 · 主动：`2.0s` 金身凝滞无敌不可选（`28s`）
- `item_starlight_scanner`（星光侦测仪，`950g`）：+180 生命 +15 急速 · 主动：显形照亮草丛与高地 `13m`（`20s`）
- `item_purifier_locket`（净世挂坠，`1150g`）：+20 魔抗 +200 生命 · 主动：强驱散 + 220 护盾（`22s`）
- `item_rift_gauntlet`（裂隙护手，`1250g`）：+300 生命 +26 护甲 · 主动：范围震荡减速（`16s`）
- `item_shieldbreaker`（破盾重刃，`1200g`）：+32 攻击力 · 被动：对护盾造成 `200%` 伤害
- `item_mortal_fang`（重伤毒牙，`1150g`）：+26 攻击力 +18% 攻速 · 被动：命中施加 `3s` 重伤（`-40%` 治疗）

### 兵线兵种（4 种）

- `minion_melee`（近战兵）：HP `340` / AD `20`
- `minion_ranged`（远程兵）：HP `210` / AD `28`
- `minion_siege`（攻城车，每 3 波 1 辆）：HP `620` / AD `48`
- `minion_super`（超级兵，摧毁敌方水晶后每波 1 个）：HP `1150` / AD `78` / 护甲 `38`

### 召唤物（1 种）

- `summon_eidolon`（虚灵，谜团 W 召唤/分裂）：HP `210`（+`0.55 AP`）/ AD `24`（+`0.16 AP`）/ 射程 `6.2m` / 持续 `22s` / 每 `6` 次攻击分裂 `1` 次（同施法者上限 `6` 只）

---

## 3. 24 张标签驱动强化（Ⅰ / Ⅱ / Ⅲ 阶各 8 张）

触发节点：`0:00 (Lv.3)` I 阶火花、`Lv.5` II 阶催化、`Lv.10` & `Lv.14` III 阶巅峰。  
智能三选一策略：**≥ 2 张与英雄 `mechanicTags` 匹配 + 1 张通用奇遇**，每局 `1` 次重随（Reroll）。所有衍生伤害强制携带 `isDerivedAugment: true`，杜绝递归死循环，并受独立 `internalCooldownSec`（ICD）约束。

### I 阶·火花（Spark，8 张）

- `aug_t1_keen_edge`（锐锋印记）：`projectile / dash` · +12 攻击力 · 命中追击 24 物理（ICD 2.5s）
- `aug_t1_arcane_spark`（奥术微光）：`aoe / zone / dot` · +18 法强 +8 急速 · 命中追击 28 魔法（ICD 2.5s）
- `aug_t1_kinetic_step`（动能折跃）：`dash / blink` · +0.35 移速 · 位移获 95 护盾（ICD 4s）
- `aug_t1_stone_brace`（磐石壁垒）：`knockback / wall-slam / shield` · +140 生命 +14 护甲
- `aug_t1_frost_echo`（霜语回响）：`cc:slow / root / stun / silence` · +10 急速 · 控敌 36 魔法（ICD 3s）
- `aug_t1_mending_dew`（晨露滋养）：`heal / shield / dispel:*` · +12 魔抗 · 盾/疗后回 55 HP（ICD 4s）
- `aug_t1_eagle_eye`（鹰眼洞察）：`projectile / reveal` · +0.6 射程 +10% 攻速
- `aug_t1_brawl_resolve`（斗志昂扬）：`pull / knockback / cc:disarm` · +100 生命 +10% 韧性 · 击杀回 120 HP

### II 阶·催化（Catalyst，8 张）

- `aug_t2_wall_breaker`（碎壁震响）：`knockback / wall-slam / pull` · +18 攻击力 · 壁撞 95 真伤 + 减 CD 1.5s
- `aug_t2_phase_aegis`（相位护甲）：`dash / blink` · +16 急速 · 位移获 190 护盾（ICD 4.5s）
- `aug_t2_overcharge_orb`（超载秘法）：`projectile / aoe / zone` · +32 法强 · 命中 52 魔法（ICD 2.2s）
- `aug_t2_chain_bind`（连环禁制）：`cc:stun / root / silence / disarm` · +18 急速 +15% 韧性 · 控敌 68 真伤（ICD 3s）
- `aug_t2_sanctuary_pulse`（圣愈脉冲）：`heal / shield / dispel:strong` · +240 生命 +20 魔抗 · 盾/疗后回 110 HP
- `aug_t2_swift_barrage`（疾风箭簇）：`projectile / dot / reveal` · +22% 攻速 +0.4 移速 · 命中 34 物理（ICD 1.8s）
- `aug_t2_thorns_shell`（荆棘重壳）：`shield / knockback / wall-slam` · +26 护甲 +200 生命 · 受损反震 38 魔法
- `aug_t2_predator_hunt`（猎食本能）：`blink / dash / cc:silence / dot` · +20 攻击力 +0.35 移速 · 击杀 180 盾 + 减 CD 2s

### III 阶·巅峰（Apex，8 张）

- `aug_t3_cull_blade`（裁决之刃）：`projectile / blink / dash` · +28 攻击力 · 低血量 35% 以下 140 真伤斩杀
- `aug_t3_cataclysm`（天灾共鸣）：`aoe / zone / cc:stun / root` · +48 法强 +22 急速 · 控敌 115 真伤
- `aug_t3_titan_slam`（泰坦陨击）：`knockback / wall-slam / pull` · +380 生命 +28 护甲 · 壁撞 180 真伤 + 减 CD 2.5s
- `aug_t3_blink_nova`（瞬闪星环）：`dash / blink` · +0.65 移速 +25 急速 · 位移 300 盾 + 减 CD 1.2s
- `aug_t3_immortal_choir`（不朽圣咏）：`heal / shield / dispel:strong / reveal` · +320 生命 +28 魔抗 +20 急速 · 盾/疗回 185 HP
- `aug_t3_storm_tempo`（风暴节拍）：`projectile / dot / reveal` · +32% 攻速 +1.0 射程 · 命中 58 魔法（ICD 1.4s）
- `aug_t3_unstoppable_will`（不屈意志）：`cc:disarm / silence / shield / dispel:basic` · +25% 韧性 +320 生命 · 受损 70 真伤
- `aug_t3_apex_reset`（巅峰收割）：`zone / aoe / dot / blink` · +26 攻击 +26 法强 · 击杀回 280 HP + 减 CD 3.5s
