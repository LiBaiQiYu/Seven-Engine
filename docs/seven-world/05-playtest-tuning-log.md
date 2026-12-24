# Seven World — 试玩与无头批跑调优日志

> **文档状态**：`v0.1 Active (M3+)`  
> **运行入口**：[batch-runner.ts](../../apps/seven-world/src/sim/batch-runner.ts)

---

## 1. M3 基线建立（2026-12-24）

- **能力范围**：6 名原型英雄、24 张标签驱动强化、3v3 默认战术 AI（附 5v5 切换开关）、无头批跑报表生成器。
- **验证方式**：[seven-world-m3.test.ts](../../tests/integration/seven-world-m3.test.ts) 包含：
  1. 全部 6 英雄 Q/W/E/R/D 技能原语无异常释放与可走性检查；
  2. 24 张强化三阶分布、Draft-3 `≥ 2` 标签匹配 + 1 通用奇遇、重随上限、ICD 防连触与 `isDerivedAugment` 防递归校验；
  3. 3v3（6 英雄）/ 5v5（10 英雄）AI 协同运行与确定性哈希回放校验；
  4. `runHeadlessBatch` 批跑指标结构与数值健康校验。

### 待办观察（M4+）

- 基于 20–100 局完整无头批跑（`maxMatchSec: 900`）统计蓝红胜率、平均对局时长、浅滩符印争夺率与强化选率/胜率偏差，按 `[Hypothesis]` 逐项调优。
