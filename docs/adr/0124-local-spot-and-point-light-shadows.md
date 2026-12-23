# ADR-0124: Dynamic Spot & Point Light Shadows (4×4 Square Atlas)

- **Status**: Accepted
- **Date**: 2026-12-23
- **Related**: `URE-MEMO-001 §3.1`, `ADR-0020`, `ADR-0026`, `ADR-0123`

## Context

Directional lights already support single-map and 2×2 CSM atlas shadows, whereas `SpotLightData` and `PointLightData` cast no shadows. Adding dynamic local shadows without inflating shadow vertex shaders or introducing aspect distortion requires a compact square atlas design.

## Decision

1. **4×4 square grid atlas (`packages/renderer-core/src/local-shadows.ts`)**:
   - `MAX_LOCAL_SHADOW_TILES = 8` packed into rows `0..1` of a **4×4 square grid** (`tileSize = Math.floor(resolution / 4)`), keeping every tile strictly **1:1 square** (no distortion for 90° point-light cube faces or circular spot cones).
   - Spot lights consume **1 tile**; point lights consume **6 contiguous cube-face tiles** (`+X, -X, +Y, -Y, +Z, -Z`).
   - Uses `'minus-one-to-one'` clip depth in `LocalShadowAtlasPrep`, matching `computeDirectionalShadowMatrix` and `computeCascadeShadowMatrices` across both WebGL2 and WebGPU.
2. **Contract additions**:
   - Added `castShadow?: boolean` and `shadowBias?: number` to `PointLightData` and `SpotLightData`.
   - Added `localShadowResolution?: number` (default `1024`) to `ShadowConfig`.
   - Extracted `PassProfileEntry` / `FrameRenderStats` to `packages/renderer-core/src/frame-stats.ts` so `render-backend.ts` remains well below the 450-line architecture cap.
   - Added lazy `__ure_local_shadow_atlas__` management in `ManagedRenderTargets` / `RendererResourceTracker` and tile loop execution in `ShadowRenderPass` (runs even when `env.sun.castShadow` is `false`).
3. **Dual-backend parity**:
   - **WebGL2**: extended `LightsBlock` with `u_localShadowMeta` + `u_localShadowVP[8]`, stored `slot/bias/isPoint` in `u_lightSpotInner[i].yzw`, bound `u_localShadowMap` on texture unit `15` (unbound on shadow pass start), and sampled 3×3 PCF with cube-face selection.
   - **WebGPU**: extended `ForwardLights` / `WGSL_LIGHTING` identically, bound `localShadowAtlas` at `@binding(24)` (fallback `dummyView`), and flipped local tile Y inside `sampleLocalShadowTile`.

## Verification

- `packages/renderer-core/tests/local-shadows.contract.test.ts`
- `check:arch`, `tsc`, `eslint`, and dual-backend contract tests.
