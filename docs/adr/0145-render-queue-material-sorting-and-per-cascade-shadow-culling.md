# ADR-0145: RenderQueue Material/Pipeline Sorting, Per-Cascade Shadow Frustum Culling & Zero-Alloc Draw Command Reuse

- **Status:** Accepted
- **Date:** 2026-12-31
- **Relates to:** ADR-0006, ADR-0020, ADR-0124, ADR-0140

## Context

Profiling `@ure/renderer-core` revealed three avoidable CPU/GPU inefficiencies in the forward rendering hot path:

1. `RenderQueue` sorted opaque items only by `renderOrder → shadingSortKey → mesh.id → distanceSq`, scattering draws that share the same pipeline state or material across unrelated meshes and increasing shader/pipeline/bind-group switches.
2. `ShadowRenderPass` submitted every opaque shadow caster and instanced batch unconditionally to every CSM cascade and every local spot/point shadow tile, even when its world-space `AABB` lay completely outside that light/cascade orthographic or perspective frustum.
3. `ShadowRenderPass`, `OpaqueRenderPass`, and `TransparentRenderPass` allocated fresh command literal objects on every draw call inside the inner loop.

## Decision

1. **Extract `ShadowRenderPass`** into `packages/renderer-core/src/shadow-pass.ts` (re-exported from `render-pass.ts`) to keep each module well below the 450-line cap.
2. **Cluster opaque submissions by pipeline & material state**:
   - Extend `QueuedRenderItem` with `pipelineSortKey` (alpha-mask, cull mode, terrain splat, normal map, skinning, shader extension, depth write, wireframe), `materialId`, a preallocated `worldBounds: AABB`, and `hasWorldBounds`.
   - Sort opaque items by `renderOrder → shadingSortKey → pipelineSortKey → materialId → mesh.id → distanceSq`.
3. **Per-cascade & per-tile shadow frustum culling**:
   - Expose parallel `SceneCuller.visibleBounds` (using a reusable `AABB` pool for unversioned instanced batches so no per-frame allocations occur).
   - Extract `Frustum` from each directional cascade matrix and each local shadow tile matrix (in `'minus-one-to-one'` depth matching `csm.ts`/`local-shadows.ts`/`lighting.ts`), skipping any mesh or instanced batch whose non-empty world bounds do not intersect that frustum. Items without bounds remain conservatively rendered.
4. **Zero-allocation scratch draw commands**:
   - Own instance-level reusable command objects on `ShadowRenderPass`, `OpaqueRenderPass`, and `TransparentRenderPass` (no global mutable state).

## Consequences

- **Positive:** Reduces pipeline/material switches, cuts shadow draw calls substantially in multi-cascade CSM and local-shadow scenes, and removes per-draw JS object allocations in the main and shadow loops.
- **Neutral:** Items without explicit or derived world bounds are conservatively submitted to all cascades.
- **Verification:** Contract test `packages/renderer-core/tests/queue-and-shadow-culling.contract.test.ts` verifies state sorting, per-cascade & local-tile culling, instanced batch culling, and conservative unbounded handling.
