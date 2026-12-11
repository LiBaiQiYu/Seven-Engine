# ADR-0026: 32-Light UBO (Point + Spot), Dual-LUT 3D Color Grading & Day/Night Cycle, and Generic GPU Instanced Meshes (Phase 8)

- **Status:** Accepted
- **Date:** 2026-12-11
- **Context:** URE-TD-001 §9.6–§9.8, §10, ADR-0006, ADR-0019, ADR-0021, ADR-0025

---

## 1. Context & Problem

After Phase 7 (4-layer height-blended terrain, stylized unit/prop PBR, procedural PBR kit, and Half-Res Bilateral GTAO), three scalability and atmosphere gaps remained for building full-scale Dota 2 / MOBA / ARPG worlds:

1. **4-Light Hard Ceiling & Missing SpotLights**: Forward lighting supported only 4 point lights uploaded as per-draw uniform arrays, preventing scenes from lighting map torches, shrines, lanterns, observer wards, and active spells simultaneously, and offering no directional cone spotlights.
2. **No 3D LUT Color Grading or Unified Day/Night Cycle**: Post-processing had basic temperature/tint scalars, lacking cinematic split-toned 3D LUT lookup tables and smooth GPU dual-LUT crossfading needed for iconic Dota 2 Day → Dusk → Moonlight Night transitions.
3. **No Generic GPU Instanced Mesh Pipeline**: While billboards and grass blades used GPU instancing, repeated 3D props (trees, cliff rocks, lanterns, props, creeps) still required one draw call per object in both main and shadow passes.

---

## 2. Decision

### 2.1 Unified 32-Light `std140` Uniform Buffer Object (`LightsBlock`, Point + Spot)

- Raise `MAX_FORWARD_POINT_LIGHTS` / `MAX_FORWARD_LIGHTS` from `4` to `32` in `@ure/renderer-core`.
- Add `SpotLightData` (`position`, `direction`, `color`, `intensity`, `range`, `innerConeAngle`, `outerConeAngle`) and `environment.spotLights` alongside `environment.pointLights`.
- Pack up to 32 active point + spot lights into one persistent `std140` WebGL2 `UNIFORM_BUFFER` (`LightsBlock`, binding point `0`, `16 + 32 * 48 = 1552` bytes):
  - `u_lightMeta = ivec4(lightCount, 0, 0, 0)`
  - Per light: `posRange = vec4(px, py, pz, range)`, `colorIntensity = vec4(r, g, b, intensity)`, `spotDirCos = vec4(dx, dy, dz, outerCos)` (`outerCos <= -1.5` identifies an omnidirectional point light; `> -1.5` evaluates smooth cone attenuation using `innerCos` stored in `spotParams.x` or encoded cleanly — using 4 `vec4`s = 64 bytes/light -> `16 + 32 * 64 = 2064` bytes gives clean zero-packing-hack `std140` layout!).
- Upload the UBO **once per frame** prior to opaque/terrain/instanced draws and bind `LightsBlock` identically on `pbrProgram`, `instancedPbrProgram`, and `terrainSplatProgram`. Distance-prioritize closest active lights to the camera when a scene submits > 32 lights.

### 2.2 Packed 2D-Strip 3D Color Grading LUT (`256×16`) & Smooth Day/Night Atmosphere Cycle

- Represent 16³ 3D color LUTs as standard `256×16` RGBA8 `TextureDesc` strips (`wrap: 'clamp-to-edge'`, `linear`, no mipmaps) so all existing backends (`WebGL2`, `WebGPU`, `Mock`) require zero 3D-texture API bloat.
- Extend `PostProcessConfig` with `lutTextureA`, `lutTextureB`, `lutBlend`, `lutIntensity`, and `lutSize`.
- In `POSTPROCESS_FRAGMENT_SHADER`, perform hardware-bilinear slice-interpolated 3D lookup on both `u_lutA` and `u_lutB` (units `2` & `3`) in post-tonemap sRGB space and crossfade smoothly via `u_lutBlend` with **zero per-frame texture uploads**.
- Provide deterministic built-in LUT presets (`neutral`, `dota-day`, `dota-dusk`, `dota-night`, `warm-filmic`, `arcane-cool`) and `evaluateDayNightCycle(timeOfDay01)` / `applyDayNightToEnvironment(...)` in `@ure/renderer-core/src/color-grading-lut.ts`.

### 2.3 Generic GPU Instanced Mesh Batching (`InstancedMeshBatch` + CSM Instanced Shadows)

- Define `InstancedMeshBatch` (`MESH_INSTANCE_FLOATS = 20`: 16-float column-major world `mat4` + 4-float linear RGBA instance tint) with zero-GC packing helpers in `@ure/renderer-core/src/instanced-mesh.ts`.
- Add optional `drawInstancedMesh` and `drawInstancedShadowCasters` methods to `IRenderBackend`, consumed by `ShadowRenderPass` and `OpaqueRenderPass` via `ForwardRenderer.renderFrame(..., instancedMeshes)`.
- Add `ure.pbr-instanced` (`INSTANCED_MESH_VERTEX_SHADER` + shared `PBR_FRAGMENT_SHADER` with `v_instanceColor` modulation & `FOLIAGE_WIND_VERTEX_CHUNK` per-instance wind pivots) and `ure.shadow-instanced` (`INSTANCED_SHADOW_VERTEX_SHADER` + `SHADOW_DEPTH_FRAGMENT_SHADER`) using attribute locations `7..11` (`divisor = 1`), sharing 100% of PBR/Stylized/Triplanar/SSS/32-Light/CSM/GI/MRT features.

---

## 3. Consequences

- **Drastic Draw-Call & CPU Overhead Reduction**: Lighting uploads drop from O(drawCalls) uniform-array calls to 1 UBO `bufferSubData` per frame while scaling 8× in light count (4 → 32 + spotlights). Static/swaying forest groves, boulders, and lanterns render and cast 3-cascade CSM shadows in O(materials) draw calls.
- **Zero Breaking Changes**: Existing `environment.pointLights` code continues working seamlessly; `instancedMeshes` parameter on `renderFrame` defaults to `[]`; LUT grading is opt-in via `postProcess.lutTextureA`.
- **Clean Lifecycle & Memory Hygiene**: `GlLightsUbo` and `GlInstancedMeshRenderer` clean up all GPU buffers/VAOs on `dispose()` and recover automatically on `webglcontextlost`/`webglcontextrestored`.
