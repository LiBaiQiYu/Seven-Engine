# Seven Graphics · 研发路线与交接

本页面向维护者和能读取仓库的开发工具。2026-12-16 首次整理，基于 `codex/webgpu-iteration` 的 `cff6d56` 和本地收音机对照示例。**P0 已通过独立副本交接。** 分层、版本和回退规则已有可复验的记录。**P1 / G001 已在同一台 Intel 设备重放双端偏差。** [实测报告](evidence/G001-intel-report.json)保留了完整误差。[URE-0019](../development/ure-0019-ggx.md) 已修正生产 GGX 分布，保留旧反例。后续格点噪声与 TAA 历史修复分别记录。

**最新进度**　先读 [AI 开发交接](HANDOFF.md) 和 [P8 · 持续优化与能力选择](P8-capability-selection.md)（**P0–P8 全部闭环**）。2026-12-22：[蜂鸟示例 feather-bird](../../apps/examples/feather-bird/README.md) 完成参考工程 `codevember-2026/12` 的全场景 No-Three.js 双后端移植；2026-12-23：[缺口清单](feather-bird-port-gaps.md) 中的 ADR-0110..0125 批量落地（预热门面、实时 Reveal、着色器扩展、裁剪/覆写、glTF 构建器、音频、billboard DOF、多方向光、AgX/Neutral/物理 DOF、局部阴影、3D 纹理/体素 IBL 与 `@ure/graphics/advanced`），示例接入见 [HANDOFF.md](HANDOFF.md) 顶部；改动位于 `dev/nuc13-engine-fixes` 分支且未提交（187 files / 538 tests 全通过）。2026-12-23 续作：ADR-0126..0129（WebGL2 懒编译/并行预热、LOD/静态合批、多级 Bloom、运动模糊）+ feather-bird 14 层 `fuzzShells`，全量门禁 194 files / 558 tests 全通过。

## 接手时先做什么

1. 查看 [工程约定](../../AGENTS.md)、[总体设计](../architecture/URE-TD-001.md)、[长期计划](../architecture/URE-PLAN-001.md) 和 [迭代手册](../development/agent-iteration.md)。本专项的设计取舍见 [ADR-0081 提案](../adr/0081-graphics-contracts.md)。
2. 在仓库根目录运行以下命令。只读阶段需要 Git 和 Node.js 22+，CPU 基准无需安装依赖。
3. 按 [任务队列](../development/engine-tasks.json) 的状态接续。先读 [P0 分层与行为契约](P0-boundaries.md)，再从 [G001 · GGX](G001-ggx.md) 开始。若已有人在做，先核对该卡的写入范围与最新证据。

```sh
git status -sb
git log -1 --oneline
node tools/engine-plan.mjs --check
node tools/engine-plan.mjs --next
node --test tools/graphics/ggx-contract.test.mjs
node tools/graphics/ggx-baseline.mjs --json
# P1 离线重放需 Node.js 22.6+，推荐 24
node --experimental-strip-types tools/graphics/test-ggx.mjs --replay docs/graphics/evidence/G001-intel.json.gz
```

**状态以队列为准**。P0 的交接记录为 `URE-0016`，与历史 WebGPU 路线的 Phase 0 分开。`URE-0015` 是任务号，`G001` 是长期实验编号，`P1` 在下表表示研发阶段。队列中的 `priority` 单独表示任务优先级。后续实验按需建卡，先看已有进展，避免重复认领。

### 可直接交给下一个工具的任务说明

> 先读 [P8 · 持续优化与能力选择](P8-capability-selection.md) 与 [AI 开发交接](HANDOFF.md)，重放 P1–P8 归档（`pnpm check:graphics` 53/53）；**P0–P8 已全部闭环**，后续按跨设备矩阵（含 `URE-0009`）与新优化候选持续迭代。

## 研发方向

Seven Engine 继续负责实时世界、模拟和应用集成。Seven Graphics 从已有图形包逐步提炼，目标是让浏览器应用可以独立创建、绘制和释放一个场景。Graphics Lab 承担正确性、跨设备表现和成本验证。当前没有发布独立 Graphics 包，也没有选定新的编译器。

