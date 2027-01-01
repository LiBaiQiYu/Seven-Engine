# ADR-0146: WebGPU Single-Encoder Frame Submission, Explicit Pipeline Layouts & Dynamic Uniform Ring

- **Status:** Accepted
- **Date:** 2026-12-31
- **Relates to:** ADR-0011, ADR-0030, ADR-0068, ADR-0140

## Context

Profiling `@ure/renderer-webgpu` revealed two high-overhead bottlenecks on every frame:

1. **Multiple `GPUCommandEncoder` & `queue.submit()` calls per frame:** Each CSM cascade in `ShadowPass`, the main pass in `MainFrame`, `PostPass`, and `PassTimer` query resolve created separate command encoders and issued separate `queue.submit()` calls (5–6 submissions per frame), incurring CPU validation/driver sync overhead and unnecessary tile flushes.
2. **Cursor-indexed BindGroups with `layout: 'auto'`:** `MeshPass` and `ShadowPass` cached BindGroups by draw index `slots[this.cursor]` and used `layout: 'auto'`. Any frustum-cull or sort-order shift invalidated BindGroups across subsequent draws, forcing redundant `createBindGroup()` calls and per-slot uniform buffers.

## Decision

1. **Single frame-scoped `FrameEncoder` (`packages/renderer-webgpu/src/frame-encoder.ts`):**
   - `ShadowPass`, `MainFrame` (including copies and MSAA depth resolves), and `PostPass` all record into one shared `GPUCommandEncoder` owned by `WebGPUBackend`.
   - `PassTimer.encodeResolve(raw)` encodes timestamp query resolves into the same encoder before the single `queue.submit()` inside `submitWebGpuFrame()`, then starts async `mapAsync` readback. Standalone calls (unit tests passing no `FrameEncoder`) retain their local-encoder fallback.
2. **Explicit `GPUPipelineLayout` & `WebGpuPipelineLayouts` (`packages/renderer-webgpu/src/mesh-layouts.ts`):**
   - Defines explicit `@group(0)` layouts (`distortion`, `lens`, `feather`, `terrain`, `pbr`, `pbr-normal`, `shadow`, `shadow-mask`) with `hasDynamicOffset: true` on per-draw uniform buffers, plus shared `@group(1)` layouts (`skin`, `vat`) reused across shadow and main passes.
   - `GrassPass` continues using `layout: 'auto'` due to its dedicated `@binding(27)`.
3. **Aligned `DynamicUniformRing` (`packages/renderer-webgpu/src/uniform-ring.ts`):**
   - Packs per-draw uniform slices at `max(256, minUniformBufferOffsetAlignment)` byte alignment inside one shared `GPUBuffer` per pass (`MeshPass`, `ShadowPass`, `ShadowPass` mask).
   - BindGroups pass `{ buffer, offset: 0, size: bindingSizeBytes }` to respect WebGPU's 64 KiB `maxUniformBufferBindingSize` limit when the ring grows.
   - `ShadowPass` never resets its ring cursor inside `begin()` when sharing a `FrameEncoder`, preventing later CSM cascades from overwriting earlier cascades' uniforms; all rings reset once inside `endFrame()`.
   - When a ring doubles capacity mid-frame, the old buffer is retired until `endFrame()` so queued commands referencing it remain valid.
4. **Content-addressed `BindGroupCache` & pipeline deduplication:**
   - Caches BindGroups by monotonic GPU resource identity keys independent of draw order (`mesh-bind.ts` / `shadow-bind.ts`).
   - Tracks `lastPipeline` per active render pass and resets it on every render-pass boundary (`begin`, `split`, `bind`, `clear`, `copy`, `drawGrass`, `drawDecals`, `WaterPass`).
   - Preserves fallback paths for minimal mocks lacking `createBindGroupLayout` / `createPipelineLayout`.

## Consequences

- **Positive:** Cuts WebGPU `queue.submit()` from 5–6 to **1 per frame**, eliminates order-dependent BindGroup churn, skips redundant `setPipeline()` calls, and keeps GPU resource reuse safe across device loss/recovery.
- **Neutral:** Uses slightly larger initial uniform ring buffers (512 aligned slots) to avoid mid-frame reallocations.
- **Verification:** Covered by `packages/renderer-webgpu/tests/single-encoder-and-dynamic-ring.contract.test.ts` and updated `webgpu-backend.contract.test.ts`.
