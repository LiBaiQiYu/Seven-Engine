# P10 · 硬件压缩纹理管线（BC7 / ASTC / ETC2）与能力门控选型（URE-0037 / ADR-0095）

### URE-0037 · 硬件压缩纹理上传、KTX2 闭环与双后端 `0/255` 验收

- **日期 / 任务**：2026-12-17 · `URE-0037` · 基线 `9c13edd`（P0–P9 全阶段闭环）
- **关联决策**：[ADR-0095](../adr/0095-compressed-textures-and-capability-selection.md) · [ADR-0093](../adr/0093-capability-selection-and-replayable-optimization.md) · [ADR-0010](../adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)
- **硬件与环境**：NVIDIA GeForce RTX 4080（WebGL2 `ANGLE D3D11` + `EXT_texture_compression_bptc` / WebGPU `nvidia lovelace` + `texture-compression-bc`）
- **归档证据**：[P10-compressed-textures-nvidia.json](./evidence/P10-compressed-textures-nvidia.json) · [探针源码](../../apps/examples/studio-compare/src/p10-probe.ts) · [测试脚本](../../tools/graphics/test-p10-compressed-textures.mjs) · [离线门禁](../../tools/graphics/p10-compressed-textures.test.mjs)

## 1. 交付范围

1. **压缩纹理格式契约与 P8 选型器（`@ure/renderer-core`）**：
   - 扩展 `TextureFormat` 支持 `'bc7' | 'astc-4x4' | 'etc2-rgba8'`，新增 [compressed-texture.ts](../../packages/renderer-core/src/compressed-texture.ts) 与 [compressed-texture.contract.test.ts](../../packages/renderer-core/tests/compressed-texture.contract.test.ts)（3/3 通过）。
2. **双后端硬件上传与自动特性申请**：
   - WebGL2：[gl-resources.ts](../../packages/renderer-webgl2/src/gl-resources.ts) 接入 `gl.compressedTexImage2D` 与 `probeWebGL2CompressedFormats(gl)`。
   - WebGPU：[mesh-texture.ts](../../packages/renderer-webgpu/src/mesh-texture.ts) 接入 `bc7-rgba-unorm` / `astc-4x4-unorm` / `etc2-rgba8unorm` 块上传；[browser-device.ts](../../packages/renderer-webgpu/src/browser-device.ts) 自动按适配器支持申请 `texture-compression-{bc,astc,etc2}`。

## 2. RTX 4080 真机实测结果

- **KTX2 → BC7 往返与显存压缩**：`64×64` 纹理 `RGBA8 = 16,384 B` → `BC7 = 4,096 B`（KTX2 容器 `4,200 B`），实现 **`4.0×`** 显存与带宽压缩。
- **WebGPU 校验错误**：`webgpuRgba8 = []`，`webgpuBc7 = []`（零错误）。

| 验证项                             | 预期                                | RTX 4080 实测                                      | 结论 |
| ---------------------------------- | ----------------------------------- | -------------------------------------------------- | ---- |
| **P8 能力选型（WebGPU / WebGL2）** | 均选中 `bc7`（`4×` 压缩）           | `selectedId = bc7`（离线重放一致）                 | 通过 |
| **P8 能力选型（无压缩扩展档案）**  | 拒绝 3 项压缩格式，回退 `rgba8` LKG | `selectedId = rgba8`（3 项 `rejected-capability`） | 通过 |
| **WebGL2 `bc7` vs `rgba8`**        | `maxDiff <= 1/255`                  | **`maxDiff = 0/255`**（`MAE = 0`、`0.000% >10`）   | 通过 |
| **WebGPU `bc7` vs `rgba8`**        | `maxDiff <= 1/255`                  | **`maxDiff = 0/255`**（`MAE = 0`、`0.000% >10`）   | 通过 |
| **WebGPU `bc7` vs WebGL2 `bc7`**   | `maxDiff <= 1/255`                  | **`maxDiff = 0/255`**（`MAE = 0`、`0.000% >10`）   | 通过 |

## 3. 复验与回退

```sh
pnpm test:p10-compressed --replay docs/graphics/evidence/P10-compressed-textures-nvidia.json
pnpm check:graphics
# 真实硬件重采：
pnpm test:p10-compressed
```

- **回退**：移除 `compressed-texture.ts` 与双后端 `isCompressedTextureFormat` 分支即可无损回退，既有未压缩贴图与 P6 轻量化包体零受影响。
- **限制**：本次硬件实测覆盖桌面 BC7（NVIDIA RTX 4080）；移动端 ASTC / ETC2 真机硬件采样待后续随 `URE-0009` 补齐。
