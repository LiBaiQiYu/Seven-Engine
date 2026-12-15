# 干净环境门禁与兼容性验证

### URE-0008 · 让架构和兼容性检查可在干净环境重复运行

2026-12-14，执行者 Codex，待独立复核。分支 `codex/webgpu-iteration`，起点 `48ea5ce` 加已有 WebGPU、URE-0001 至 0007 未提交改动。本轮候选保存在工作区，文件与命令见[任务清单](engine-tasks.json)。遵循 [ADR-0002](../adr/0002-monorepo-conventions.md) 和 [ADR-0003](../adr/0003-ai-native-low-coupling-and-responsive-architecture.md)。未调整引擎公共 API、依赖白名单、测试别名或运行时依赖。

#### 复现与处理

1. 初版架构夹具五项中四项失败。检查器把注释中的深路径误判为导入，放过了 `../src-other/data`、动态深路径和类型查询中的反向依赖。改为使用已有 TypeScript 编译器读取字面量模块路径，并按目录分隔符判断越界。补查可选依赖。动态拼接的模块名仍无法静态判断。
2. [架构夹具](../../tools/architecture.test.mjs) 在独立小目录里运行真实检查器，验证正确示例、退出码、规则类别及诊断路径。反向依赖用 camera 指向 renderer-core 或 physics 的反例。
3. [旧调用方](../../tools/fixtures/core-0.1/consumer.ts) 验证模块注册、令牌解析、手动推进 20ms、重复释放和驱动停止。用 `git ls-tree` 与 `git show` 提取 `48ea5ce` 的 tsconfig.base.json 和 packages/core 的配置、清单与源码，临时构建后运行同一消费者，确认旧版可用。
4. [兼容测试](../../tools/compatibility.test.mjs) 只复制包清单与 dist，使用严格 TS、Bundler 解析和 tsx 执行。分别删除副本中 ManualFrameDriver 的声明导出和 JS 导出，要求出现指向该名称的编译错误和运行时缺失导出错误。覆盖一个代表性调用链，未验证全部导出或原生 Node ESM 加载。

#### 环境与结果

Windows x64，Node 24.14.1，pnpm 12.21.0。按[手册](agent-iteration.md)运行 `pnpm check:clean`。本机系统临时目录和工作区分属不同磁盘，运行时指定已有 pnpm 存储 `E:\.pnpm-store`。不复用工作区安装树、包产物或增量构建信息。引擎热路径未变，基准、种子、DPR 和画质不适用。

| 验收项             | 命令或步骤        | 预期                             | 实测                                | 结论 | 证据位置                                            |
| ------------------ | ----------------- | -------------------------------- | ----------------------------------- | ---- | --------------------------------------------------- |
| 干净安装           | pnpm check:clean  | 按锁文件建立新依赖树             | 32 个工作区项目，复用本地包缓存     | 通过 | [临时副本脚本](../../tools/clean-check.mjs)         |
| 基础门禁           | pnpm verify       | 架构、类型、lint、格式和测试通过 | 93 文件 268 测试，20 条已有长度警告 | 通过 | package.json                                        |
| 计划               | pnpm check:plan   | 清单有效且反例被拒绝             | 10 项有效，5 个测试通过             | 通过 | tools/engine-plan.test.mjs                          |
| 边界和兼容         | pnpm check:compat | 正例可用，反例按预期失败         | 6 个架构测试和 1 个旧消费者测试     | 通过 | 上述两组夹具                                        |
| 应用构建           | pnpm build:apps   | 所有应用完成打包                 | 10 个入口通过，保留 Vite 分块警告   | 通过 | apps 下各包 build 脚本                              |
| 远端作业           | GitHub Actions    | 同一组命令分步执行               | 未推送，尚无托管运行记录            | 待验 | [工作流](../../.github/workflows/engine-checks.yml) |
| 浏览器、GPU 与真机 | 设备矩阵          | 真实设备独立运行                 | 无头作业未执行这些测试              | 待验 | URE-0009                                            |

#### 回退与后续

若新增检查误报阻塞，保留反例和诊断，按本轮文件范围撤回新增脚本、工作流、任务引用和相关检查器改动，保留原 `pnpm verify` 并重跑。下一步由复核者重放干净验证，核对仓库提交包含所有新文件，在获准推送后核对 Linux 托管结果。无发布步骤。
