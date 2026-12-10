# ADR-0023: Natural World Dynamics — Global Wind Field, PBD Cloth, GPU-Instanced Interactive Grass & Hierarchical Wind Trees (Phase 5)

- **Status:** Accepted
- **Date:** 2026-12-11
- **Milestone:** Phase 5 — Natural World Dynamics & Soft-Body Simulation

---

## Context

Following Phase 1–4 (`ADR-0019`–`ADR-0022`), Seven-Engine possesses a unified modern rendering pipeline (CSM, Contact Shadows, Volumetric Fog, Box Decals, 16× Halton TAA, 3D L2 SH Light Probe GI, Surface FX SSS/Dissolve/Hologram, Volumetric Sky Clouds, and `@ure/vfx`). However, natural outdoor worlds and dynamic soft-body props still lacked dedicated simulation and GPU-instanced foliage infrastructure:

1. **Interactive Grass Fields**: Static ground textures lack parallax silhouette depth; real meadows require tens of thousands of curved, backlit 3D grass blades rendered in a single GPU instanced draw call with real-time wind waves and character trampling/parting.
2. **Real-Time Cloth Simulation**: Banners, flags, capes, awnings, and tapestries require physically grounded Verlet / Position-Based Dynamics (PBD) simulation with aerodynamic wind drag/lift, pinned attachment constraints, solid collider interaction, and zero-reallocation GPU vertex streaming.
3. **Hierarchical Dynamic Trees**: Static sphere-on-cylinder trees lack believable organic canopy motion and leave frozen ground shadows unless both the main PBR vertex shader and CSM Shadow vertex shader share identical hierarchical wind displacement.
4. **Unified Wind Field**: Grass, cloth, and trees should respond coherently to the same directional wind gusts and localized radial shockwave impulses.

---

## Decision

### 1. New Layer-4 Package: `@ure/dynamics`

Introduce a zero-DOM, zero-WebGL2, zero-external-dependency package `packages/dynamics` with strict unidirectional DAG dependencies:

```text
@ure/dynamics -> [@ure/math, @ure/core, @ure/geometry]
```

Four cohesive, deterministic, headless-testable modules:

- **`WindField`**: Directional wind + multi-frequency gust turbulence + decaying localized radial wind impulses (`addImpulse`, zero-GC `sampleWind`).
- **`ClothSimulator`**: Flat `Float32Array` SoA Verlet/PBD soft-body solver supporting structural, shear, and 2-hop bend constraints, aerodynamic triangle drag/lift coupled to `WindField`, sphere & vertical-capsule colliders, pin presets & runtime pin dragging, and real-time smooth normal recomputation straight into an interleaved `[px,py,pz, nx,ny,nz, u,v]` mesh buffer.
- **`GrassField` & `GrassTrampleTrail`**: Procedural curved 3D blade geometry (`createGrassBladeGeometry`), deterministic `SeededRandom` terrain-aware meadow scattering into an 8-float per-instance `Float32Array` (`[x, y, z, yaw, height, width, colorVar, lean]`), plus elastic spring-recovering trample wake tracking (`up to 8` live interactors).
- **`DynamicTreeBuilder`**: Procedural sculpted multi-branch trunks + multi-cluster layered foliage canopies (`oak`, `pine`, `blossom`) encoding vertex height/radial weight for 3-tier hierarchical GPU wind.

### 2. Minimal, Backend-Agnostic Renderer Extensions (`@ure/renderer-core` + `@ure/renderer-webgl2`)

- **Zero-Allocation Dynamic Vertex Upload (`updateMeshVertices`)**: Add optional `dynamic?: boolean` on `GpuPrimitiveDesc` (`gl.DYNAMIC_DRAW`) and `updateMeshVertices?(handle, primitiveIndex, vertexData)` on `IRenderBackend` / `ForwardRenderer` (WebGL2 `gl.bufferSubData`), allowing PBD cloth meshes to run through the complete PBR + CSM + GI + SSS + SSR + TAA pipeline without VAO/VBO reallocation.
- **Global `WindConfig` & Material `FoliageWindParams`**: Add `environment.wind: WindConfig` and opt-in `material.foliageWind?: FoliageWindParams`. A shared `FOLIAGE_WIND_VERTEX_CHUNK` runs in **both** `SHARED_VERTEX_SHADER` and `SHADOW_VERTEX_SHADER` so swaying tree branches cast wind-synchronized CSM shadows with zero overhead when disabled.
- **GPU-Instanced Grass Pass (`GrassBatch` + `GlGrassPass`)**: Add `GrassBatch` (`GRASS_INSTANCE_FLOATS = 8`) and optional `drawInstancedGrass?(command)` on `IRenderBackend`, executed inside `OpaqueRenderPass`. Static instance buffers upload once per `instanceVersion`, rendering 15,000–25,000 grass blades in a single `gl.drawElementsInstanced` call with full CSM shadows, world cloud shadows, L2 SH GI, backlit SSS translucency, WorldOverlay Fog-of-War, and MRT surface normals/roughness.

---

## Consequences

- **Positive**:
  - Complete separation of CPU simulation (`@ure/dynamics`) from GPU backends (`@ure/renderer-webgl2` / future WebGPU); all wind, PBD cloth, grass scattering, and tree geometry are 100% deterministically unit-testable in Node/Vitest.
  - Zero-GC hot paths across cloth solving, wind sampling, vertex streaming (`bufferSubData`), and single-call GPU instanced grass rendering.
  - Seamless visual coherence across all prior systems: cloth & grass receive CSM shadows, L2 SH GI bounce, backlit SSS, WorldOverlay fog, and TAA anti-aliasing out of the box.
- **Trade-offs**:
  - Adds 1 dedicated WebGL2 shader program (`grassProgram`, total `31` built-in programs) and 1 lazy-allocated instance VBO cache per active grass batch (cleaned up deterministically in `dispose()`).
  - Extremely large cloth grids (`> 40 × 40`) on low-end mobile devices should reduce solver iterations (`3–4`) or grid resolution via `QualityProfile`.
