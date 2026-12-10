# ADR-0019: Unified Screen-Space Data Pipeline, Lightweight Render Graph, Transparent Sorting & GPU Pass Profiling (Phase 1)

- **Status**: Accepted
- **Date**: 2026-12-10
- **Related**: URE-TD-001 (§9.1, §9.4, §18.3, §19.1), ADR-0006, ADR-0014, ADR-0015, ADR-0016, ADR-0017, ADR-0018

---

## Context

Following ADR-0014 through ADR-0018, Seven-Engine supports optical refraction, depth-aware shields, multi-mode distortion, Schwarzschild black-hole lensing, 4-wave Gerstner fluid water, and Hi-Z temporal SSR. However, inspecting the rendering infrastructure revealed four structural bottlenecks that would impede Phase 2–4 features (Volumetric Fog, CSM, Decals, TAA, Light Probes):

1. **Fragmented Screen-Space Data**: `WaterRenderPass`, `RefractionRenderPass`, `ParticleRenderPass`, and `DistortionRenderPass` each duplicated ad-hoc framebuffer copy logic (`sceneCopyTarget`, `sceneDepthCopyValid`) without a shared `SceneColorPyramid` mip chain for rough/frosted refraction or deep water blur.
2. **Unvalidated Pass Graph & Static Target Allocation**: `RenderPass` declared `inputs`/`outputs`, yet `ForwardRenderer` executed a hardcoded loop with no dependency/cycle validation, no per-pass profiling, and permanently allocated internal FBOs rather than pooling transient render targets with idle TTL eviction.
3. **Incomplete Transparent & Refraction Layering**: `BlendMode` lacked `'premultiplied'` (`ONE, ONE_MINUS_SRC_ALPHA`), `Material` did not expose `blendMode` / `doubleSided`, and `RenderQueue` lacked deterministic sub-layer tie-breaking across overlapping transparent and refractive meshes.
4. **Missing Hardware GPU Timing & 4-Tier Quality Budgets**: `FrameRenderStats` lacked per-pass CPU/GPU breakdown, render-target switch counts, and framebuffer copy counts; `@ure/renderer-webgl2` did not probe `EXT_disjoint_timer_query_webgl2`; and `QualityProfile` had only 3 tiers without explicit screen-space feature budgets (`ultra` + `ssrMaxSteps` + `sceneColorPyramidEnabled`).

---

## Decision

### 1. Unified Screen-Space Data Pipeline (`@ure/renderer-core/src/screen-space-data.ts`)

- Introduce `ScreenSpaceDataPipeline` owned by `ForwardRenderer` and exposed on `RenderPassContext.screenSpace`.
- Lazily acquires and deduplicates `sceneColorCopy` (color + optional depth texture + optional mip pyramid) per frame via `acquireColorSnapshot({ needDepth, needColorPyramid })`, tracking invalidation automatically whenever passes mutate `scene-color` or `scene-depth`.
- Extend `FramebufferDesc` with `generateColorMipmaps?: boolean` and `FramebufferCopyOptions` with `generateMipmaps?: boolean`. In `@ure/renderer-webgl2`, `copyGlFramebuffer` generates a hardware mipmap pyramid on `sceneColorCopy` (`LINEAR_MIPMAP_LINEAR`) when requested, enabling `REFRACTION_FRAGMENT_SHADER` to sample `textureLod(u_sceneColorCopy, uv, blurLod)` proportional to surface roughness and reconstructed optical depth thickness.

### 2. Lightweight Render Graph & Transient Render Target Pool (`render-graph.ts`, `transient-target-pool.ts`)

- Introduce `RenderGraph`:
  - Validates pass `inputs`/`outputs` declarations (`shadow-map`, `scene-color`, `scene-depth`, `scene-surface`, `scene-color-copy`, `scene-color-pyramid`, `distortion-buffer`, `backbuffer`), detecting cycles and missing producers in a structured `RenderGraphValidationResult`.
  - Maintains preallocated zero-GC `PassProfileEntry` slots per pass, capturing exact per-pass `cpuTimeMs`, `gpuTimeMs`, `drawCalls`, and `triangles` without heap allocations during `renderFrame()`.
