# P7 · HDR 环境立方体与多次散射 IBL（URE-0034 / ADR-0092）

### URE-0034 · HDR 立方体环境贴图、GGX 预过滤、BRDF LUT 与多次散射 IBL

- **日期**：2026-12-17
- **基线提交与未提交依赖**：`codex/webgpu-iteration` 基线 `76b054a` + 未提交 P5（`URE-0032`）与 P6（`URE-0033`）工作区
- **关联架构决策**：[ADR-0092](../adr/0092-hdr-cubemap-ibl-and-multiscatter.md)
- **归档真机证据**：[P7-hdr-ibl-intel.json](./evidence/P7-hdr-ibl-intel.json)

## 1. 交付范围

1. **Radiance `.hdr`（RGBE）编解码（`@ure/assets`）**：
   - 新增 [hdr-parser.ts](../../packages/assets/src/hdr-parser.ts)（`HdrImageData`、`parseHdr`、`encodeHdr`），支持自适应新式 RLE 与非压缩 RGBE 扫描线及 `EXPOSURE` 头缩放，输出线性 RGBA `Float32Array`。
2. **`rgba16f` 纹理与原生 6 面 Mipmap 立方体贴图契约（`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`）**：
   - 扩展 `TextureFormat` 支持 `'rgba16f'`（IEEE-754 half `Uint16Array`），新增 `CubemapDesc` / `CubemapHandle` 与可选 `createCubemap` / `destroyCubemap`，并在 `ForwardRenderer`、`CoreRenderer`、`GraphicsSession`、`CoreGraphicsSession` 中提供上下文/设备丢失后的自动深拷贝重建。
   - 在 `AmbientLightData` 与 `CoreEnvironment['ambient']` 增加可选 IBL 字段：`envMap`、`brdfLut`、`envRotation`、`irradianceSh`、`multiScatterEnabled`；未绑定 `envMap` 时严格保持既有解析 IBL 回退路径，零破坏既有 659 步对照与 13 个应用。
3. **确定性 CPU 烘焙器（100% Tree-Shakeable）**：
   - 新增 [ibl-bake.ts](../../packages/renderer-core/src/ibl-bake.ts)（`float32ToFloat16`、`generateBrdfLut`、`bakeHdrEnvironment`、`evaluateIrradianceSh`）与 [ibl-presets.ts](../../packages/renderer-core/src/ibl-presets.ts)（`createWhiteFurnaceHdr`、`createStudioHdr`、`createCoastalHdr`），生成 6 面 `rgba16f` GGX 预过滤 mip 链、L2 球谐漫反射辐照度（27 浮点，预除 `PI`）以及与 G003/G010 一致的高度相关 Smith GGX split-sum BRDF LUT。
   - 保持 `CoreRenderer` 及双端 Core 后端零导入烘焙器，P6 最小 PBR 立方体包体不受影响。
4. **双后端 Fdez-Agüera (2019) 多次散射 IBL 能量补偿**：
   - 同步接入 `WebGL2CoreBackend`、`WebGL2Backend`（`u_envMap` 单元 13、`u_brdfLut` 单元 14，避开 `u_parallaxHeightMap` 单元 11）、`WebGPUCoreBackend` 与 `WebGPUBackend`（`ForwardLights` 追加 40 浮点 `iblParams` + `irradianceSh[9]`，绑定 19–21）。

## 2. 真机实测结果（Intel(R) Graphics `0x0000A7AA`）

- **设备**：WebGL2 = `ANGLE (Intel, Intel(R) Graphics (0x0000A7AA) Direct3D11 vs_5_0 ps_5_0, D3D11)`；WebGPU = `intel`
- **WebGPU 校验错误**：`coreWebgpu = []`，`fullWebgpu = []`（零错误）
- **`.hdr` → 烘焙管线**：`14,655 B` RLE `.hdr` → `64×6×5` `rgba16f` 预过滤立方体 + `64×64` BRDF LUT + L2 SH，三组环境总烘焙 `156.6 ms`

