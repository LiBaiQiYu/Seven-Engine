# ADR-0149: Optical Refraction Shader Extensions (`isRefractive`)

- **Date:** 2026-12-31
- **Status:** Accepted
- **Scope:** `@ure/renderer-core`, `@ure/renderer-webgl2`, `@ure/renderer-webgpu`

## Context

`MaterialShaderExtension` (ADR-0112, ADR-0137, ADR-0143) enables backend-agnostic custom GLSL ES 3.00 and WGSL hooks on `pbr`, `unlit`, `instanced-pbr`, `instanced-unlit`, and `shadow-depth` shaders. However, optical refractive surfaces (`transmission > 0`, `refractionStyle: 'lens' | 'water' | 'shield' | 'portal'`) run through a separate shader pipeline (`refractionProgram` on WebGL2, `fs_lens` on WebGPU) that owns `sceneColorCopy`, `sceneColorPyramid`, and `sceneDepthCopy`.

As a result, custom volumetric, fluid, crystal, plasma, or SDF raymarched materials could not combine procedural surface evaluation with hardware screen-space refraction, roughness-blurred scene mipmaps, chromatic dispersion, and linear scene-depth occlusion without modifying engine internals per effect.

## Decision

1. **Extend `MaterialShaderExtension` to refractive materials (`isRefractive`)** on both WebGL2 and WebGPU using the existing `vertexHeader`, `vertexTransform`, `fragmentHeader`, `fragmentSurface`, and fixed `8 × vec4` (`u_ext[0..7]`) uniform contract.
2. **Define canonical optical refraction fragment hook variables** in `SHADER_EXT_REFRACTION_FRAGMENT_VARS`:
   - All existing `SHADER_EXT_FRAGMENT_VARS` (`extWorldPos`, `extViewDir`, `extUv`, `extLocalY`, `extAlbedo`, `extAlpha`, `extRoughness`, `extMetallic`, `extEmissive`, `extNormal`).
   - Plus 5 optical variables (classified as fragment-only by `auditShaderExtension`):
     - `extTransmission` (mutable `float` / `f32`, clamped `[0, 1]`): spatially varying background transmission.
     - `extThickness` (mutable `float` / `f32`, clamped `[0, 4]`): optical thickness controlling refraction offset and blur proxy.
     - `extSceneDepth` (read-only `float` / `f32`): linearized background scene depth at `extScreenUv` (`100000.0` when unavailable).
     - `extFragDepth` (read-only `float` / `f32`): linearized depth of the rasterized proxy fragment.
     - `extScreenUv` (read-only `vec2` / `vec2f`): normalized screen-space UV `[0, 1]`.
3. **Mutable `extWorldPos` depth synchronization**: When a custom optical fragment shader (such as a volumetric/SDF raymarcher inside a bounding hull) updates `extWorldPos`, the refraction pass recomputes view vector `V`, hit linear depth `fragHitLinear = fragLinear * (length(hitPos - camPos) / max(length(origPos - camPos), 1e-4))`, `deltaDepth = max(bgLinear - fragHitLinear, 0.0)`, and applies the foreground depth guard in linear depth so refraction properly avoids closer opaque geometry.
4. **Alpha-aware compositing and discard**: Setting `extAlpha <= 0.001` discards the fragment cleanly. When `extAlpha < 0.999` and `sceneColorCopy` is bound, the final optical result blends smoothly over the unrefracted background sample at `extScreenUv` for anti-aliased edges and gossamer thin films. On WGSL, built-in `baseMap`/`normalMap` `textureSample` calls remain strictly before the hook to preserve uniform control flow before `discard`.
5. **Depth pre-pass parity & prewarm**: When a refractive material enables `refractionDepthPrePass` and defines a vertex hook, WebGL2 compiles/caches a matching `depth-prepass:<ext.id>` program. Both backends prewarm refractive extension pipelines cleanly so first-frame draws avoid synchronous compilation.

## Consequences

- Any cross-genre optical effect (viscous fluids, energy lenses, volumetric portals, refractive crystals, raymarched phenomena) can use `MaterialShaderExtension` with full screen-space refraction, chromatic dispersion, depth absorption, and scene-depth occlusion across both WebGL2 and WebGPU with zero hero- or app-specific types in `packages/*`.
- `GlShaderExtensionCache` separates GLSL string patching into `gl-shader-ext-patch.ts` to remain well under the 450-line file limit.
- `auditShaderExtension` enforces that the new optical hook variables cannot be referenced from vertex shaders.
