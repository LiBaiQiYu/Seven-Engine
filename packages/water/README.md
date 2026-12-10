# @ure/water

Platform-agnostic fluid & water simulation package for Universal Realtime Engine (ADR-0017).

## Capabilities

- **4-Wave Gerstner Spectrum (`gerstner.ts`)**: Trochoidal horizontal + vertical wave displacement, analytical tangent/bitangent surface normal, Jacobian crest whitecap factor, iterative exact world-XZ height query, and GPU uniform packing matching `@ure/renderer-webgl2` bit-for-bit.
- **Interactive Shoreline & Ripple Field (`ripple-field.ts`)**: Zero-GC 2D damped wave equation with terrain shoreline boundary baking, interactive splash/wake impulse injection, and `RGBA8` interaction texture packing (`nx, nz, foam, shoreDepth`).
- **Unified Water Surface & Buoyancy (`water-surface.ts`)**: Real-time wave height queries, underwater camera submersion checks, Archimedes buoyancy + hydrodynamic drag sampling, and subdivided GPU-ready water grid mesh generation.

## Dependencies

Allowed internal dependencies: `@ure/math`, `@ure/core`, `@ure/geometry`. Zero third-party runtime dependencies; zero DOM/WebGL2 coupling.
