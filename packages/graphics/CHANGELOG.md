# Changelog — `@seven-engine/graphics`

> **Alpha Pre-release Notice**: `0.1.0-alpha.1` is an early alpha pre-release. Public APIs may change before `0.2.0` / `1.0.0`.
> Do not assume unverified hardware support — check the repository's [Device Coverage Matrix](https://github.com/LiBaiQiYu/Seven-Engine/blob/main/docs/development/device-coverage-matrix.md).

## [0.1.0-alpha.1] - 2026-12-28

### Added

- First self-contained single-package distribution of `@seven-engine/graphics` with **zero runtime dependencies** and **zero `workspace:*` entries**.
- 6 tree-shakeable ESM subpath exports:
  - `@seven-engine/graphics` — dual-backend (`webgpu` → `webgl2` auto fallback), PBR, geometry, camera, `MeshObject`, `OrbitController`, glTF helpers.
  - `@seven-engine/graphics/webgl2` — WebGL2-only entry (zero WebGPU code).
  - `@seven-engine/graphics/webgpu` — WebGPU-only entry (zero WebGL2 code).
  - `@seven-engine/graphics/ibl` — `.hdr` parser, CPU + WebGPU Compute IBL baker, studio/coastal/furnace presets.
  - `@seven-engine/graphics/textures` — KTX2 container, BC7/ASTC/ETC2 format selection, procedural PBR/terrain textures.
  - `@seven-engine/graphics/advanced` — full `ForwardRenderer` / `GraphicsSession` pipeline, custom `RenderPass`, shader extensions, `prewarm()`, `captureFrame()`, world HUD, minimap, surface fuzz, and async asset builder.
- Zero-build single-file browser/CDN bundles exported via `@seven-engine/graphics/cdn/*`.
- Rewritten standalone TypeScript declarations passing `strict: true` and `skipLibCheck: false` under both `NodeNext` and `Bundler`.

### Hardware Coverage Status

- **Verified**: Windows / NVIDIA (`RTX 4080`, `RTX 5060`) WebGL2 & WebGPU; partial Windows / Intel iGPU.
- **Unverified**: AMD GPU (browser-selected), macOS / Apple Silicon (Metal), Android (mid/high-tier), iOS Safari.
