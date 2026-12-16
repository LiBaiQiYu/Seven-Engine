# @ure/water

Platform-agnostic fluid & water simulation package for Universal Realtime Engine (ADR-0017).

## Capabilities

- **4-Wave Gerstner Spectrum (`gerstner.ts`)**: Trochoidal horizontal + vertical wave displacement, analytical tangent/bitangent surface normal, Jacobian crest whitecap factor, iterative exact world-XZ height query, and GPU uniform packing matching `@ure/renderer-webgl2` bit-for-bit.
- **Interactive Shoreline & Ripple Field (`ripple-field.ts`)**: Zero-GC 2D damped wave equation with terrain shoreline boundary baking, interactive splash/wake impulse injection, and `RGBA8` interaction texture packing (`nx, nz, foam, shoreDepth`).
- **Unified Water Surface & Buoyancy (`water-surface.ts`)**: Real-time wave height queries, underwater camera submersion checks, Archimedes buoyancy + hydrodynamic drag sampling, and subdivided GPU-ready water grid mesh generation.

## Dependencies

Allowed internal dependencies: `@ure/math`, `@ure/core`, `@ure/geometry`. Zero third-party runtime dependencies; zero DOM/WebGL2 coupling.

## 纸面与水体扩展

`PigmentField(width, height)` 提供可重放的二维湿颜料场。调用 `splat(x, y, radius, vx, vy, amount)` 注入颜料与速度，按固定节拍调用 `step()`，再以 `pack()` 获取复用的 RGBA8 数据。坐标从左上开始，输出从底行开始。调用 `reset()` 清空墨迹。见 [ADR-0080](../../docs/adr/0080-paper-pigment-and-coastal-water.md)。
