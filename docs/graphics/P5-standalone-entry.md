# P5 · 独立图形入口（Seven Graphics Standalone Session）

### URE-0032 · 提炼独立创建、绘制、恢复与释放接口并用静物实测验收

- **日期 / 任务**：2026-12-17 · `URE-0032` · 基线 `76b054a`（P0–P4 全量闭环）
- **关联决策**：[ADR-0090](../adr/0090-standalone-graphics-entry.md) · [ADR-0081](../adr/0081-graphics-contracts.md) · [P0 边界](P0-boundaries.md)
- **硬件与环境**：Intel(R) Graphics (`0x0000A7AA`)（WebGL2 `ANGLE D3D11 vs_5_0 ps_5_0` / WebGPU `intel`），Node.js 24.15.0，pnpm 10
- **归档证据**：[P5-standalone-intel.json](evidence/P5-standalone-intel.json) · [测试脚本](../../tools/graphics/test-p5-standalone.mjs) · [离线契约测试](../../tools/graphics/p5-standalone.test.mjs) · [浏览器探针](../../apps/examples/studio-compare/src/p5-probe.ts)

## 1. 交付接口与分层边界

严格沿用既有包依赖 DAG（不预建新包、`@ure/renderer-core` 保持零 DOM/WebGL2/WebGPU 平台类型、`@ure/renderer-webgl2` 与 `@ure/renderer-webgpu` 彼此独立）：

