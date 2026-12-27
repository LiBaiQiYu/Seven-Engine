# ADR-0136: Obstacle-Deflected River Flow Advection, Canopy Occlusion, Submerged Light Scattering & `@ure/graphics` Facade Expansion

- **Status**: Accepted
- **Date**: 2026-12-26
- **Scope**: `@ure/water`, `@ure/renderer-core`, `@ure/renderer-webgpu`, `@ure/renderer-webgl2`, `@ure/graphics`, `@seven-world/v1`

## Context

Ocean-oriented water presets and uniform-scroll normal maps produce flat, overly reflective surfaces when used in shallow forest MOBA rivers where stone staircases, pillars, and boulders deflect the current, overhanging trees shade the banks, and low-hovering glowing rune lights scatter turquoise energy into the water column. Meanwhile, `@ure/graphics/textures` and `@ure/graphics/advanced` did not yet re-export the engine's procedural PBR materials, terrain atlases, water/terrain parameter builders, dynamic lights, or instanced batch helpers.

## Decision

1. **`@ure/water` — `forestStream` Preset & `WaterFlowField`**:
   - Add `WATER_WAVE_PRESETS.forestStream` (ultra-gentle, long-wavelength river ripples).
   - Add `WaterFlowField` baking bank slowdown, tangential obstacle deflection around stairs/pillars/boulders, single-pass 3×3 streamline smoothing, and optional submerged bed relief into a zero-GC bilinearly queryable field and packed `RGBA8` flow map (`R=vx, G=vz, B=speedMask, A=bedRelief`).
   - Extend `createWaterGridMesh` with optional `regionPredicate` and `strictRegionClip` so rivers clip cleanly inside their wet basin without overhanging abyssal cliffs or bridges.

2. **`@ure/renderer-core` — Procedural Water Normal Map, Boulder-Bed Relief & `WaterMaterialParams`**:
   - Add strictly periodic `createWaterNormalMapDesc(id, { style: 'river' | 'ocean', ... })` with `colorSpace: 'linear'` and `maxAnisotropy: 8`.
   - Upgrade `riverbed-slate-shale` to organic domain-warped rounded river boulders separated by dark teal-charcoal silt hollows and mossy stone rims (`normalStrength = 3.5`).
   - Extend `WaterMaterialParams` with `flowTexture`, `flowStrength`, `flowCyclePeriod`, `canopyColor`, `canopyReflectionOcclusion`, `bedReliefDepthScale`, `specularRoughness`, `submergedLightScatter`, `sunGlitterIntensity`, and `turbidity`.

3. **Dual-Backend Water Pass Parity (`@ure/renderer-webgpu`, `@ure/renderer-webgl2`)**:
   - WebGPU expands `WaterUniforms` from `276` to `288` floats (`u.params[3].w = submergedLightScatter`, `u.riverA.w = hasFlow`, `u.riverB`, `u.canopy`, `u.riverC = (sunGlitterIntensity, turbidity, 0, 0)`) and binds `flowMap` / `flowSampler` at bindings `11` and `12`.
   - WebGL2 binds `u_flowMap` on texture unit `2` and uploads `u_flowParams`, `u_canopyColorRough`, `u_submergedLightScatter`, and `u_sunGlitterTurbidity`.
   - Both backends implement variance-preserving Vlachos dual-phase flow advection (`evaluateDualPhaseFlowNormal` + dual-phase `normalMap` sampling), flow-normal Snell refraction (`refractN` driven by `N.xz`), cool wavelet crest sheen, `sunGlitterIntensity` scaling on both GGX glitter and reflected solar halo, `turbidity` shallow-water mip softening + extinction, bank canopy reflection occlusion + Fresnel damping, `bedReliefDepthScale` optical Beer-Lambert modulation, and isotropic near-water volumetric scattering for low-hovering dynamic point lights.

4. **`@ure/graphics` Facade Expansion**:
   - Re-export all procedural material, emissive, dual-biome terrain atlas, and water normal builders from `@ure/graphics/textures`.
   - Re-export water/terrain/refraction/distortion render passes, param builders, dynamic lights, and instanced mesh/grass APIs from `@ure/graphics/advanced`.

## Consequences

- Shallow forest rivers render with obstacle-deflected current streamlines, hero-scale refracted stone beds, deep shaded bank transparency, and turquoise submerged rune scattering identically across WebGPU and WebGL2.
- All new builders and render passes are cleanly discoverable through `@ure/graphics/textures` and `@ure/graphics/advanced` without bloating the lightweight `@ure/graphics` root entry.
