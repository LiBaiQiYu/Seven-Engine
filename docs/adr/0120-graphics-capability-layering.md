# ADR-0120 — `@ure/graphics` 能力分层与 `@ure/graphics/advanced` 高级子路径

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联缺口**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) `GAP-G01`

## 背景

`@ure/graphics`（ADR-0096/0102）默认导出基于 `CoreRenderer`/`CoreMaterial` 的轻量门面以保证小体积与零构建 JS 体验，导致需要 `ForwardRenderer`、`GraphicsSession`、4× MSAA HDR 后处理、双场景 Reveal、裁剪平面、着色器扩展、线框、帧抓取或异步资产解析的应用必须直接跨包导入 `@ure/renderer-core`、`@ure/renderer-webgl2`、`@ure/renderer-webgpu` 与 `@ure/assets`。

## 决策

1. **保持默认 `@ure/graphics` Core 入口零膨胀**：不修改 `packages/graphics/src/index.ts` 的轻量边界。
2. **新增 `@ure/graphics/advanced` 子路径**（`packages/graphics/src/advanced.ts` + `package.json` `exports["./advanced"]`）：
   - 精选透出 `ForwardRenderer`、`GraphicsSession`、`createGraphicsSession`、`Material`、`RenderEnvironment`、`SceneOverlayRenderPass`、`SubmissionOverrideBuilder`、裁剪平面工具、着色器扩展工具、`FrameCapture*` / `Prewarm*` 契约、全管线 WebGL2/WebGPU 后端候选、`createWireframeMesh`/`countMeshLineSegments`、`AssetManager`/`AsyncAssetParser`/`buildGlbResources`/`loadGlbResources`。
3. **文档化能力分层**：在 `packages/graphics/README.md` 增补 Core 与 Advanced 的清晰选型指南。

## 后果

- 轻量场景继续享受 Core 的最小打包体积与纯 JS 友好的 `createGraphics()`。
- 高级示例与应用可从单一 `@ure/graphics/advanced` 入口按需 tree-shake 获取完整渲染管线，无需自行发现多套内部包。
