# P11 · 独立轻量图形库 `@ure/graphics`（纯 JS / TS 双兼容）（URE-0038 / ADR-0096）

### URE-0038 · `@ure/graphics` 独立轻量库、浏览器单文件产物与纯 JS RTX 4080 双端验收

- **日期 / 任务**：2026-12-17 · `URE-0038` · 基线 `d7e1077`（P0–P10 全阶段闭环）
- **关联决策**：[ADR-0096](../adr/0096-standalone-graphics-library-package.md) · [ADR-0091](../adr/0091-lightweight-core-graphics-path.md) · [ADR-0090](../adr/0090-standalone-graphics-entry.md)
- **硬件与环境**：NVIDIA GeForce RTX 4080（WebGL2 `ANGLE D3D11` / WebGPU `nvidia`），Vite 6.4.6 / ES2022 / esbuild / gzip-9
- **归档证据**：[P11-graphics-sdk-nvidia.json](./evidence/P11-graphics-sdk-nvidia.json) · [单文件构建脚本](../../tools/build-graphics-bundle.mjs) · [纯 JS 零构建验证页](../../apps/examples/studio-compare/tests/p11-graphics-js.html) · [测试脚本](../../tools/graphics/test-p11-graphics-sdk.mjs) · [离线门禁](../../tools/graphics/p11-graphics-sdk.test.mjs)

## 1. 交付范围

1. **独立包 `packages/graphics`（`@ure/graphics`，零三方运行时依赖、`"sideEffects": false`）**：
   - [helpers.ts](../../packages/graphics/src/helpers.ts)：`parseColor`（支持 `#rgb`/`#rrggbb`/`0xrrggbb` 自动 sRGB→Linear 解码与线性数组/对象）、`createMaterial`、`createCamera`（角度 FOV + `[x,y,z]` 元组）、`MeshObject`（零分配 `worldMatrix` 自动合成）。
   - [orbit.ts](../../packages/graphics/src/orbit.ts)：~1 KB 轻量 `OrbitController`（鼠标拖拽旋转 + 滚轮缩放 + 完整释放）。
   - [session.ts](../../packages/graphics/src/session.ts)：`SevenGraphics` 门面（自动 `ResizeObserver` + DPR 钳制、`startLoop`/`stopLoop`、`setBackground`/`setLight`、`render(camera, meshObjects)`、`attachOrbit`、`dispose` 及纯 JS 友好运行时校验）。
   - 5 个子路径入口：[index.ts](../../packages/graphics/src/index.ts)、[webgl2.ts](../../packages/graphics/src/webgl2.ts)、[webgpu.ts](../../packages/graphics/src/webgpu.ts)、[ibl.ts](../../packages/graphics/src/ibl.ts)、[textures.ts](../../packages/graphics/src/textures.ts)。
   - 无头契约测试：[graphics.contract.test.ts](../../packages/graphics/tests/graphics.contract.test.ts)（4/4 通过）。

## 2. 浏览器单文件体积与 RTX 4080 纯 JS 真机实测

### 2.1 全量浏览器单文件产物（零构建 `<script type="module">` 直接引入）

| 产物（包含全部导出，未做按需裁剪）                  | 原始体积（Raw） |    Gzip-9 体积 | 对比 Three.js r180 最小立方体（`117,674 B`） |
| --------------------------------------------------- | --------------: | -------------: | -------------------------------------------: |
| `seven-graphics-webgl2.min.js`（WebGL2 单端全库）   |     `140,535 B` | **`35,343 B`** |                               **小 `3.33×`** |
| `seven-graphics-webgpu.min.js`（WebGPU 单端全库）   |     `150,760 B` | **`38,749 B`** |                               **小 `3.04×`** |
| `seven-graphics.min.js`（WebGPU + WebGL2 双端全库） |     `197,062 B` | **`50,199 B`** |                               **小 `2.34×`** |

### 2.2 纯 JavaScript 零构建页面 RTX 4080 实测（`p11-graphics-js.html`）

- 页面直接通过 `<script type="module">` 导入 `seven-graphics.min.js`（零 TypeScript、零打包步骤），渲染金属球 + 旋转立方体双物体场景：
  - `backend: 'auto'`：自动选用 `webgpu`（`fallbackUsed = false`），与显式 `backend: 'webgpu'` 逐像素一致 **`0/255`**。
  - `webgpu vs webgl2`：65,536 像素 **`MAE = 0.00038`**、**`0.000% >10`**（`maxDiff = 7/255`），`drawCalls = 2`，零 WebGPU 校验错误。

## 3. 复验与回退

```sh
pnpm build:graphics-sdk
pnpm test:p11-graphics-sdk --replay docs/graphics/evidence/P11-graphics-sdk-nvidia.json
pnpm check:graphics
# 真实硬件重采：
pnpm test:p11-graphics-sdk
```

- **回退**：移除 `packages/graphics`、`tools/build-graphics-bundle.mjs` 与 P11 测试脚本并恢复 DAG 白名单即可无损回退。