- Introduce `TransientRenderTargetPool`:
  - Pools offscreen `FramebufferHandle`s by structural descriptor key `(width, height, colorAttachments, depthAttachment, depthTexture, generateColorMipmaps)`.
  - Evicts unused transient targets after `maxIdleFrames` (default `60`) to reclaim mobile VRAM after resizes or mode switches, and reports `poolHits`, `poolMisses`, `activeTargets`, and `estimatedMemoryBytes`.

### 3. Unified Transparency, Premultiplied Alpha & Deterministic Optical Sorting

- Extend `BlendMode = 'alpha' | 'premultiplied' | 'additive'` in `@ure/renderer-core/src/pipeline-state.ts` and implement `'premultiplied'` across WebGL2 (`gl.blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`), WebGPU, and `MockRenderBackend`.
- Add `blendMode: BlendMode` and `doubleSided?: boolean` options to `Material`.
- Upgrade `RenderQueue` with deterministic sorting:
  - Opaque: `renderOrder` → `shadingSortKey` → `mesh.id` → front-to-back `distanceSq`.
  - Refraction: `renderOrder` → optical layer (`planar` before `lens`/`shield`) → back-to-front `distanceSq` → `mesh.id`.
  - Transparent: `renderOrder` → back-to-front `distanceSq` → blend order (`alpha`/`premultiplied` before `additive`) → `mesh.id`.

### 4. Non-Blocking Hardware GPU Pass Profiling & 4-Tier Quality Matrix

- Extend `QualityTier = 'performance' | 'balanced' | 'quality' | 'ultra'` in `@ure/core/src/display.ts` with optional screen-space feature budget fields (`ssrEnabled`, `ssrHalfResolution`, `ssrMaxSteps`, `refractionQuality`, `sceneColorPyramidEnabled`, `maxRenderTargets`), preserving 100% backwards compatibility with existing `'performance' | 'balanced' | 'quality'` callers.
- Add optional non-breaking timer hooks to `IRenderBackend` (`beginPassTimer`, `endPassTimer`, `getGpuPassTimings`, `getLastGpuFrameTimeMs`, `getRenderTargetSwitchCount`).
- Implement `GlGpuTimer` in `@ure/renderer-webgl2/src/gl-gpu-timer.ts` backed by a ring buffer of `EXT_disjoint_timer_query_webgl2` `TIME_ELAPSED_EXT` queries:
  - Strictly non-blocking (polls only `QUERY_RESULT_AVAILABLE` from prior frames; discards samples when `GPU_DISJOINT_EXT` is true).
  - Cleanly degrades to `gpuTimingSupported = false` (`gpuTimeMs = null`) when unsupported.
- Upgrade `@ure/debug` `FrameProfiler` (still strictly decoupled from renderer packages) to track `gpuFrameTimeMs`, `renderTargetSwitches`, `framebufferCopies`, and rolling per-pass CPU/GPU EMA summaries + `formatReport()`.

---

## Consequences

- **Positive**:
  - Future Phase 2–4 passes (Volumetric Fog, CSM, Decals, TAA, Light Probes) plug directly into `RenderGraph`, `ScreenSpaceDataPipeline`, and `TransientRenderTargetPool` with automatic validation, VRAM reuse, and per-pass GPU/CPU profiling.
  - Frosted/rough refractive glass renders physically blurred backgrounds via `SceneColorPyramid` with zero bespoke blur passes.
  - Mobile quality tiers deterministically bound render targets, shadow sizes, pyramid mips, and SSR steps from one central `QualityProfile`.
- **Trade-offs**:
  - Enabling `SceneColorPyramid` adds ~33% VRAM to `sceneColorCopy` only when a rough refractive mesh actually requests blurred background sampling; scenes without rough refraction pay zero extra cost.
  - `EXT_disjoint_timer_query_webgl2` timings reflect GPU frames completed 1–3 frames prior (standard async GPU profiling behavior).
