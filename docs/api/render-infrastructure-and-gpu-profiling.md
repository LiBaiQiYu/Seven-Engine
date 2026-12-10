# Render Infrastructure, Screen-Space Data Pipeline & GPU Profiling API Reference (ADR-0019)

Phase 1 unifies Seven-Engine's screen-space resource contracts, render-pass dependency validation, transient framebuffer pooling, transparent/refraction sorting, 4-tier quality budgets, and non-blocking hardware GPU pass profiling across `@ure/core`, `@ure/renderer-core`, `@ure/renderer-webgl2`, `@ure/renderer-webgpu`, and `@ure/debug`.

---

## 1. Unified Screen-Space Data Pipeline (`@ure/renderer-core`)

`ScreenSpaceDataPipeline` is owned by `ForwardRenderer` and exposed to every `RenderPass` via `ctx.screenSpace`.

```ts
const snap = ctx.screenSpace.acquireColorSnapshot({
  needColor: true,
  needDepth: true,
  needColorPyramid: true, // Generates hardware SceneColorPyramid mip chain on color0
});

// Invalidate after mutating sceneColor / sceneDepth so downstream passes capture fresh data:
ctx.screenSpace.markSceneColorDirty();
ctx.screenSpace.markSceneDepthDirty();
```

- **Lazy Deduplication**: Repeated calls within the same frame reuse the cached snapshot with zero redundant `blitFramebuffer` copies until marked dirty.
- **`SceneColorPyramid`**: Activated automatically when any refractive material has `roughness > 0.12` and `environment.refraction.sceneColorPyramidEnabled !== false`. `REFRACTION_FRAGMENT_SHADER` samples `textureLod(u_sceneColorCopy, uv, sampleLod)` proportional to surface roughness and reconstructed depth thickness.

---

## 2. Lightweight Render Graph & Transient Target Pool (`@ure/renderer-core`)

### `RenderGraph`

```ts
const validation = renderer.getRenderGraphValidation();
// { valid: boolean, hazards: RenderGraphHazard[], executionOrder: string[], resources: string[] }
```

- Validates declared pass `inputs`/`outputs` DAG dependencies (detects missing producers, duplicate pass names, and cycles).
- Records zero-GC per-pass `PassProfileEntry` telemetry (`cpuTimeMs`, `gpuTimeMs`, `drawCalls`, `triangles`, `executed`) into `FrameRenderStats.passTimings`.

### `TransientRenderTargetPool`

```ts
const tempTarget = renderer.acquireTransientTarget({
  width: 640,
  height: 360,
  colorAttachments: 1,
  depthAttachment: false,
  generateColorMipmaps: false,
  label: 'custom-fx',
});
// Optional early mid-frame release so subsequent passes can alias the same GPU target:
renderer.releaseTransientTarget(tempTarget);

const poolStats = renderer.getTransientPoolStats();
// { activeTargets, pooledTargets, totalTargets, poolHits, poolMisses, evictions, estimatedMemoryBytes }
```

Unused targets are automatically evicted after `maxIdleFrames = 60` frames to prevent VRAM buildup on mobile resizes or mode switches.

---

## 3. Transparent Blending & Deterministic Optical Sorting (`@ure/renderer-core`)

- **`BlendMode`**: `'alpha' | 'premultiplied' | 'additive'` (`premultiplied` uses `gl.blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`).
- **`MaterialOptions`**:
  - `blendMode?: BlendMode` (default `'alpha'`)
  - `doubleSided?: boolean` (convenience flag setting `cullMode: 'none'`)
- **`RenderQueue` Sorting**:
  - **Opaque**: `renderOrder` → `shadingSortKey` → `mesh.id` → front-to-back `distanceSq`.
  - **Refraction**: `renderOrder` → optical layer (`water` before `lens` before `shield`) → back-to-front `distanceSq` → `mesh.id`.
  - **Transparent**: `renderOrder` → back-to-front `distanceSq` → `blendMode` (`alpha` → `premultiplied` → `additive`) → `mesh.id`.

---

## 4. Non-Blocking Hardware GPU Pass Profiling & 4-Tier Quality Matrix

### 4-Tier `QualityProfile` (`@ure/core`)

| Tier          | Shadow Map | PostProcess | Refraction | Color Pyramid |        SSR         |
| :------------ | :--------: | :---------: | :--------: | :-----------: | :----------------: |
| `performance` |   `512`    |     Off     | `fallback` |      Off      |        Off         |
| `balanced`    |   `1024`   |     On      |   `half`   |      On       | Half-Res, 32 steps |
| `quality`     |   `2048`   |     On      |   `full`   |      On       | Full-Res, 48 steps |
| `ultra`       |   `4096`   |     On      |   `full`   |      On       | Full-Res, 64 steps |

```ts
renderer.applyQualityProfile(QUALITY_PRESETS.ultra);
```

### Hardware GPU Timings & `@ure/debug` `FrameProfiler`

- `@ure/renderer-webgl2` probes `EXT_disjoint_timer_query_webgl2` (`capabilities.gpuTimerQuery`) and polls completed `TIME_ELAPSED_EXT` queries asynchronously with zero pipeline stalls.
- Feed `FrameRenderStats` straight into `FrameProfiler.record(...)`:

```ts
debug.profiler.record({
  frameTimeMs,
  renderSubmitMs: stats.renderSubmitTimeMs,
  gpuFrameTimeMs: stats.gpuFrameTimeMs,
  drawCalls: stats.drawCalls,
  triangles: stats.triangles,
  renderTargetSwitches: stats.renderTargetSwitches,
  framebufferCopies: stats.framebufferCopies,
  activeRenderTargets: stats.activeRenderTargets,
  geometryMemoryBytes: stats.geometryMemoryBytes,
  textureMemoryBytes: stats.textureMemoryBytes,
  passTimings: stats.passTimings,
});

console.log(debug.profiler.formatReport());
```
