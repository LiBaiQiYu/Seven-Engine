# ADR-0134 — Terrain Splat Aspect, Shoreline Wetness, Lit River Water & River Cobble Preset

- **Status:** Accepted

## Status

Accepted (2026-12-26)

## Context

When upgrading Seven World's terrain and shallow river water to match close-up hand-crafted MOBA visuals, several backend-agnostic engine gaps surfaced across `@ure/renderer-core`, `@ure/renderer-webgpu`, and `@ure/renderer-webgl2`:

1. **Non-square terrain tiling**: `TerrainSplatParams.layerTileScales` applied a scalar multiplier to `[0, 1]` UVs, stretching textures by `width / depth` (`2.77x` on a `332m x 120m` arena) and distorting POM parallax depth.
2. **Missing shoreline wetness & WebGPU wetness parity**: WebGPU `WGSL_TERRAIN` hardcoded `wet = 0.0`, skipping `material.wetness` / `wetPuddleScale`, and neither backend supported elevation-driven waterline wetness darkening and glossiness along riverbanks.
3. **Unshadowed, unlit water & ocean-biased defaults**: `WaterRenderPass` did not forward CSM or local shadows, neither WebGPU `WaterPass` nor WebGL2 `waterProgram` sampled directional shadow maps or bound the forward dynamic light UBO (`ForwardLights` / `LightsBlock`), and water lacked environment reflection tint/intensity controls, dual rotated counter-scrolling normal map blending, and calm river shoreline darkening.
4. **Procedural riverbed preset & atlas filtering**: `@ure/renderer-core` lacked a rounded mossy riverbed cobble preset and `createTerrainAtlasTextures` omitted `maxAnisotropy: 8`.

## Decision

1. **Extend `TerrainSplatParams` (backward compatible)** in `packages/renderer-core/src/material-stylized.ts`:
   - `layerTileAspect: [number, number]` (default `[1, 1]`, clamped `>= 0.05`) applied to planar layer UVs, derivatives, and isotropic POM ray-march deltas.
   - `shoreWetLevel: number` (default `0`), `shoreWetBandHeight: number` (default `0`; `<= 0` disables), and `shoreWetStrength: number` (default `0`, clamped `[0, 1]`).
   - WebGPU reuses unused `u.parallax` (`OVERLAY_FLOATS`) and `u.detail` (`OVERLAY_FLOATS + 4`) slots for terrain materials so `Uniforms` struct layout does not grow. Both WebGPU and WebGL2 combine puddle wetness and shoreline wetness (`effWet = max(puddleWet, shoreWet)`).

2. **Extend `WaterMaterialParams` & forward CSM/local shadows** in `packages/renderer-core/src/water-params.ts` and `water-pass.ts`:
   - Add `reflectionTint` (default `{1, 1, 1, 1}`), `reflectionIntensity` (default `1.0`), `shoreEdgeDarken` (default `0.0`), and `shoreDarkenWidth` (default `0.65`).
   - Forward `csm`, `localShadowMap`, and `localShadows` from `WaterRenderPass`.
   - Bind `ForwardLights` (`@binding(9)`) / `LightsBlock` UBO and directional shadow atlas (`@binding(10)` / unit `10`) on both backends so sun shadows modulate glitter, caustics, volume irradiance, and foam, and dynamic point/spot lights contribute GGX glints plus shallow underwater scatter.
   - Blend two rotated counter-scrolling normal map samples via Whiteout blending before perturbing the macro/capillary normal.
   - Expand WebGPU `WaterUniforms` buffer from `192` to `276` floats while keeping slots `0..191` unchanged.

3. **Add `'river-cobble'` preset & anisotropic filtering** in `packages/renderer-core/src/procedural-materials-arch.ts`, `procedural-materials.ts`, and `procedural-terrain-atlases.ts`:
   - Implement `sampleRiverCobble` using dual-scale periodic Voronoi stones, organic moss, and silt crevices (normal strength `3.2`).
   - Set `maxAnisotropy: 8` on generated `albedoAtlas` and `normalHeightAtlas` descriptors.

## Invariants & Verification

- Zero breaking changes for existing materials: all new defaults preserve prior rendering behavior (`layerTileAspect = [1, 1]`, `shoreWetBandHeight = 0`, `reflectionIntensity = 1`, `reflectionTint = white`, `shoreEdgeDarken = 0`).
- Zero new WebGPU/WebGL2 bind-group churn on steady-state frames and zero GPU resource leaks on disposal.
- Dual-backend contract parity verified via `@ure/renderer-core`, `@ure/renderer-webgpu`, and `@ure/renderer-webgl2` tests, plus `pnpm check:arch` (all files `<= 450` lines).
