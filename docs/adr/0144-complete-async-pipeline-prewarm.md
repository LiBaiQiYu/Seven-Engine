# ADR-0144: Full-Pass Async Pipeline Prewarm Coverage (Water, Grass, Decals, GTAO, Half-Res Particles, Distortion Warp, Debug Lines)

- **Status:** Accepted
- **Date:** 2026-12-31
- **Relates to:** ADR-0110, ADR-0126, ADR-0140

## Context

Real-browser startup profiling on `apps/seven-world/` revealed multiple post-loader frame hitches (first frame, first pan over river water, first sight of plume grass, first smoke plume, first tower collapse distortion, and debug overlays) even after calling `ForwardRenderer.prewarm()`:

1. `BackendPrewarmPlan` did not carry deduplicated grass blade meshes (`grassMeshes`), billboard `halfRes` flags, or debug-line intent (`hasDebugLines`).
2. `packages/renderer-webgpu/src/pipeline-prewarm.ts` explicitly skipped `isWater` materials, ignored `plan.hasGrass`, and omitted `DecalPass`, `GtaoPass`, `PostPass` distortion resolve (`fs_warp`), `HalfResParticles`, and `DebugLines`.
3. `GtaoPass` compiled all 4 render pipelines synchronously inside its constructor on Frame 1.
4. WebGL2 `selectBuiltInProgramKeysForPlan` did not include `debugLineProgram` when requested.

## Decision

1. Extend `@ure/renderer-core` prewarm descriptors backward-compatibly:
   - `BackendPrewarmBillboardEntry.halfRes?: boolean`
   - `BackendPrewarmPlan.grassMeshes?: readonly MeshHandle[]`
   - `BackendPrewarmPlan.hasDebugLines?: boolean`
   - `PrewarmSceneInput.includeDebugLines?: boolean`
2. Complete WebGPU async pipeline prewarming via `compilePipelineAsync` (with in-flight deduplication and cancellation safety):
   - `WaterPass.prewarm()` invoked by `pipeline-prewarm.ts` instead of skipping `isWater` materials.
   - `GrassPass.prewarm()` for each deduplicated mesh in `plan.grassMeshes`.
   - `DecalPass.prewarm()` for MRT masks `[0, 4, 12, 15]` (or `[0]` without MRT).
   - `GtaoPass` refactored to lazy stage resolution + `prewarm()` compiling all 4 stages asynchronously (zero constructor sync compiles).
   - `PostPass.prewarm()` extended to prewarm `fs_warp` when distortion meshes are present and `GtaoPass` when `gtao.enabled && useSurfaceMrt`.
   - `HalfResParticles.prewarm()` + offscreen half-res billboard variant inside `BillboardPass.prewarmEntryDetailed()`.
   - `DebugLines.prewarm()` wired from `WebGPUBackend.prewarmPipelines()`.
3. Include `debugLineProgram` in WebGL2 `selectBuiltInProgramKeysForPlan` when `plan.hasDebugLines` is true.

## Consequences

- **Positive:** Eliminates synchronous mid-session `createRenderPipeline` stalls across all major render passes while staying fully opt-in and backward-compatible with existing `PrewarmSceneInput` callers.
- **Neutral:** Prewarm now compiles slightly more pipelines up front while the loading screen is active (concurrently via `createRenderPipelineAsync`).
- **Verification:** Covered by expanded contract tests in `packages/renderer-core/tests/prewarm.contract.test.ts` and `packages/renderer-webgpu/tests/pipeline-prewarm.contract.test.ts` asserting `syncCalls === 0` on the subsequent `renderFrame()`.
