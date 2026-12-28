# ADR-0119 — 后台线程池异步资产解析（`AsyncAssetParser` / GLB & KTX2）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联缺口**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) `GAP-A03`

## 背景

`AssetManager.loadGlb()` / `loadKtx2()` 此前在主线程同步执行 `parseGlb` / `parseKtx2`。对于大网格（如 `branch.glb` ~50k 三角形及附加资源），下载完成后的同步解析容易造成主线程长任务；同时缺少统一的取消（`AbortSignal`）与分阶段进度（fetch + parse）协议。

## 决策

1. **复用 `@ure/core` `WorkerComputePool`（ADR-0011）**，保持 `@ure/assets` 零平台/DOM 依赖：
   - 新增 `packages/assets/src/worker-parser.ts`：
     - `ASSET_WORKER_TASKS`：`ure.assets.parseGlb`、`ure.assets.parseKtx2`。
     - `collectGltfTransferables` / `collectKtx2Transferables`：去重收集输出 `ArrayBuffer` 供零拷贝 `Transferable` 回传。
     - `registerAssetWorkerHandlers(transport)`：将纯解析函数注册至 `InlineWorkerTransport`（Node/Vitest 或无后台线程环境确定性回退）。
     - `createAssetWorkerMessageHandler()`：供宿主线程脚本直接调用的纯消息分发函数，返回 `{ envelope, transferables }`。
     - `AsyncAssetParser`：支持外部注入 `WorkerComputePool` 或默认自持 inline 池，提供 `parseGlbAsync` / `parseKtx2Async`、`AssetAbortSignal` 前后取消检查（抛出 `name === 'AbortError'`）、进度回调以及可选输入 `ArrayBuffer` 零拷贝传输（`transferInput`）。
2. **`AssetManager` 向后兼容扩展**（`packages/assets/src/asset-manager.ts`）：
   - 构造函数新增可选第二参数 `parser?: AsyncAssetParser`。
   - 新增 `loadGlbAsync(url, options)` 与 `loadKtx2Async(url, options)`：fetch 阶段报告 `0 → 0.5`，解析阶段报告 `0.5 → 1.0`，支持取消与缓存去重；`clear()` 会释放自持的内部解析池。

## 后果

- 大型 GLB / KTX2 可在浏览器后台线程零拷贝解析回传，同时在无头 Node/Vitest 下自动回退至确定性单线程执行。
- 严格遵循 `PlatformBoundary` 架构不变量，`@ure/assets` 不引用任何浏览器全局类型。
