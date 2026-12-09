# M7 API 参考 — WebGPU 后端原型、Worker 计算池与移动端自适应优化

对应架构决策：[ADR-0011](../adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)

---

## 1. `@ure/renderer-webgpu` — 可互换 WebGPU 图形后端原型

### 1.1 运行时能力探测与零侵入替换

```ts
import { Engine } from '@ure/core';
import { RendererModule } from '@ure/renderer-core';
import { WebGPUBackendModule, probeWebGPUSupport } from '@ure/renderer-webgpu';

const probe = await probeWebGPUSupport();
if (probe.available) {
  engine
    .registerModule(
      new WebGPUBackendModule({ device, context, presentationFormat: probe.preferredFormat }),
    )
    .registerModule(new RendererModule());
}
```

- `WebGPUBackend` 完整实现 `IRenderBackend`，通过 `RENDER_BACKEND_TOKEN` 注入 `RendererModule`，与 `WebGL2Backend` 之间零业务代码改动互换。
- 声明 `clipDepth = 'zero-to-one'`，原生对接 `PerspectiveCamera({ clipDepth: renderer.backend.clipDepth })`。
- 内置 WGSL 着色器：`WGSL_PBR_SHADER`、`WGSL_SHADOW_DEPTH_SHADER`、`WGSL_DEBUG_LINE_SHADER`。
- 支持 `device.lost` 监听、`simulateDeviceLost()` / `restoreWithDevice(nextDevice)` 恢复契约与零泄漏 `dispose()`。

---

## 2. `@ure/core` — `WorkerComputePool` 与 `@ure/terrain` 后台地形块作业

```ts
import { BrowserWorkerTransport, InlineWorkerTransport, WorkerComputePool } from '@ure/core';
import {
  STITCH_EAST,
  TERRAIN_CHUNK_JOB_TYPE,
  rehydrateTerrainChunkMesh,
  runTerrainChunkWorkerJob,
} from '@ure/terrain';

// Node/测试或无 Worker 环境自动使用 InlineWorkerTransport；浏览器中传入 new BrowserWorkerTransport(worker)
const pool = new WorkerComputePool([
  new InlineWorkerTransport().registerHandler(TERRAIN_CHUNK_JOB_TYPE, runTerrainChunkWorkerJob),
]);

const output = await pool.run({
  type: TERRAIN_CHUNK_JOB_TYPE,
  payload: { heights, widthSamples, depthSamples, worldWidth, worldDepth, chunkOptions },
});
const mesh = rehydrateTerrainChunkMesh(output); // 零拷贝还原为 @ure/geometry Mesh
```

---

## 3. 运行时动态分辨率闭环 (`@ure/core`)

```ts
engine.setDynamicResolutionEnabled(true); // 开启 EMA 平滑 + 滞回死区 + 冷却帧防抖自适应缩放
engine.setManualRenderScale(0.85); // 手动锁定内部渲染比例
engine.setManualRenderScale(null); // 恢复自动调节
```
