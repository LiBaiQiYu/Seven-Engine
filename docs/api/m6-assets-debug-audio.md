# M6 API 参考 — 资产管线 (`@ure/assets`)、调试与剖析 (`@ure/debug`) 及空间音频 (`@ure/audio`)

对应架构决策：[ADR-0010](../adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)

---

## 1. `@ure/assets` — KTX2 容器解析、glTF 优化与依赖级联管理

### 1.1 KTX 2.0 解析与可插拔转码器

```ts
import {
  VK_FORMAT_R8G8B8A8_SRGB,
  buildKtx2Container,
  ktx2ToTextureImageData,
  parseKtx2,
  type IKtx2Transcoder,
} from '@ure/assets';

const container = parseKtx2(arrayBuffer, 'hero-albedo.ktx2');
// RGBA8 / sRGB-RGBA8 直接零依赖解包；BC7 / ETC2 / ASTC / BasisU 通过 IKtx2Transcoder 转码
const imageData = ktx2ToTextureImageData(container, 0, optionalTranscoder);
```

- `parseKtx2(buffer, id?)`: 校验 12 字节 KTX 2.0 Magic 与 80 字节头，解析所有 Mipmap 级别切片并自动分类 `formatClass` (`rgba8 | srgb-rgba8 | basis-universal | bc7 | etc2 | astc | unknown`)。
- `buildKtx2Container(width, height, rgbaPixels, options?)`: 生成标准 KTX 2.0 二进制容器（适合单元测试与工具链）。
- `IKtx2Transcoder`: 面向未来 Basis Universal / WASM 转码器的可插拔接口。

### 1.2 glTF 审计与网格优化

```ts
import { inspectGltfAsset, optimizeMeshGeometry } from '@ure/assets';

const audit = inspectGltfAsset(gltfAsset, 48); // 检查空网格、退化三角形、超过 48 根 GPU 骨骼等
const opt = optimizeMeshGeometry(mesh, 10_000); // 量化顶点焊接去重 + 剔除零面积退化三角形
```

### 1.3 `AssetManager` 依赖跟踪与批量预加载

- `registerDependency(parentId, dependencyId)`: 声明父资产依赖子资产并自动 `retain` 子资产；`unloadUnused()` 自动执行多轮迭代级联释放。
- `preload(tasks, onProgress?)`: 并发预加载资产并回调 `(completed, total, ratio)`。
- `getStats()`: 返回 `{ cachedCount, inFlightCount, totalRefCount, estimatedBytes }`。

---

## 2. `@ure/debug` — 3D 线框收集器、性能剖析器与场景审计工具

### 2.1 `DebugDrawBuffer`（单 Draw Call 零 GC 线框）

```ts
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';

const debug = engine.resolve(DEBUG_TOKEN);
debug.draw.clear();
debug.draw.drawAxes({ x: 0, y: 0, z: 0 }, 2.0);
debug.draw.drawOrientedBox(pos, halfExtents, rot, { r: 0.2, g: 1, b: 0.5, a: 1 });
debug.draw.drawSphere(center, radius);
debug.draw.drawAABB(node.worldBounds);
debug.draw.drawRay(origin, dir, 12);
debug.draw.drawFrustum(invViewProjection);
```

传入 `ForwardRenderer.renderFrame(..., { vertices: debug.draw.getVertexSlice(), vertexCount: debug.draw.vertexCount, depthTest: true })`，由 `DebugRenderPass` 通过 WebGL2 `gl.LINES` 单次绘制。

### 2.2 `FrameProfiler`（120 帧环形缓冲剖析器）

```ts
debug.profiler.record({
  frameTimeMs,
  physicsMs,
  renderSubmitMs,
  drawCalls,
  triangles,
  geometryMemoryBytes,
  textureMemoryBytes,
});

const summary = debug.profiler.getSummary(); // fps, avgFrameMs, p95FrameMs, maxFrameMs, totalGpuMemoryBytes
const history = new Float32Array(120);
const count = debug.profiler.copyFrameTimeHistory(history); // 从旧到新，用于波形图
```

### 2.3 `auditSceneSnapshot`（无头场景验证工具）

检测重复节点 ID、`NaN/Infinity` 世界矩阵、损坏/反转世界包围盒（`AABB`），并校验移动端子预算（Draw Calls / 三角形数 / GPU 显存占用）。

---

## 3. `@ure/renderer-core` / `@ure/renderer-webgl2` M6 调试扩展

- `RenderEnvironment.debugViewMode`: `'none' | 'normals' | 'depth'`，支持实时切换 PBR 正常渲染、世界法线 RGB 视图与对数线性深度视图。
- `FrameRenderStats.geometryMemoryBytes` / `textureMemoryBytes`: 按已上传网格、纹理、阴影贴图与 HDR FBO 精确估算 GPU 显存。
- `DebugRenderPass`: 插入在 `ParticleRenderPass` 与 `PostProcessRenderPass` 之间。

---

## 4. `@ure/audio` — 平台解耦的 3D 空间音频系统

```ts
import { AUDIO_TOKEN, AudioModule, MockAudioBackend } from '@ure/audio';

const audio = engine.resolve(AUDIO_TOKEN);
audio.setListenerTransform(camPos, camForward, Vector3.UP);
const sfx = audio.createSource({
  id: 'impact',
  clipId: 'thud',
  position: { x: 2, y: 1, z: 0 },
  refDistance: 1.5,
  maxDistance: 30,
});
sfx.play();
```

- 通过 `IAudioBackend` 彻底隔离 Web Audio API 与无头测试 (`MockAudioBackend`)。
- 自动基于右手坐标系计算 3D 反平方距离衰减（Inverse-Distance Rolloff）与立体声声像（Stereo Pan `[-1, +1]`）。
