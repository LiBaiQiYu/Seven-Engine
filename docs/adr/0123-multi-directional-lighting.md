# ADR-0123: Multi-Directional Lighting (Key + up to 3 Extra Directional Lights)

- **Status**: Accepted
- **Date**: 2026-12-23
- **Related**: `GAP-R07`, `ADR-0026`

## Context

`RenderEnvironment` previously exposed only a single directional light (`env.sun`). Scenes needing fill or rim lights (such as `feather-bird`) had to approximate them with close-range `PointLightData`, introducing unintended distance falloff when subjects hopped or orbits shifted.

## Decision

1. **Contract in `@ure/renderer-core/src/directional-light.ts` & `lighting.ts`**:
   - Added `MAX_EXTRA_DIRECTIONAL_LIGHTS = 3` (supporting `env.sun` + up to 3 extra unshadowed directional lights = 4 directional lights total).
   - Added `createDirectionalLight(direction, color, intensity)` helper normalizing direction safely.
   - Added optional `directionalLights?: DirectionalLightData[]` on `RenderEnvironment` (default `[]` in `createDefaultEnvironment`).
2. **Dual-backend UBO layout & evaluation**:
   - **WebGL2 (`gl-lights-ubo.ts`)**: appended `u_extraDirMeta`, `u_extraDirDirs[3]`, `u_extraDirColors[3]` (+28 floats) to `LightsBlock` and evaluated them in `evaluateDynamicLights` (including subsurface bounce when enabled).
   - **WebGPU (`forward-lights.ts` & `wgsl-lighting.ts`)**: appended matching `extraDirMeta`, `extraDirDirs[3]`, `extraDirColors[3]` (+28 floats) to `Lights` and evaluated them in `dynamicLights`.
3. **Consumer upgrade**:
   - Migrated `apps/examples/feather-bird/src/scene/stage.ts` `bird.fill` and `bird.rim` from `env.pointLights` to `env.directionalLights` with irradiance-matched intensities (`0.77` and `2.2`).

## Verification

- `packages/renderer-core`, `packages/renderer-webgl2`, `packages/renderer-webgpu` typecheck, architecture checks, and lighting contract tests.
