# ADR-0147: WebGL2 Shared `SceneBlock` UBO, Sampler-Unit Caching & Texture State Cache

- **Status:** Accepted
- **Date:** 2026-12-31
- **Relates to:** ADR-0004, ADR-0026, ADR-0108, ADR-0140

## Context

Profiling `@ure/renderer-webgl2` showed that every `drawMeshPrimitive` / `drawInstancedMesh` call was re-uploading ~25–30 frame-invariant scalar/vector/matrix uniforms (`u_viewProjection`, `u_cameraPos`, `u_cameraFar`, sun, ambient, CSM matrices/splits/blend, tone mapping, and HDR IBL SH parameters) per shader program switch, re-issuing `gl.uniform1i` for every sampler binding on every draw, and redundantly calling `gl.activeTexture`/`gl.bindTexture` for `u_giAtlas`, `u_localShadowMap`, `u_voxelOcclusionMap`, `u_parallaxHeightMap`, and terrain splat units.

## Decision

1. **Shared `SceneBlock` `std140` UBO (`packages/renderer-webgl2/src/gl-scene-ubo.ts`, binding point `2`):**
   - Reserves binding points cleanly: `0 = LightsBlock`, `1 = SkinPalette`, `2 = SceneBlock`.
   - Packs strictly `mat4` and `vec4` fields (160 floats = 640 bytes) for unambiguous cross-driver `std140` layout.
   - Uploads once per frame via `gl.bufferSubData` (re-uploading automatically if camera reference, VP matrix entries, CSM cascade count, HDR env map presence, `applyOutputEncoding`, or `exposure` change mid-frame).
   - Shared by `SHARED_VERTEX_SHADER`, `UNLIT_FRAGMENT_SHADER`, `LIT_BASIC_FRAGMENT_SHADER`, `PBR_FRAGMENT_SHADER`, `INSTANCED_MESH_VERTEX_SHADER`, `TERRAIN_SPLAT_FRAGMENT_SHADER`, `FEATHER_VERTEX_SHADER`, `FEATHER_FRAGMENT_SHADER`, and mesh/instanced shader extension programs (`gl-shader-ext.ts`).
2. **One-time sampler-unit binding & `GlFrameStateCache` expansion (`packages/renderer-webgl2/src/gl-frame-cache.ts`):**
   - Adds `setSamplerUnit(gl, prog, name, unit)` backed by `CompiledGlProgram.samplerUnits` so sampler integers are uploaded once per program instead of per draw.
   - Extends `GlFrameStateCache` with `bindTexture3D` and wires `gl-lights-ubo.ts`, `gl-texture3d.ts`, `gl-probe-atlas.ts`, `gl-terrain-uniforms.ts`, `parallax-chunk.ts`, `gl-uniforms.ts`, and `gl-instanced-mesh.ts` through the cache.
   - Skips redundant `u_skinningEnabled` writes via `CompiledGlProgram.lastSkinEnabled`, and avoids re-calling `gl.bindBufferBase` on `SkinPalette` once bound per context.
   - Invalidates the texture cache cleanly on texture/cubemap/framebuffer mutations, raw-GL passes (`water`, `refraction`, `distortion`, `postProcess`), shadow pass boundaries, and context loss/restore.

## Consequences

- **Positive:** Eliminates ~28 redundant per-draw uniform calls on program switches, prevents `gl.activeTexture`/`gl.bindTexture`/`gl.uniform1i` thrashing across consecutive PBR draws (>65% reduction in texture/sampler API calls), and keeps all WebGL2 state strictly instance-scoped.
- **Neutral:** Uses one additional 640-byte dynamic UBO per `WebGL2Backend` instance.
- **Verification:** Covered by `packages/renderer-webgl2/tests/scene-ubo-and-state-cache.contract.test.ts` and the full WebGL2 contract suite.
