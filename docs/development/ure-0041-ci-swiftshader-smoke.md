# URE-0041 · CI 无头浏览器（SwiftShader）图形冒烟与双端 Parity 检查

### URE-0041 · CI 无头浏览器（SwiftShader）图形冒烟与双端 Parity 检查

- 日期：2026-12-30
- 分支：`dev-7w`（起点 `3748809`）
- 关联决策：[ADR-0140](../adr/0140-governance-convergence-and-tier0.md)、[ADR-0141](../adr/0141-graphics-alpha-single-package-distribution.md)、[device-coverage-matrix.md](./device-coverage-matrix.md)
- 写入范围：`packages/renderer-webgpu/src/browser-device.ts`、`packages/renderer-webgpu/tests/browser-session.contract.test.ts`、`tools/browser-check.mjs`、`apps/examples/studio-compare/tests/p11-graphics-js.html`、`tools/graphics/test-p11-graphics-sdk.mjs`、`tools/graphics/p11-graphics-sdk.test.mjs`、`tools/ci-browser-smoke-model.mjs`、`tools/ci-browser-smoke.mjs`、`tools/ci-browser-smoke.test.mjs`、`package.json`、`.github/workflows/engine-checks.yml`、`docs/development/engine-tasks.json`、`docs/development/changelog-handoff.md`、`docs/graphics/HANDOFF.md`、本文档。
- 排除项：不修改 `AGENTS.md`（保持 `<= 10 KB`）、不改写历史归档证据 `docs/graphics/evidence/P11-graphics-sdk-nvidia.json`、不伪造真机 GPU / 跨厂商兼容性结论。

#### 1. 关键改动摘要

1. **诚实的软件适配器命名（`packages/renderer-webgpu/src/browser-device.ts`）**：新增 `formatWebGpuAdapterName()`，在 `description` 为空时拼接 `vendor` 与 `architecture`/`device`，若为 fallback 适配器且名称未含软件标识则附加 `(software fallback)`。实测 SwiftShader 显示为 `google swiftshader`，NVIDIA 显示为 `nvidia lovelace`。
2. **跨平台 SwiftShader 启动与 stderr 诊断（`tools/browser-check.mjs`）**：导出纯函数 `resolveChromeExecutable()`（覆盖 Windows/macOS/Linux 常见路径与 `CHROME_PATH`）与 `buildBrowserLaunchArgs()`（支持 `--software` 启用 ANGLE SwiftShader + `--enable-unsafe-swiftshader` + `--enable-unsafe-webgpu` 与 Linux CI `--no-sandbox`/`--enable-features=Vulkan`）；保留 4 KB stderr 尾部写入退出/超时错误；仅在 `runner` 非空时注入 `<script>`，修复自有脚本 HTML 页面被注入空模块的问题。保持全部 35+ 既有调用方向后兼容。
3. **P11 v1/v2 双版本校验（`apps/examples/studio-compare/tests/p11-graphics-js.html` + `tools/graphics/test-p11-graphics-sdk.mjs`）**：
   - `checkP11Report()`（`schemaVersion: 1`）**原封保留**，继续完整重放历史归档 `docs/graphics/evidence/P11-graphics-sdk-nvidia.json`。
   - 新增 `checkP11LiveReport()`（`schemaVersion: 2`），反映 `0.1.0-alpha` 合入 ADR-0110..0138 后的体积预算（`dual <= 95,000 B`、`webgl2 <= 50,000 B`、`webgpu <= 55,000 B` gzip-9，双端单包均 `< Three.js r180 / 2`），增加 `uniqueColors >= 20` 防黑屏与 `consoleErrors === []`，并严格区分 `hardware`（拒绝软件设备，要求 `hardwareGpuVerified === true`）与 `software-swiftshader`（强制 `hardwareGpuVerified === false`，支持 `--require-webgpu` 或验证干净 WebGL2 回退）。
4. **统一 CI 冒烟与失败分类（`tools/ci-browser-smoke-model.mjs` + `tools/ci-browser-smoke.mjs`）**：
   - `classifySmokeError()` 区分 `env-limitation`（缺浏览器、沙箱/显示服务失败、软件 WebGPU 适配器缺失）与 `regression`（着色器校验错误、空白画布、drawCall 异常、像素/材质超差、运行时异常）。
   - 执行 **Check 1**（`@ure/graphics` P11 纯 JS SDK）与 **Check 2**（`apps/playground/parity.html` 关键渲染子集 6 步：`initial-csm`、`csm`、`terrain`、`post`、`terrain`、`mesh`）。
   - 产出结构化 JSON 与 Markdown Step Summary（`dist/ci-smoke/swiftshader-smoke-report.json` / `swiftshader-smoke-summary.md`），自动附加“仅代表 SwiftShader 软件渲染，不代表真机 GPU 覆盖”声明；退出码 `0` = 通过、`1` = 回归失败、`2` = 环境限制。
