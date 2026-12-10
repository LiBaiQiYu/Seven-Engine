# `@ure/dynamics`

Backend-agnostic, zero-DOM, zero-GC natural world dynamics and soft-body simulation subsystem for Universal Realtime Engine (ADR-0023).

## Capabilities

- **`WindField`**: Unified global directional wind + gust turbulence + decaying localized radial wind impulses driving grass, cloth, and trees coherently.
- **`ClothSimulator`**: Zero-GC Verlet / Position-Based Dynamics (PBD) cloth solver with structural, shear, and bend constraints, triangle aerodynamic wind drag & lift, sphere/capsule collider response, dynamic pin constraints, and real-time interleaved normal recomputation for `updateMeshVertices` (`gl.bufferSubData`).
- **`GrassField` & `GrassTrampleTrail`**: Tapered curved 3D blade geometry builder, deterministic `SeededRandom` terrain-aware meadow scattering (`8 floats/instance`), and elastic spring-recovering entity trample wakes.
- **`DynamicTreeBuilder`**: Procedural sculpted multi-branch trunks & tiered organic foliage canopies (`oak`, `pine`, `blossom`) ready for 3-tier hierarchical GPU wind and wind-synchronized CSM shadows.

## Dependency Rules

- Allowed internal deps: `[@ure/math, @ure/core, @ure/geometry]`
- Zero WebGL2, WebGPU, DOM, Scene, or Renderer concrete dependencies.