| 验证场景 / 指标                           | 单次散射 / 对比项                          | Core WebGL2 vs Core WebGPU       | Full WebGL2 vs Full WebGPU                      | Core GL2 vs Full GL2 |
| ----------------------------------------- | ------------------------------------------ | -------------------------------- | ----------------------------------------------- | -------------------- |
| **白炉 IBL `r=0.04`**（$m=1, F_0=1$）     | single=`255` → multi=`255`/`255`           | `maxDiff = 0/255`                | `maxDiff = 0/255`                               | `0/255`              |
| **白炉 IBL `r=0.50`**（$m=1, F_0=1$）     | single=`235` → multi=`255`/`255`           | `maxDiff = 0/255`                | `maxDiff = 0/255`                               | `0/255`              |
| **白炉 IBL `r=1.00`**（$m=1, F_0=1$）     | single=`83` (~`0.325`) → multi=`255`/`255` | `maxDiff = 0/255`                | `maxDiff = 0/255`                               | `0/255`              |
| **材质球阶梯（金属+电介质，Studio HDR）** | 旋转差 `130/255`，HDR vs 解析差 `120/255`  | `maxDiff = 0/255` (`0.000% >10`) | `maxDiff = 1/255` (`0.000% >10`)                | `0/255`              |
| **69,872 三角形调频收音机（Studio HDR）** | 金属壳体+旋钮同辐射输入                    | `maxDiff = 0/255` (`0.000% >10`) | `maxDiff = 1/255` (`0.000% >10`)                | `0/255`              |
| **海岸场景（Coastal HDR）**               | 金属灯标+码墩+海面                         | `maxDiff = 0/255` (`0.000% >10`) | `maxDiff = 57/255` (`1/76800 px = 0.0013% >10`) | `0/255`              |

- **P6 轻量化包体回归核查**（Vite 6.4.6 / ES2022 / gzip-9）：
  - Core WebGL2 Cube：`24,629 B`（-81.2% vs Full `131,181 B`，小 Three.js r180 `117,674 B` **4.8×**，18 类无关专项模块零渗漏）
  - Core WebGPU Cube：`27,865 B`（-75.0% vs Full `111,234 B`，小 Three.js **4.2×**，零渗漏）

## 3. 复验命令

```sh
pnpm test:p7-hdr-ibl --replay docs/graphics/evidence/P7-hdr-ibl-intel.json
pnpm test:p7-hdr-ibl
pnpm check:graphics
```

## 4. 局限、回退与下一步

- **局限**：当前烘焙运行在 CPU（64px×5 mip 约 50 ms/环境），大分辨率（≥256px）实时重烘适合在 P8 评估 WebGPU Compute Shader 加速；尚未在第二款桌面 GPU（如 NVIDIA）和物理移动设备上复测。
- **回退**：未绑定 `ambient.envMap` 时自动退回既有解析 IBL；如需完整撤销 P7，移除 `hdr-parser.ts`、`ibl-bake.ts`、`ibl-presets.ts`、`mesh-cubemap.ts` 与着色器 `u_hasEnvMap` / `lights.iblParams` 分支即可。
- **下一步**：进入 **P8（批量能力选择与可重放持续优化）**。

## 5. 跨厂商复采（2026-12-17 · NVIDIA RTX 4080）

- **基线提交**：`baff687` · **归档**：[P7-hdr-ibl-nvidia.json](evidence/P7-hdr-ibl-nvidia.json)
- **设备**：WebGL2 `ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)` / WebGPU `nvidia`；零 WebGPU 校验错误；CPU 烘焙 `125.2 ms`。
- **实测结果**（全项直接通过 `checkP7Report`）：
  - 白炉 IBL：`r=0.04` `255→255/255`、`r=0.5` `235→255/255`、`r=1.0` `83→255/255`，Core / Full 双端均 **`maxDiff = 0/255`**。
  - 材质球阶梯：Core GPU vs GL2 `maxDiff = 2/255`（`0.000% >10`），Full GPU vs GL2 `1/255`，旋转差 `130/255`。
  - 69,872 三角形调频收音机：Core GPU vs GL2 **`0/255`**（`0.000% >10`），Full GPU vs GL2 `1/255`。
  - 海岸场景：Core GPU vs GL2 `8/255`（`0.000% >10`），Full GPU vs GL2 `1/255`（优于 Intel Full 的 `57/255`）。
