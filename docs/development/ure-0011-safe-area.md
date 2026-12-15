# 第七世界安全区

### URE-0011 · 同步 HUD 与引擎视口

2026-12-15，执行者：Codex，独立复核与收口：Antigravity，`codex/webgpu-iteration` 的 `48ea5ce` 加未提交工作区。Windows 11、HeadlessChrome 159、NVIDIA。本轮仅验证应用接入，沿用 [ADR-0003](../adr/0003-ai-native-low-coupling-and-responsive-architecture.md)。已复核通过。

#### 复现与修复

[浏览器用例](../../tools/test-world.mjs)在初始化前按上、右、下、左注入 17、23、29、31 CSS 像素。旧测量在默认后端返回四个 0，首个断言失败。保留此用例可重放。

[HUD](../../apps/the-seven-world/src/styles.css)将四个环境变量放到根样式。[应用](../../apps/the-seven-world/src/main.ts)只在创建、初始化完成及窗口 resize 时读取，沿用 ViewportInput.safeArea。引擎收到原始逻辑边距。HUD 的 12 或 10 像素最小留白、相机投影、画布分辨率和输入坐标系保持原规则。没有新增监听器、逐帧样式读取或公共接口。

#### 2026-12-15 复核与右键上下文修复

- **根因定位**：窄屏旋转回竖屏后右键点击桥心偶发保持“停止”，并非旋转或安全区坐标偏移导致。当蓝方兵线（如 `blue-melee-1`）行进至桥心时，右键命中友方单位进入 `res.kind === 'follow'` 分支；此前 [main.ts](../../apps/the-seven-world/src/main.ts) 的 `follow` 分支只派发了指令未更新 `#status-line`，且 [hero-unit.ts](../../apps/the-seven-world/src/hero-unit.ts) 的 `update` 未处理 `evalAction.kind === 'follow'`，导致英雄停留在 `待命` 且状态栏仍停留在上一次的“停止”。
- **修复**：在 [main.ts](../../apps/the-seven-world/src/main.ts) 的 `follow` 分支补充状态回显（`🤝 右键跟随友军 [targetId]`），在 [hero-unit.ts](../../apps/the-seven-world/src/hero-unit.ts) 补齐 `evalAction.kind === 'follow'` 的跟随移动与目标消亡自动完成逻辑；同时在 [tools/test-world.mjs](../../tools/test-world.mjs) 窄屏每次旋转（`75vw` / `100vh`）后增加真实右键上下文断言（必须解析为 `右键移动`（且桥心误差 < 3）、`右键攻击目标` 或 `右键跟随友军`，不得滞留“停止”），并保留 `M` 键 + 左键明确选地桥心精度断言。

#### 验收

| 验收项                         | 命令                          | 实测结果                                                                                                                                                                                                                                         | 结论 |
| ------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 基础门禁                       | `pnpm verify`                 | 93 文件 / 268 项测试通过，20 条既有文件长度提示                                                                                                                                                                                                  | 通过 |
| 应用构建                       | `pnpm game:seven-world:build` | `tsc --noEmit && vite build` 1.19s 通过（保留 >500 kB 分包提示）                                                                                                                                                                                 | 通过 |
| 双后端安全区、旋转与右键上下文 | `pnpm test:world`             | 窄屏 DPR 1（544×773）、窄屏 DPR 3（1088×1546，balanced 限至 2）、宽屏 DPR 1（1424×773）下 WebGL2、WebGPU、拒绝设备、缺 API 回退全通过；两端帧间隔中位数 13.3ms / P95 13.4ms；旋转后右键上下文与 `M`+左键桥心误差 < 3、HUD 拦截与小地图攻移全通过 | 通过 |
| 重复装卸生命周期               | `pnpm test:world-lifecycle`   | WebGL2（61 监听）/ WebGPU（59 监听）各 3 次装卸结束，8 项计数全归 0                                                                                                                                                                              | 通过 |
| 设备探针导出                   | `pnpm test:device-export`     | 下载本地 JSON（150 帧）通过                                                                                                                                                                                                                      | 通过 |

模拟改变画布方向与 CSS 变量。未验证无 resize 事件的系统边距变化、真实触摸、刘海屏与系统旋转。[URE-0009](ure-0009-device-coverage.md) 仍需按[设备操作单](device-field-guide.md)核对。

#### 回退

如果设备报告与原生环境变量不符，保留报告与失败用例，撤回应用测量中的 safeArea 输入，保留 HUD 的 CSS 防遮挡，暂停对应设备非零边距支持声明。
