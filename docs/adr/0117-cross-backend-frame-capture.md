# ADR-0117 — 跨后端帧抓取与异步像素回读接口（`captureFrame`）

- **Status:** Accepted
- **Date:** 2026-12-23
- **关联缺口**：[feather-bird-port-gaps.md](../graphics/feather-bird-port-gaps.md) `GAP-R05`

## 背景

`IRenderBackend` / `ForwardRenderer` / `GraphicsSession` 此前没有统一的跨后端帧抓取或离屏目标回读接口。调用方在 WebGL2 下需依赖 `drawImage(canvas)`（且受 `preserveDrawingBuffer: false` 限制），在 WebGPU 下则必须退回 `toDataURL()` + 图片解码，造成后端分支与编码延迟。

## 决策

1. **`@ure/renderer-core` 统一契约**（`packages/renderer-core/src/capture-types.ts`）：
   - `FrameCaptureRegion`：左上角原点的物理像素子矩形 `{ x, y, width, height }`。
   - `FrameCaptureOptions`：`{ target?: FramebufferHandle | null; region?: FrameCaptureRegion }`。
   - `FrameCaptureResult`：统一返回紧凑排列、**自上而下（top-down）**的 RGBA8 字节数组 `{ width, height, data: Uint8Array, format: 'rgba8' }`。
   - 提供纯函数工具：`normalizeCaptureRegion`、`flipRowsRgba8InPlace`、`floatToUnorm8`、`halfFloatToUnorm8`。
   - `IRenderBackend.captureFrame?(options)`、`ForwardRenderer.captureFrame(options)`、`GraphicsSession.captureFrame(options)` 透传调用并在 disposed / context-lost / 未实现时安全返回 `null`。
   - `MockRenderBackend.captureFrame` 通过独立 `mock-capture.ts` 返回确定性清屏色 RGBA8 数据。
2. **`@ure/renderer-webgl2`**（`packages/renderer-webgl2/src/gl-capture.ts`）：
   - 绑定目标 FBO（或默认缓冲）；若目标为 MSAA，先调用 `resolveGlFramebuffer` 解析到单采样纹理。
   - `GlFramebufferRecord` 新增 `isHdr` 标记：HDR FBO 按 `gl.FLOAT` 读回并 clamp 打包为 RGBA8，普通缓冲按 `gl.UNSIGNED_BYTE` 读取。
   - 使用左上角坐标换算 `glY = fullH - region.y - region.height`，并在返回前原地垂直翻转行序（`flipRowsRgba8InPlace`），`finally` 中精确恢复此前绑定的 FBO。
3. **`@ure/renderer-webgpu`**（`packages/renderer-webgpu/src/gpu-capture.ts`）：
   - 在 `context.configure` 与离屏 `colorTexture`（单采样）增加 `COPY_SRC` 用法。
   - 通过 `copyTextureToBuffer` 写入 256 字节行对齐的 `COPY_DST | MAP_READ` 暂存缓冲，`mapAsync(1)` 后按格式解包：`rgba16float` 经 `halfFloatToUnorm8`、`bgra8unorm` 交换 R/B、`rgba8unorm` 直接拷贝；`finally` 中 `unmap` 与 `destroy`。

## 后果

- 截图回归、底边主题色采样、缩略图导出不再需要按 WebGL2 / WebGPU 写后端分支。
- 离屏目标与主表面返回一致的左上角原点 RGBA8 布局。
- 若浏览器/驱动不支持 `copyTextureToBuffer` 或 `mapAsync`，返回 `null` 而非抛错。
