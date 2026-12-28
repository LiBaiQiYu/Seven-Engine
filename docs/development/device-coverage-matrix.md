# 设备与跨厂商覆盖矩阵（独立于任务状态机）

依据 [ADR-0140](../adr/0140-governance-convergence-and-tier0.md)，本矩阵独立承接跨厂商 / 移动端真机验证覆盖账本，与 [engine-tasks.json](./engine-tasks.json) 的工程任务状态机彻底解耦：

- 任务本身在基准平台 + 契约测试 + 证据文档闭环后转入 `done`；
- 未覆盖硬件在本表如实挂账为 `待验`，不阻塞研发队列流转，但作为版本支持声明与发布门禁的诚实边界。

## 1. 硬件覆盖矩阵

| 范围 / 里程碑                                | Windows / NVIDIA (RTX 4080 / 5060) | Windows / Intel iGPU | AMD GPU (dGPU / iGPU) | macOS / Apple Silicon (Metal) | Android (中端 / 高端) | iOS Safari | 证据 / 备注                                                                                              |
| -------------------------------------------- | ---------------------------------- | -------------------- | --------------------- | ----------------------------- | --------------------- | ---------- | -------------------------------------------------------------------------------------------------------- |
| **URE-0009 · 全尺寸与恢复档案**              | Pass (`RTX 5060`, GL2 + WebGPU)    | 待验                 | 待验（未选中 610M）   | 待验                          | 待验                  | 待验       | [ure-0009-device-coverage.md](./ure-0009-device-coverage.md) · [操作单](./device-field-guide.md)         |
| **URE-0015–0025 · P0–P3 (GGX/Lab/BRDF)**     | Pass (`RTX 4080`, 见证据)          | Pass (见各证据文档)  | 待验                  | 待验                          | 待验                  | 待验       | [G001](../graphics/G001-ggx.md) – [G005](../graphics/G004-G005-brdf-lambert.md)                          |
| **URE-0026–0030 · P3 (sRGB/矩阵/投影/白炉)** | Pass (`RTX 4080`, GL2 + WebGPU)    | 待验                 | 待验                  | 待验                          | 待验                  | 待验       | [G006](../graphics/G006-srgb.md) – [G010](../graphics/G010-white-furnace.md)                             |
| **URE-0031–0038 · P4–P11 (`@ure/graphics`)** | Pass (`RTX 4080`, GL2 + WebGPU)    | 待验                 | 待验                  | 待验                          | 待验（ASTC/ETC2）     | 待验       | [P11](../graphics/P11-standalone-graphics-sdk.md) · [P10](../graphics/P10-compressed-textures.md)        |
| **URE-0039 · Compute 粒子 & 热辐射碎块**     | Pass (`RTX 4080`, GL2 + WebGPU)    | 待验                 | 待验                  | 待验                          | 待验                  | 待验       | [ADR-0104](../adr/0104-compute-particles-and-instanced-emissive.md)                                      |
| **Seven World `0.1.0-alpha`**                | Pass (`RTX 4080`, GL2 + WebGPU)    | 待验                 | 待验                  | 待验                          | 待验                  | 待验       | [seven-world-flame-system.md](./seven-world-flame-system.md) · [water](./seven-world-water-rendering.md) |

> 图例：`Pass` = 已有可复核实机记录（不代表覆盖全部驱动版本）；`待验` = 缺少实机或尚未执行复测，禁止在对外文档宣称已兼容。

## 2. 历史 `review` 挂账收口记录（2026-12-28）

以下 24 项已于 2026-12-28 依据 [ADR-0140](../adr/0140-governance-convergence-and-tier0.md) 从 `engine-tasks.json` 的 `review` 转入 `done`，其未完成的跨厂商/移动端复核统一由上表持续追踪：

- `URE-0015`、`URE-0017`–`URE-0039`（共 24 项）。

## 3. `URE-0009` 阻塞与解阻条件

- **当前状态**：`blocked`
- **责任人**：项目维护者（硬件环境 owner）
- **已完成部分**：Windows / NVIDIA 桌面基线（RTX 5060）、DPR 3→2 限幅、启动失败回退、设备丢失恢复及 `device-field-guide.md` 采集入口均已通过。
- **解阻条件**：
  1. 接入至少 1 台可调试中端 Android 与 1 台高端移动设备，按 [device-field-guide.md](./device-field-guide.md) 采集非零安全区、触摸、系统旋转、锁屏恢复与 10 分钟稳定性 JSON。
  2. 接入至少 1 台浏览器实际选中非 NVIDIA 适配器（AMD 或 Apple Silicon Metal）的桌面设备，复核 WebGL2/WebGPU 画面与帧预算。
- **复测结果归档位置**：`docs/performance/` 与 [ure-0009-device-coverage.md](./ure-0009-device-coverage.md)。