- **稳定部分**包含数学模型、输入域、单位、精度与误差、失败行为、参考数据。每个算法先定义需要保持的行为。
- **可替换部分**包含实现语言、编译器、数据打包方式和硬件执行路径。保留独立的 WebGL2、WebGPU 后端，允许不同硬件选用不同算法，公开近似条件和不支持的能力。
- **迭代方式**是保留失败样本，让人或 AI 提交候选实现，以独立参考、真实 GPU、应用画面和性能结果判断是否采用。变更评价标准时单独说明理由，保留前后数据。

## 研发阶段与完成条件

阶段顺序是规划。未列入队列的工作不视为已经启动，涉及核心接口与兼容性变化时按现有 ADR 流程处理。

| 阶段                                      | 交付                                       | 进入下一阶段所需的证据                                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [P0 设计边界](P0-boundaries.md)           | 分层、版本、升级与回退，G001 v1 参数和检查 | 从独立源码副本定位路线、ADR 与队列，重放正反例。ADR-0081 仍为提案                                                                                                                                            |
| P1 数学契约                               | G001 建立首个完整案例                      | 单机双端读回、GGX 修正、几何高光滤波与线性 HDR 多采样参考/GPU 计时已完成（URE-0015–0021 均在复核）                                                                                                           |
| P2 Graphics Lab                           | 统一实验输入、同步机位、数值与差异显示     | 已在 `studio-compare/lab.html` 完成四路同步对照（CPU / Three.js / WebGL2 / WebGPU）与 Intel 实测归档（URE-0022 复核中）                                                                                      |
| P3 PBR 与颜色                             | G002–G010 逐项验证                         | **已闭环**：[G002](G002-fresnel.md)–[G010](G010-white-furnace.md) 全部完成（URE-0023–0030 复核中），下一阶段 P4                                                                                              |
| [P4 编译工具选择](P4-shader-compilers.md) | 对比手写、WGSL + Naga、Slang 等候选        | **已闭环（URE-0031）**：RTX 4080 双端实测对比精度、绑定、体积与 GPU 耗时并保留失败反例；P5–P6 维持手写基线，WGSL + Naga AOT 为唯一单源候选                                                                   |
| [P5 独立图形入口](P5-standalone-entry.md) | 提炼创建、绘制、恢复与释放接口             | **已闭环（URE-0032 / ADR-0090）**：69,872 三角形调频收音机与 P2 Lab 已脱离 Engine 双端运行（Intel `0/255` 一致、丢失恢复与同画布回退全通过），13/13 既有应用零破坏                                           |
| [P6 轻量化](P6-lightweight.md)            | 分离必需资源和可选渲染通道                 | **已闭环（URE-0033 / ADR-0091）**：Core WebGL2 `23.2 KB` / WebGPU `26.1 KB` gzip（小 Three.js 4.5–5.1×，18 类专项模块零渗漏），冷启动快 9–111×，立方体与收音机双端 `0/255`                                   |
| [P7 HDR 与环境光](P7-hdr-ibl.md)          | 环境立方体、GGX 预过滤、BRDF LUT、多次散射 | **已闭环（URE-0034 / ADR-0092）**：`.hdr` RGBE 编解码、`rgba16f` 6 面 Mipmap 立方体与 Fdez-Agüera 多次散射 IBL（白炉 `r=1` `83→255/255`，材质球/69,872 三角形收音机/海岸场景 Core 双端 `0/255`，零校验错误） |
| [P8 持续优化](P8-capability-selection.md) | 批量测试候选实现并按能力选择               | **已闭环（URE-0035 / ADR-0093）**：`SelectionLedger` 能力门控与自动回滚契约 + RTX 4080 实测 WebGPU Compute IBL 预过滤提速 `64.3×`（`2.40 ms` vs `154.4 ms`，RMSE `2.68e-4`），离线重放与篡改拒绝全通过       |

## 首批实验目录

