# ADR-0131: 通用动画关键帧事件系统

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联**: [ADR-0007](./0007-animation-architecture-and-skinning-pipeline.md)、[ADR-0013](./0013-animation-fsm-terrain-los-and-world-overlay-mask.md)

## 背景

MOBA / ARPG / 动作游戏中，攻击前摇命中帧（`attack-hit`）、技能出手帧（`cast-release`）、脚步声（`footstep`）、挥刀特效（`vfx-slash`）必须与骨骼动画播放进度精确对齐。此前 `AnimationClip` 仅保存骨骼 TRS 轨道，`AnimationPlayer` 没有时间轴事件机制，游戏逻辑只能靠脆弱的外部计时器近似。

## 决策

1. **事件数据结构与纯函数求值**（`packages/animation/src/events.ts`）
   - 新增 `AnimationEvent`（`time`、`name`、`payload?`）、`AnimationEventTrigger` 与 `AnimationEventListener`。
   - `sortAnimationEvents` 对片段事件做不可变时间排序（同时间保持插入顺序）。
   - `collectClipEventsInStep` 基于**未折叠连续时间区间** `(unwrappedPrev, unwrappedNext]` 确定性收集跨越的事件，完整覆盖：
     - `once` 正放 / 倒放（首帧 `includeInitialStart` 可触发 `t === 0`，结束帧 `t === duration` 不重复触发）；
     - `loop` 跨接缝与大 `dt` 多圈回绕（每圈触发一次，接缝零漏触发零双触发）；
     - `ping-pong` 偶数正段 / 奇数反段折返。
2. **`AnimationClip` 扩展**（`packages/animation/src/keyframe.ts`）
   - 构造函数新增可选第 5 参数 `events?: readonly AnimationEvent[]`，暴露只读 `readonly events`。
3. **`AnimationPlayer` 双模式分发**（`packages/animation/src/player.ts`）
   - `PlayClipOptions` 新增可选 `minEventWeight?: number`（默认 `0.05`，防止权重几乎为零的淡出动作误发命中事件）。
   - 支持 **push 订阅**（`onEvent(listener)` 返回退订函数 / `offEvent`）与 **pull 零 GC 队列**（`drainEvents(out?)`，适合 ECS 系统每帧固定阶段集中消费；队列硬上限 256 防止未消费泄漏）。
   - 复用内部 `stepEvents` 数组，稳态播放零临时数组分配；保留 `unwrappedTime` 与 `eventArmed` 精确追踪重播/跳转。

## 边界与后果

- 严格限定在 `@ure/animation`（仅依赖 `@ure/math` 与 `@ure/core`），不耦合音频/特效/物理/DOM。
- 无头确定性：在 Node/Vitest 下通过固定 `dt` 推进可 100% 复现事件触发序列，便于回放与网络校验。

## 验证

- `packages/animation/tests/vat-and-events.contract.test.ts`：排序稳定、`once` 正/倒放边界、`loop` 跨圈与大 `dt` 多圈、`ping-pong` 折返、权重门控 `minEventWeight`、`onEvent` + `drainEvents` 语义。
