# ADR-0022: Composable VFX Subsystem (`@ure/vfx`), Subsurface Scattering, Surface Dissolve/Hologram, Arcane Portals & Volumetric Sky Clouds (Phase 4)

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** URE Architecture Team
- **Related:** [URE-TD-001](../architecture/URE-TD-001.md), [ADR-0014](./0014-scene-snapshot-and-optical-refraction-pipeline.md), [ADR-0016](./0016-planar-refraction-shields-heatwaves-and-soft-particles.md), [ADR-0020](./0020-csm-contact-shadows-volumetric-fog-and-decals.md), [ADR-0021](./0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)

---

## 1. Context

Across Phases 1–3, Seven-Engine established unified screen-space data pipelines, CSM/Contact Shadows, shadow-coupled Volumetric Fog, Depth-Projected Decals, Hi-Z Temporal SSR, 16× TAA, and L2 SH Light Probe GI. However:

1. **Composable VFX Layer Missing**: Complex real-time abilities and scene effects (portals, energy shockwaves, crackling lightning beams, dissolve bursts, hologram projectors) require synchronizing multiple engine primitives simultaneously — decals, distortion proxies, soft particles, local fog volumes, and animated surface shaders. Keeping these assembled ad-hoc inside individual apps duplicates orchestration logic and prevents reusable data-driven VFX authoring.
2. **Next-Gen Surface & Sky Expressiveness**: Organic translucent materials (jade, amber, wax, foliage) need **Subsurface Scattering (SSS)**; sci-fi/fantasy workflows need native **Dissolve**, **Hologram**, and **Dimensional Portal** material effects; and outdoor environments benefit dramatically from **procedural volumetric sky clouds** with silver-lining scattering and world cloud shadows.

---

## 2. Decision

### 2.1 Independent Composable VFX Package (`@ure/vfx`)

- Create a new zero-WebGL2, zero-DOM workspace package `packages/vfx` (`@ure/vfx`) with strict unidirectional DAG dependencies `[@ure/math, @ure/core, @ure/geometry, @ure/renderer-core]`.
- Provide a unified, deterministic, headless-testable orchestration core:
  - **`VfxEffectRecipe` & Track Primitives**: Composable tracks (`decal`, `burst-particles`, `distortion-proxy`, `local-fog`, `portal-disc`, `energy-beam`, `light-pulse`) with normalized timeline curves (`startTime`, `duration`, `loop`).
  - **`VfxManager` & `VfxModule` (`VFX_TOKEN`)**: Manages spawning (`spawn(recipe, transform)`), deterministic `update(dt)`, stop/kill lifecycle, reusable particle/beam buffers, and zero-allocation `collectFrameOutputs(out)` emitting standard `DecalDesc[]`, `InstancedBillboardBatch[]`, `LocalFogVolume[]`, `VfxRenderMeshInstance[]`, and `DebugLinesBatch` / procedural energy-beam ribbons for any renderer backend.
  - **Built-in Production Recipes**: `createArcanePortalRecipe`, `createShockwaveNovaRecipe`, `createEnergyBeamRecipe`, `createDissolveBurstRecipe`, `createHologramAuraRecipe`.

### 2.2 Advanced Surface & Portal Shading (`@ure/renderer-core` + `@ure/renderer-webgl2`)

Extend `Material` (all opt-in with zero-cost defaults so existing scenes remain unchanged):

1. **Subsurface Scattering (SSS)**: `subsurfaceStrength`, `subsurfaceColor`, `subsurfacePower`, `subsurfaceDistortion` — adds wrap diffuse + view-dependent backlit transmittance from directional sun & local point lights in `PBR_FRAGMENT_SHADER`.
2. **Surface Dissolve**: `dissolveProgress` (`0..1`), `dissolveEdgeWidth`, `dissolveEdgeColor`, `dissolveNoiseScale` — 3D procedural FBM noise cutout with blazing HDR molten/arcane rim embers feeding directly into Bloom.
3. **Hologram Projection**: `hologramStrength` (`0..1`), `hologramColor`, `hologramScanlineDensity`, `hologramTime` — animated horizontal scanlines, Fresnel rim glow, subtle flicker, and additive/translucent projection styling.
4. **Dimensional Portal Vortex**: `refractionStyle: 'portal'` — swirling arcane event-horizon spiral, depth-aware frame edge blending, radial refraction distortion, and alternate-realm parallax starfield/nebula core.

### 2.3 Procedural Volumetric Sky Clouds & Cloud Shadows (`SkyConfig`)

Extend `SkyConfig` (`cloudsEnabled`, `cloudCoverage`, `cloudDensity`, `cloudSpeed`, `cloudAltitude`, `cloudTime`, `cloudShadowStrength`):

- Ray-marched multi-octave FBM volumetric cloud layer inside `SKY_FRAGMENT_SHADER` with Henyey-Greenstein solar silver-lining forward scattering, vertical sunlit-top / cool-underside self-shadowing, and smooth horizon atmospheric perspective fade.
- Optional world-space animated cloud shadow modulation on directional sun irradiance in `PBR_FRAGMENT_SHADER`.

---

## 3. Consequences

- **Positive:** Seven-Engine evolves from a collection of standalone shaders into a **composable real-time VFX & rendering platform** where complex multi-system effects are authored once as declarative recipes and run deterministically in Node tests or WebGL2/WebGPU apps.
- **Zero-Cost Opt-In:** Every new surface, portal, and sky-cloud uniform defaults to disabled (`0` / `false`), preserving 100% visual and performance parity on existing scenes.
