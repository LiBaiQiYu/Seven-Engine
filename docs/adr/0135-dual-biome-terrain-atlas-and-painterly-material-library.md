# ADR-0135: Dual-Biome `4×2` Terrain Splat Atlas & Image-Faithful Painterly PBR Material Library

- **Status:** Accepted
- **Date**: 2026-12-26
- **Scope**: `@ure/renderer-core`, `@ure/renderer-webgpu`, `@ure/renderer-webgl2`, `@seven-world/v1`

## Context

Previously, `@ure/renderer-core` exposed 9 general-purpose procedural PBR presets packed into a single `2×2` terrain atlas (`TerrainSplatParams`). Dual-faction MOBA arenas require two visually distinct biomes (Radiant spring meadow / moss-filled ashlar limestone / carved sanctuary travertine / jade sun-crest inlays vs. Dire irregular polygonal basalt / pale chalky ashen shale / scorched rust earth / jagged molten fissures / charred deadwood / crimson thorn foliage) rendered continuously across one terrain mesh with crisp, height-blended cross-biome transitions and zero additional GPU texture bindings.

## Decision

1. **Periodic Noise Primitives (`@ure/renderer-core`)**:
   - Add `ridgedFbmPeriodic` (sharp magma cracks, shale strata, hairline stone fractures) and `voronoiCellPeriodic` (true Euclidean bisector `edge` distance for uniform-width polygonal basalt slabs) in `procedural-noise.ts`.
   - Split classic terrain samplers (`moss-grass`, `packed-dirt`, `stone-flagstone`, `cliff-rock`) verbatim into `procedural-materials-classic.ts` to keep every file well under the 350-line architecture guideline.

2. **13 New From-Scratch Procedural PBR Presets + Emissive Map Extraction (`@ure/renderer-core`)**:
   - Radiant Sanctuary (`procedural-materials-sanctuary.ts`): `spring-meadow-turf`, `moss-ashlar-paver`, `woodland-loam-path`, `carved-sanctuary-limestone`, `verdigris-sun-inlay`, `sakura-blossom-cluster`.
   - Dire Blight & Riverbed (`procedural-materials-blight.ts`): `fractured-basalt-paver`, `ashen-shale-ground`, `scorched-rust-earth`, `molten-fissure-basalt`, `charred-deadwood-bark`, `crimson-thorn-foliage`, `riverbed-slate-shale`.
   - None wrap or delegate to existing presets; each is synthesized from periodic multi-scale noise directly matching target painterly art direction.
   - Add `evaluateProceduralEmissiveSample` and `createProceduralEmissiveTexture` (`colorSpace: 'srgb'`) so emissive volcanic veins align pixel-for-pixel with `molten-fissure-basalt`.

3. **Dual-Biome `4×2` Terrain Atlas & Zero-Extra-Binding Shader Support**:
   - Add `SANCTUARY_TERRAIN_ATLAS_LAYERS`, `BLIGHT_TERRAIN_ATLAS_LAYERS`, and `createDualBiomeTerrainAtlasTextures` producing a `(4 * tileSize) × (2 * tileSize)` atlas with Biome A in columns `0..1` and Biome B in columns `2..3`, wrapping central-difference normals strictly inside each quadrant.
   - Add `TerrainSplatParams.dualBiome: boolean` (default `false`).
   - WebGPU packs `dualBiome ? 1 : 0` into the unused `u.detail.w` lane (`float[211]`) and reads the biome mix weight from `baseMap.a` (unconditionally sampled so bindings 13 & 14 remain statically bound).
   - WebGL2 mirrors the exact layout via `uniform int u_dualBiomeAtlas` and `baseTintSample.a`.
   - Pure Biome A (`<= 0.004`) and pure Biome B (`>= 0.996`) fragments take zero extra texture fetches; only the narrow transition band evaluates both biomes and blends with height contrast.

## Consequences

- Both backends gain 8-layer dual-biome height-blended terrain splatting with **zero new bind-group entries or sampler slots**.
- All 13 new materials and the `4×2` atlas builder are reusable engine resources under `@ure/renderer-core` with full headless Vitest coverage.
- Classic 4-layer presets and `2×2` atlases remain 100% backward compatible.