| 编号                              | 主题               | 核心检验                                                                            |
| --------------------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| [G001](G001-ggx.md)               | GGX 法线分布       | 非负、有限、峰值、投影半球归一化                                                    |
| [G002](G002-fresnel.md)           | Schlick 菲涅耳     | 正入射与掠射极限、反射率范围（Intel 41,050 点已过）                                 |
| [G003](G003-smith.md)             | Smith 可见性       | 明确几何遮蔽项与可见性项的定义，验证掠射极限（Intel 4,032 点已升级高度相关 Smith）  |
| [G004](G004-G005-brdf-lambert.md) | Cook–Torrance BRDF | 固定方向对互易性、方向半球能量上界、glTF 2.0 无色电介质 `kD`（Intel 48 通道已过）   |
| [G005](G004-G005-brdf-lambert.md) | Lambert 漫反射     | 常量入射辐射下验证 `1/π` 因子与反照率，拒绝缺失 `1/π` 反例（与 G004 合并验过）      |
| [G006](G006-srgb.md)              | Linear 与 sRGB     | 分段转换、阈值两侧、往返误差、避免重复编码（RTX 4080 12,336 点已过）                |
| [G007](G007-normal-matrix.md)     | 法线矩阵           | 非均匀缩放、逆转置、不同缓冲布局（RTX 4080 90 浮点已过，修复实例化剪切与 NaN）      |
| [G008](G008-projection.md)        | 相机投影           | 裁剪空间约定、近远平面、视口与深度重建（RTX 4080 768 点已过，消除远平面抵消）       |
| [G009](G009-tonemap.md)           | 色调映射           | 固定曝光、单调性、饱和区域与 HDR 范围（RTX 4080 3,156 点已过，防极端 HDR 溢出）     |
| [G010](G010-white-furnace.md)     | 白炉测试           | 区分单次散射损失和多次散射补偿（RTX 4080 60 点已过，单次 `2.6e-6` / 多次 `1.2e-7`） |

## 现有实验和历史数据

- [收音机对照](../../apps/examples/studio-compare/README.md) 使用 Three.js r180 和 Seven WebGL2。同一份世界空间网格、机位和材质参数，默认关闭环境反射。环境对照模式两侧光照模型不同。该页未接入 Seven WebGPU。初始记录时示例与锁文件改动仍在本地工作区，单独检出 `cff6d56` 不含该页。
- [鹈鹕骑行](../../apps/examples/pelican-ride/README.md) 验证综合画面与交互。[后端对照](../../tools/test-parity.mjs) 验证两侧差异。双后端相近仍需要独立数学参照。
- [蜂鸟移植（feather-bird）](../../apps/examples/feather-bird/README.md) 与[移植缺失项清单](feather-bird-port-gaps.md)：完整程序化蜂鸟场景对照 `codevember-2026/12` 的双后端移植，记录材质/后处理/资产管线/工具链缺口与升级验收。
- 初次体积抽样使用 Vite 6.4.6、ES2022、esbuild 压缩、gzip 9。最小 WebGL2 PBR 立方体约为 Three.js 117,491 B，Seven 133,857 B。样本的初始化路径不同，入口当时为临时脚本。进入 P6 前先固定入口、依赖和配置再定预算，不能据此判断运行性能。
- [设备覆盖 URE-0009](../development/ure-0009-device-coverage.md) 仍需真机证据。首次工作区全仓 `verify` 在格式检查报告 959 个文件，检出换行与 LF 规范存在差异。区分这一历史记录和本轮结果，勿随任务批量改动无关文件。

## 验证和续写

完整仓库按 [手册](../development/agent-iteration.md) 安装 pnpm 10+ 依赖。以下按需分别执行，浏览器验收需要相应设备。

```sh
pnpm install --frozen-lockfile
pnpm check:plan
pnpm check:graphics
pnpm verify
pnpm test:ggx
pnpm test:fresnel
pnpm test:smith
pnpm test:brdf
pnpm test:ggx-sweep
pnpm test:specular-aa
pnpm test:specular-hdr
pnpm test:graphics-lab
pnpm test:lattice
pnpm test:parity
pnpm test:ride
pnpm --filter @ure/example-studio-compare dev
```

每轮在对应实验文档追加 **日期、基线提交和未提交依赖、变更范围、环境、命令、测量结果、限制、回退、下一步**。同步队列的状态与证据链接。长期方向或关键结论改变时再更新 [URE-MEMO-001](../architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)。保留历史数据和失败用例，记录中不写入个人目录、账号或密钥。
