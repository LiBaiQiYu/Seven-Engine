# ADR-0148: 极坐标视野求解器零分配快速路径与音频热路径零分配

- **Status:** Accepted
- **Date:** 2026-12-31
- **Authors:** Seven Engine Team
- **Related:** ADR-0010, ADR-0013, ADR-0114, ADR-0139, ADR-0140, ADR-0145, ADR-0146, ADR-0147

## 背景

全维度性能审计（见 [engine-perf-and-defect-plan.md](../development/engine-perf-and-defect-plan.md)）确认以下两项高收益、零冲突 CPU 热点：

1. `@ure/terrain`（D8）的 `HeightmapViewshedSolver` 在 128×128 极坐标视野场景（84 棵树、1 英雄 + 3 守卫）中实测 `1.468 ms` mean / `3.96 ms` p99，热路径存在逐像素 `Math.atan2`、浮点除法、全射线无效遮挡尾部平滑、圆外角点遍历及每观察者对象分配。
2. `@ure/audio` 的 `AudioSystem` 每次调用 `playOneShot` / `triggerEvent` 均通过 `makeTriggerCtx()` 分配临时上下文对象与 4 个闭包；`update()` 每帧无条件向后端下发 `setReverbPreset()`。

注：`@ure/renderer-core`（ADR-0145）、`@ure/renderer-webgpu`（ADR-0146）及 `@ure/renderer-webgl2`（ADR-0147）均已独立落地。

## 决策

### 1. `@ure/terrain`：`PolarViewshedWorkspace` 零分配快速路径

- 预分配 `invDist: Float32Array`、`rayMaxVisStep: Int32Array` 与 `HeightmapViewshedSolver` 内部复用的 `polarParams` 参数对象。
- Pass 1 极坐标地平线扫描使用预计算倒数距离、增量网格坐标步进（`fx += stepFx; fz += stepFz`）、`fill(0)` 快速清零遮挡尾部并记录每射线最大可见步长 `rayMaxVisStep[r]`。
- Pass 2 环形 3-tap 角向半影平滑仅覆盖邻域 `[1..activeEnd]`，跳过全遮挡尾部。
- Pass 3 极坐标→笛卡尔双线性投影按行弦 `halfX = sqrt(radiusSq - dzSq)` 裁剪圆外角点，内联三次 Hermite 平滑并使用标准 Abramowitz & Stegun 4.4.49 minimax `fastAtan2Positive`（全象限最大误差 `< 1.5e-5 rad`）替代 `Math.atan2`。
- `flying` 快速路径同步采用行弦裁剪与 `innerRadiusSq` 提前通过。

### 2. `@ure/audio`：`AudioSystem` 构造期上下文复用与混响脏检查

- 在 `AudioSystem` 构造函数中一次性构建只读 `triggerCtx` 并删除 `makeTriggerCtx()`，消除每次触发音效时的对象与闭包分配。
- 缓存 `lastReverbPreset` 与 `lastReverbWet`，仅在混响预设变更或湿度差值 `> 1e-3` 时调用 `backend.setReverbPreset()`；`dispose()` 时重置缓存。

## 不变量与兼容性

- 严格遵守零全局可变单例；全部缓存归属实例。
- 所有修改的 `packages/*` 源文件严格保持 `<= 450` 行。
- 完全保留 `@ure/terrain` 与 `@ure/audio` 公共 API 及确定性输出。
