# ADR-0095 · 硬件压缩纹理上传（BC7 / ASTC / ETC2）与能力门控选型

- **Status:** Accepted
- **Date:** 2026-12-17
- **范围** Seven Graphics P10（`URE-0037`）：`@ure/renderer-core` 压缩纹理格式契约与选型器、`@ure/renderer-webgl2` `compressedTexImage2D` 路径、`@ure/renderer-webgpu` 原生块压缩上传与特性自动申请
- **关联** [ADR-0010](0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)、[ADR-0091](0091-lightweight-core-graphics-path.md)、[ADR-0093](0093-capability-selection-and-replayable-optimization.md)、[P10 实测报告](../graphics/P10-compressed-textures.md)

## Context

`@ure/assets` 已支持 KTX 2.0 容器解析与 `VK_FORMAT_BC7_UNORM_BLOCK` / `VK_FORMAT_ASTC_4x4_UNORM_BLOCK` / `VK_FORMAT_ETC2_R8G8B8A8_UNORM_BLOCK` 识别，但渲染层 `TextureFormat` 此前仅支持未压缩 `rgba8` / `rgb8` / `rgba16f` / `depth24`，导致贴图必须先在 CPU 解码为 4 B/纹素的 RGBA8，占用 4× 显存与带宽。

## Decision

1. **扩展 `@ure/renderer-core` 压缩纹理契约与能力选型**：
   - 扩展 `TextureFormat` 支持 `'bc7' | 'astc-4x4' | 'etc2-rgba8'`（`CompressedTextureFormat`）。
   - 新增 100% Tree-Shakeable 的 [compressed-texture.ts](../../packages/renderer-core/src/compressed-texture.ts)：提供 4×4 块字节数校验（`compressedTextureByteLength`）、零外部依赖的标准块编码器（BC7 Mode 6 / ASTC 4×4 void-extent / ETC2 RGBA8 EAC，用于确定性真机回归测试），以及基于 P8 `selectBestCandidate` 的 `selectCompressedTextureFormat`（按设备能力在 `bc7` / `astc-4x4` / `etc2-rgba8` 中择优，无压缩能力时自动经 `rejected-capability` 回退至 `rgba8` LKG）。
2. **双后端原生硬件上传与零静默降级**：
   - **`@ure/renderer-webgl2`**：[gl-resources.ts](../../packages/renderer-webgl2/src/gl-resources.ts) 在 `createGlTexture` 中按格式探测 `EXT_texture_compression_bptc`（`0x8E8C`）、`WEBGL_compressed_texture_astc`（`0x93B0`）或 `WEBGL_compressed_texture_etc`（`0x9278`），严格校验块字节长度后通过 `gl.compressedTexImage2D` 上传；缺少扩展时明确抛出 `RangeError` 而非静默失败；导出 `probeWebGL2CompressedFormats(gl)` 供能力探测使用。
   - **`@ure/renderer-webgpu`**：[mesh-texture.ts](../../packages/renderer-webgpu/src/mesh-texture.ts) 映射为 `bc7-rgba-unorm` / `astc-4x4-unorm` / `etc2-rgba8unorm`，校验 4 像素对齐与块字节数后经 `writeTexture({ bytesPerRow: ceil(w/4)*16, rowsPerImage: ceil(h/4) })` 上传，禁用 `RENDER_ATTACHMENT` 与自动 Mip 生成；[browser-device.ts](../../packages/renderer-webgpu/src/browser-device.ts) 在 `openWebGpuDevice` 时按适配器能力自动申请 `texture-compression-{bc,astc,etc2}`。

## Consequences

- **收益**：KTX2 压缩贴图可直通 WebGL2/WebGPU 硬件采样（显存与带宽降低 4×），且按 P8 `SelectionLedger` 实现跨桌面/移动设备的可重放格式选择与安全回退。
- **代价**：压缩纹理要求上传尺寸与块字节数严格对齐，且单级压缩贴图不走运行时 `generateMipmap`（需由 KTX2 离线携带多级 Mip）。
- **回退**：移除 `compressed-texture.ts` 与双后端 `isCompressedTextureFormat` 分支即可无损回退至 `rgba8` 路径，既有未压缩贴图零受影响。
