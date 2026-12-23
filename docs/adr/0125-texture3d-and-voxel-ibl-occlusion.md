# ADR-0125: Native 3D Textures & Voxelized IBL Directional Occlusion

- **Status**: Accepted
- **Date**: 2026-12-23
- **Related**: `URE-MEMO-001 §2`, `ADR-0092`, `ADR-0124`

## Context

`@ure/renderer-*` previously had no native 3D texture contract (`TEXTURE_3D` / WebGPU `dimension: '3d'`), leaving `ibl-probe`'s voxel IBL shadow capability marked as missing.

## Decision

1. **Native 3D Texture Contract (`packages/renderer-core/src/texture3d-types.ts`)**:
   - Added `Texture3DFormat` (`'r8' | 'rgba8'`), branded `Texture3DHandle`, `Texture3DDesc`, `texture3DByteLength`, and `cloneTexture3DDesc`.
   - Added optional `createTexture3D?`, `updateTexture3D?`, and `destroyTexture3D?` on `IRenderBackend`, implemented in `MockRenderBackend`, tracked with context-loss rebuild in `RendererResourceTracker`, and exposed on `ForwardRenderer`.
2. **CPU Conservative Triangle Voxelizer (`packages/renderer-core/src/voxel-ibl.ts`)**:
   - Added `IblShadowConfig` / `createDefaultIblShadowConfig` (attached as optional `env.iblShadows`).
   - Added `voxelizeMeshesToTexture3D(inputs, options)`: subdivides world-space triangles proportionally to voxel cell size so thin structures have no holes, marks occupancy in `r8`, and applies optional separable 3-tap box smoothing passes.
3. **Dual-Backend 3D Sampling & Cone Marching**:
   - **WebGL2 (`gl-texture3d.ts`, `pbr-shader.ts`, `gl-lights-ubo.ts`)**: `TEXTURE_3D` upload/update with `UNPACK_ALIGNMENT = 1` for `r8`, fallback 1×1×1 zero 3D texture, `VOXEL_IBL_CHUNK` kept separate from `LIGHTS_UBO_CHUNK` (unit `7` bound exclusively for `isPbr` so `terrain-splat-shader.ts` unit `7` `sampler2D` never collides), tracing 3 diffuse hemisphere cones + 1 specular reflection cone.
   - **WebGPU (`texture3d.ts`, `wgsl-lighting.ts`, `wgsl-pbr.ts`, `mesh-cubemap.ts`, `mesh-pass.ts`)**: native `dimension: '3d'` `r8unorm`/`rgba8unorm` texture & view, `@binding(25)` `texture_3d<f32>` + `@binding(26)` `sampler`, matching cone marching modulating `indirect` and `specular` in `shade()`.
4. **Consumer Integration (`apps/examples/ibl-probe`)**:
   - Voxelizes studio pedestal, core, and rings into a `48×32×48` `r8` 3D texture, wires `env.iblShadows`, toggles it from the `'voxel'` probe row, and updates the row status to `'native'`.

## Verification

- `packages/renderer-core/tests/voxel-ibl.contract.test.ts`
- `check:arch`, `check:graphics`, `tsc`, `eslint`, dual-backend tests, and `ibl-probe` build.