| 包                     | 新增导出                                                                                                                                                                                       | 职责                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ure/renderer-core`   | `createGraphicsSession`、`GraphicsSession`、`GraphicsBackendAdapter`、`GraphicsBackendCandidate`、`GraphicsFrameInput`、`GraphicsStatusEvent`、`GraphicsBackendAttempt`、`GraphicsAbortSignal` | 独立持有 `CapabilityRegistry`、`ViewportMetrics`、`QualityProfile`、`ForwardRenderer` 与后端适配器；统一创建、有序候选回退与审计、尺寸/画质同步、`render`/`renderValidated`、原后端恢复状态机（`ready \| lost \| recovering \| failed \| disposed`）、初始化取消（ADR-0074）与先渲染器后后端的幂等释放。 |
| `@ure/renderer-webgl2` | `createWebGL2GraphicsBackend`、`webgl2BackendCandidate`                                                                                                                                        | 封装 `WebGL2Backend`、画布尺寸同步、真实渲染器设备信息缓存（避免在丢失态缓存回退名）与释放。                                                                                                                                                                                                             |
| `@ure/renderer-webgpu` | `openWebGPUGraphicsBackend`、`webgpuBackendCandidate`（并升级 `openWebGpuSession`）                                                                                                            | 先完成 `requestAdapter` + `requestDevice` 再调用 `canvas.getContext('webgpu')`，避免设备被拒或取消时污染画布；适配 `recover`、`validate`、设备信息与画布尺寸同步。                                                                                                                                       |

## 2. 脱离 Engine 的静物实测结果（调频收音机 69,872 三角形）

[apps/examples/studio-compare/src/views.ts](../../apps/examples/studio-compare/src/views.ts)（调频收音机，支持默认 WebGL2 及 `?backend=webgpu` / `?backend=auto`）与 [apps/examples/studio-compare/src/lab-views.ts](../../apps/examples/studio-compare/src/lab-views.ts)（P2 四路 Graphics Lab）均已脱离 `Engine` 生命周期，改用 `createGraphicsSession`。

| 验收项                          | 命令或步骤                                                                                | 预期                                                                      | 实测（Intel `0x0000A7AA`）                                                             | 结论 |
| ------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---- |
| 独立 WebGL2 vs 旧 Engine WebGL2 | `pnpm test:p5-standalone`                                                                 | 同静物、同相机、同 2048 PCF 阴影完全一致（`0/255`）                       | `maxDiff = 0/255`、`exceed10 = 0.0000%`                                                | 通过 |
| 独立 WebGPU vs 独立 WebGL2      | `pnpm test:p5-standalone`                                                                 | 双后端超 `10/255` 占比 `<= 0.5%`，零 WebGPU 校验错误                      | `maxDiff = 0/255`、`MAE = 0.0000`、`exceed10 = 0.0000%`、0 校验错误                    | 通过 |
| WebGL2 上下文丢失与恢复         | `WEBGL_lose_context` 丢失 → 空提交 → 恢复重绘                                             | 丢失期安全跳过、恢复后重建 69,872 三角形并与失前一致                      | `maxDiff = 0/255`，状态 `[lost -> ready -> disposed]`                                  | 通过 |
| WebGPU 设备丢失与自动恢复       | `simulateDeviceLost()` → 自动重新申请适配器/设备 → 校验重绘                               | 同后端原地恢复（不切换 API）、重建全部网格并零校验错误                    | `maxDiff = 0/255`，状态 `[lost -> recovering -> ready -> disposed]`                    | 通过 |
| 同画布有序候选回退（GPU → GL2） | 模拟 WebGPU 拒绝后落到 `webgl2BackendCandidate`                                           | `fallbackUsed = true`、记录完整 `attempts`、原画布零污染                  | `backendId = webgl2`、`fallbackUsed = true`、`maxDiff = 0/255`                         | 通过 |
| 幂等释放与释放后拒绝            | 双次 `dispose()` 后再调用 `uploadMesh`                                                    | 释放顺序为先渲染器后后端、`isDisposed = true`、抛出 `LifecycleStateError` | WebGL2 / WebGPU / Fallback 三路径均通过                                                | 通过 |
| P2 四路 Graphics Lab 回归       | `pnpm test:graphics-lab`                                                                  | 四组标准样本全通过                                                        | 四样本 `gl2-gpu` 均为 `0/255`（`99.99 dB`），`encoding-greyscale` 对 Three.js `0/255`  | 通过 |
| 工程门禁与既有调用者兼容        | `check:arch`、`check:graphics`、`typecheck`、`lint`、`test`、`check:compat`、`build:apps` | 零新架构警告、无破坏、全部既有应用与旧消费者通过                          | 架构 21 既有警告、图形 50/50、Vitest 118 文件 350/350、兼容 7/7、全应用 13/13 构建通过 | 通过 |

> 注：本机 Windows 工作区检出存在既有 CRLF 换行差异（同 P0 记录，未批量改写无关文件），本次所有修改及新增文件均通过 `prettier --check`。

## 3. 复验与回退

```sh
pnpm test:p5-standalone --replay docs/graphics/evidence/P5-standalone-intel.json
pnpm check:graphics
pnpm check:compat
pnpm build:apps
# 真实硬件重采：
pnpm test:p5-standalone
pnpm test:graphics-lab
```

- **回退**：恢复 `apps/examples/studio-compare/src/{views,main,lab-views}.ts` 并移除 `graphics-{types,session,factory}.ts`、`renderer-{webgl2,webgpu}/src/standalone.ts` 与 P5 探针/文档即可无损回退，所有既有 `Engine` 模块与调用者零受影响。
- **限制**：本次真机仅在 Intel(R) Graphics (`0x0000A7AA`) 上完成双端实测，NVIDIA / Apple / 移动真机待跨设备矩阵补齐；包体积裁剪与按需渲染通道拆分归属下一阶段 **P6（轻量化）**。
- **下一步**：进入 **P6（轻量化）**，分离最小静物必需资源与地形/水体/奇点等可选渲染通道，固定基准入口并记录冷启动、包体、峰值资源与热帧耗时。

## 4. 跨厂商复采（2026-12-17 · NVIDIA RTX 4080）

- **基线提交**：`baff687` · **归档**：[P5-standalone-nvidia.json](evidence/P5-standalone-nvidia.json)
- **设备**：WebGL2 `ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)` / WebGPU `nvidia`
- **结论**：全部 5 项对比与恢复验收均达 **`0/255`**（`MAE = 0.0000`、`exceed10 = 0.0000%`、零 WebGPU 校验错误）：独立 GL2 vs Engine GL2 `0/255`、独立 GPU vs GL2 `0/255`、WebGL2 上下文恢复 `0/255`、WebGPU 自动恢复 `0/255`、同画布 GPU→GL2 回退 `0/255`。
