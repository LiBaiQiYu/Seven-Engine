# ADR-0024: Next-Gen Stylized Particle Pipeline, Camera-Facing HDR Ribbons, and Elemental VFX (Ice / Fire / Lightning)

- **Status**: Accepted
- **Date**: 2026-12-11
- **Context**: `URE-TD-001 §14`, `ADR-0009`, `ADR-0016`, `ADR-0022`

---

## 1. Context & Problem

While URE already supports GPU-instanced billboards (`@ure/particles` + `GlBillboardInstancedRenderer`) and composable timelines (`@ure/vfx`), real gameplay inspection revealed five visual limitations:

1. **Flat circular glow particles**: Linear alpha fade without procedural noise erosion makes fire, smoke, and frost read like flat translucent circles rather than sharp flames or crisp crystalline mists.
2. **No 3D velocity-aligned stretching**: Sparks, embers, rain streaks, and lightning debris cannot elongate along their screen-projected 3D motion vector.
3. **Separate additive/alpha draw calls**: Fire cores and dark trailing smoke require disjoint passes instead of seamless Premultiplied Dual-Blend transitions (`gl.ONE, gl.ONE_MINUS_SRC_ALPHA`).
4. **1px debug lines for energy beams**: Lightning and arcane trails need thick camera-facing continuous ribbon strips with HDR white-hot cores, fractal midpoint displacement, and stepped-seed crackling flicker.
5. **Rigid ballistic trajectories & unlit smoke**: Particles lack organic Curl Noise turbulence and directional sunlight shading for volumetric smoke/frost clouds.

---

## 2. Architectural Decisions

1. **Backwards-Compatible Particle Extensions (`@ure/particles` & `@ure/renderer-core`)**:
   - Keep `PARTICLE_INSTANCE_FLOATS = 12` (`BILLBOARD_INSTANCE_FLOATS = 12`) unchanged so existing tests and callers remain 100% compatible.
   - Add optional `velocityData?: Float32Array` (`3 floats / particle`) on `InstancedBillboardBatch`, bound to `layout(location = 4) in vec3 a_instVel` when provided, enabling true 3D screen-projected velocity-stretched billboards in the vertex shader.
   - Extend `blendMode` with `'premultiplied'` (Dual-Blend `gl.ONE, gl.ONE_MINUS_SRC_ALPHA`) and add procedural `shadingMode: 'standard' | 'fire' | 'smoke' | 'spark' | 'frost' | 'electric'` supporting UV-scrolled FBM alpha erosion, blackbody HDR ramps, hexagonal frost symmetry, and directional sun hemisphere lighting on smoke/mist.
   - Add zero-GC analytic 3D Curl Noise turbulence (`curlNoiseStrength`, `curlNoiseFrequency`, `curlNoiseSpeed`) inside `@ure/particles`.
2. **Backend-Agnostic Camera-Facing Ribbon Pipeline (`RibbonBatch` / `GlRibbonRenderer`)**:
   - Introduce `RibbonBatch` (`RIBBON_VERTEX_FLOATS = 12`: `[px, py, pz, tx, ty, tz, signedHalfWidth, u, r, g, b, a]`) submitted through `ForwardRenderer` and drawn by `GlRibbonRenderer` in WebGL2 (`gl.TRIANGLES`, depth-softened against `sceneDepthCopy`, premultiplied/additive HDR core with hot inner filament feeding Bloom).
3. **Frost Ground Decal (`DecalPattern = 'frost'`)**:
   - Extend `DecalPattern` with `'frost'` (pattern `6`): 6-fold dendritic ice crystals, cracked frozen veins, and glossy low-roughness ice sheen integrated into `GlDecalRenderer`.
4. **Elemental Recipes & 3D Shard Tracks (`@ure/vfx`)**:
   - Add `VfxShardTrack` (3D faceted low-poly ice spikes / elemental crystal bursts rendered through existing PBR/refraction pipeline with zero new backend interfaces) and upgraded stepped-seed fractal ribbon `VfxEnergyBeamTrack`.
   - Ship three production, high-performance elemental recipes in `@ure/vfx`:
     - `createInfernoFireRecipe`: Dual-Blend fire→smoke flames + Curl-Noise stretched embers + heatwave distortion + scorch decal.
     - `createGlacialIceRecipe`: 3D faceted ice spikes + radial frost decal + sinking cold mist + glittering frost stardust.
     - `createTempestLightningRecipe`: Stepped-seed fractal main & forked bolt ribbons + high-speed stretched electric sparks + transient shockwave & impact crack decal.

---

## 3. Invariants & Constraints

- Zero external runtime dependencies; zero DOM/WebGL2 imports inside `@ure/particles`, `@ure/renderer-core`, or `@ure/vfx`.
- Zero per-frame heap allocations in particle integration, Curl Noise sampling, ribbon packing, and billboard submission.
- Full WebGL2 resource cleanup and `webglcontextrestored` re-initialization for `GlRibbonRenderer` and `GlGrassPass`.
