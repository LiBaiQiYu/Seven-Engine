# M0 性能微基准基线（Performance Baseline）

- **测试日期**：2026-12-09
- **运行环境**：Node.js v24.14.1 / Vitest Bench 3.2.7（Windows x64）
- **复现命令**：`pnpm bench`

---

## `@ure/math` 热路径基线

| 基准项                                   | 吞吐量（ops/sec） | 平均耗时（ms） |    RME |    样本数 |
| ---------------------------------------- | ----------------: | -------------: | -----: | --------: |
| `Matrix4.multiplyMatrices (in-place)`    |        17,490,124 |         0.0001 | ±0.61% | 8,745,062 |
| `Matrix4.invert (in-place)`              |        13,050,550 |         0.0001 | ±0.12% | 6,525,275 |
| `Frustum.intersectsAABB (p-vertex)`      |        11,121,180 |         0.0001 | ±0.15% | 5,560,590 |
| `Quaternion.slerpQuaternions (in-place)` |        10,261,730 |         0.0001 | ±0.13% | 5,130,865 |
| `OBB.intersectsOBB (15-axis SAT)`        |         5,875,192 |         0.0002 | ±0.16% | 2,937,597 |

## `@ure/core` 热路径基线

| 基准项                                             | 吞吐量（ops/sec） | 平均耗时（ms） |    RME |    样本数 |
| -------------------------------------------------- | ----------------: | -------------: | -----: | --------: |
| `TimeSystem.step (steady 60Hz frame)`              |        19,445,482 |         0.0001 | ±1.04% | 9,722,741 |
| `ObjectPool.acquire + release (warm pool)`         |        19,368,560 |         0.0001 | ±0.67% | 9,684,280 |
| `EventBus.emit (single listener, steady dispatch)` |        18,663,716 |         0.0001 | ±0.50% | 9,331,860 |

---

> 后续涉及数学运算、时间累加器、对象池、事件派发、物理或渲染热路径的改动，必须运行 `pnpm bench` 与本基线比对，确认无明显性能退化。