5. **CI 工作流接入（`.github/workflows/engine-checks.yml`）**：
   - `headless` 新增 `pnpm check:ci-smoke` 纯 Node 单元测试。
   - 新增 `browser-smoke` 作业（`needs: headless`，`ubuntu-latest`）：校验/安装 Chromium、运行 `pnpm test:ci-smoke`（`URE_BROWSER_SOFTWARE=1`）、上传 `swiftshader-browser-smoke` artifact 并写入 Step Summary。
   - 新增可选自托管真机槽位 `gpu-hardware`（`if: github.event_name == 'workflow_dispatch' && inputs.run_gpu_hardware == true`，`runs-on: [self-hosted, gpu]`）：执行严格真机模式 `pnpm test:p11-graphics-sdk` 与完整 `pnpm test:parity`。

#### 2. 本地实测结果（Windows 11 / Chrome `159.0.8154.113`）

| 验收项                                     | 命令                                                                         | 预期                                                               | 实测                                                                                                                                                                                                 | 结论 | 证据位置                                      |
| :----------------------------------------- | :--------------------------------------------------------------------------- | :----------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--- | :-------------------------------------------- |
| 冒烟模型与参数单元测试                     | `pnpm check:ci-smoke`                                                        | 全通过                                                             | 5/5 passed（`57 ms`）                                                                                                                                                                                | 通过 | `tools/ci-browser-smoke.test.mjs`             |
| P11 v1 归档与 v2 双模式反例测试            | `node --test tools/graphics/p11-graphics-sdk.test.mjs`                       | 全通过                                                             | 3/3 passed（`215 ms`）                                                                                                                                                                               | 通过 | `tools/graphics/p11-graphics-sdk.test.mjs`    |
| SwiftShader 双端 P11 SDK + Playground 子集 | `pnpm test:ci-smoke -- --require-webgpu`                                     | `PASS`、`hardwareGpuVerified: false`、双端超差 `<= 0.5%`、0 报错   | `GL2=ANGLE (...SwiftShader...)`、`GPU=google swiftshader`；P11 `uniqueColors=440`、`maxDiff=1`、`>10=0.0000%`；Playground 6 步全通过（`maxDelta=1`、`worst>10=0.0197%` @ `4:post`）；总耗时 `25 s`   | 通过 | `dist/ci-smoke/swiftshader-smoke-report.json` |
| 真机 NVIDIA RTX 4080 严格 P11 验收         | `pnpm test:p11-graphics-sdk -- --out dist/ci-smoke/p11-hardware-report.json` | `hardwareGpuVerified: true`、非软件设备、`maxDiff <= 10`、0 校验错 | `GL2=NVIDIA GeForce RTX 4080`、`GPU=nvidia lovelace`；`dual=81,110 B gz`、`webgl2=41,852 B gz`、`webgpu=45,684 B gz`；`webgpuVsWebgl2`: `maxDiff=7`、`mae=0.000376`、`>10=0.0000%`；`autoVsWebgpu=0` | 通过 | `dist/ci-smoke/p11-hardware-report.json`      |

> 注：Ubuntu `ubuntu-latest` CI 上的真实运行结果将在推送后由 GitHub Actions `browser-smoke` 作业验证（本地仅验证 Windows SwiftShader + NVIDIA RTX 4080）；若 Linux 容器缺少硬件 Vulkan 或软件 WebGPU 适配器，脚本会诚实标出 `env-limitation` 并保留 WebGL2 回退诊断路径。

#### 3. 包体积预算说明（P11 v1 → v2）

- P11 v1（2026-12-17）记录 `dual = 50,199 B`、`webgl2 = 35,343 B`、`webgpu = 38,749 B` gzip-9；`0.1.0-alpha`（合入 ADR-0110..0138 后）实测 `dual = 81,110 B`、`webgl2 = 41,852 B`、`webgpu = 45,684 B` gzip-9。
- `checkP11Report`（v1）继续用于历史证据重放；`checkP11LiveReport`（v2）为当前生产预算门禁（`dual <= 95 KB`、`webgl2 <= 50 KB`、`webgpu <= 55 KB`，单端仍 `< Three.js r180 / 2`）。

#### 4. 回退策略与剩余边界

- **回退**：从 `.github/workflows/engine-checks.yml` 移除 `browser-smoke` 与 `gpu-hardware` 作业及 `headless` 中的 `check:ci-smoke` 步骤，保留 `headless` 与 `apps-matrix` 正常运行；`tools/browser-check.mjs` 与 `test-p11-graphics-sdk.mjs` 默认保持向后兼容。
- **边界**：SwiftShader 软件渲染不构成跨厂商真机（AMD / Apple Silicon / Intel / 移动端）兼容性声明，也无法覆盖真机驱动差异、帧率性能与设备丢失；上述覆盖继续由 [device-coverage-matrix.md](./device-coverage-matrix.md) 独立追踪。
