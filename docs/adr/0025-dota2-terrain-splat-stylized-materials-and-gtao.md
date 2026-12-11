# ADR-0025: 4-Layer Height-Blended Terrain Material, Stylized PBR Material Kit & Half-Res Bilateral GTAO (Phase 7)

- **Status:** Accepted
- **Date:** 2026-12-11
- **Context:** URE-TD-001 §9.5–§9.8, §11.1, ADR-0006, ADR-0019, ADR-0020, ADR-0021

---

## 1. Context & Problem

After Phases 1–6 (CSM, Volumetric Fog, TAA, SH GI, VFX, Dynamics, Next-Gen Elemental Particles), URE had strong lighting and VFX foundations, yet scenes using simple stylized geometry still looked "untextured / demo-like" because three core visual foundations were missing:

1. **Single-Texture Terrain Splatting**: Terrain relied on one baked `baseColorTexture` and uniform global POM. Steep cliffs suffered UV stretching, grass and stone blended via soft blurry gradients instead of height-driven crack intrusion, and uniform POM warped grass surfaces alongside carved stone flagstones.
2. **No Reusable PBR Material Kit or Stylized Unit Readability**: Simple low-poly props/pillars stretched textures when non-uniformly scaled, had no built-in procedural seamless PBR material library (stone, cliff rock, moss-grass, dirt, wood, metal, bronze, marble), and units lacked Dota 2 / Valve-style vertical grounding gradients, decoupled Rim Light silhouettes, and interactive hover/selection highlight rims.
3. **Missing Screen-Space Ambient Occlusion (GTAO)**: Even with CSM + Contact Shadows + L2 SH GI, contact crevices at tree trunks, pillar bases, stairs, cliff ledges, and unit feet lacked soft local ambient darkening, causing objects to look slightly "floating."

---

## 2. Decision

### 2.1 4-Layer Height-Blended Terrain Material (`TerrainSplatParams` + `ure.terrain-splat`)

- Define `TerrainSplatParams` in `@ure/renderer-core/src/material-stylized.ts` and attach optional `terrainSplat?: TerrainSplatParams | null` to `Material`.
- Pack 4 seamless PBR material layers into two **2×2 tileable atlases** (`albedoAtlas` in sRGB RGBA8 and `normalHeightAtlas` as `RG = tangent normal XY, B = roughness, A = height`) plus one world-space RGBA `weightMap`.
- Sample each quadrant in a dedicated WebGL2 program (`ure.terrain-splat`, texture units `7`/`8`/`9`) using continuous pre-`fract` screen-space derivatives (`textureGrad`) with clamped mip footprint padding so mipmaps **never bleed across quadrant borders** and tile boundaries have **zero seams**.
- Combine weights with **Height-Based Blending** (`rawWeight + layerHeight`, sharpened by `heightBlendContrast`) so grass and dirt naturally grow inside recessed flagstone mortar crevices.
- Apply **World-Space Triplanar Projection** on steep slopes (`1 - smoothstep(endNy, startNy, geomN.y)`) using the designated cliff layer so vertical cliffs never stretch UVs.
- Apply **Biome-Masked Steep POM** weighted by `dot(rawWeights, layerPomWeights) * (1 - cliffFactor)` so carved flagstones render deep 3D relief & sun self-shadows while meadow grass remains painterly soft and GPU-cheap.
- Layer **Large-Scale Painterly Macro Variation** + optional **Macro Biome Tint** (`material.baseColorTexture` modulated by `biomeTintStrength`) on top of tileable detail to eliminate repetition and support warm/cool regional palettes (e.g. Radiant vs Dire).

### 2.2 Stylized Unit/Prop PBR Shading (`StylizedMaterialParams`) & Procedural PBR Kit

- Define `StylizedMaterialParams` in `@ure/renderer-core/src/material-stylized.ts` and attach optional `stylized?: StylizedMaterialParams | null` to `Material`:
  - **Local-Y Vertical Luminance Gradient** (`v_localY` from `SHARED_VERTEX_SHADER`, feet-dark → head/crown-bright invariant to terrain elevation).
  - **Decoupled Fresnel Rim Light** with sky-hemisphere bias for clean unit silhouettes in shadow/combat.
  - **Dynamic Hover / Selection Highlight Rim** (`highlightColor`, `highlightIntensity`) for instant MOBA target feedback.
  - **World-Space Triplanar UV Mode** (`triplanarScale > 0`) inside `PBR_FRAGMENT_SHADER` so arbitrarily scaled simple cubes/pillars/walls stay crisp with zero UV stretching.
  - **Dual-Lobe Clearcoat GGX** (`clearcoat`, `clearcoatRoughness`) for lacquered wood, wet masonry, and polished armor trim.
- Add pure-data, zero-DOM procedural generators in `@ure/renderer-core` (`procedural-materials.ts` & `procedural-terrain-atlases.ts`) producing mathematically periodic seamless PBR texture packs (`stone-flagstone`, `cliff-rock`, `moss-grass`, `packed-dirt`, `weathered-wood`, `forged-metal`, `oxidized-bronze`, `temple-marble`) and 2×2 packed terrain atlases.

### 2.3 Half-Resolution Bilateral GTAO with Jimenez Multi-Bounce (`GtaoConfig`)

- Add `GtaoConfig` (`enabled`, `radius`, `intensity`, `bias`, `steps`, `bilateralSharpness`, `multiBounce`, `debugView`) to `RenderEnvironment` (`environment.gtao`).
- Automatically enable `sceneTarget` MRT normal/roughness attachment whenever `environment.gtao.enabled` is true.
- Execute `GlGtaoPipeline` inside `GlPostProcessPipeline` **prior to SSR, Volumetric Fog, TAA, and Bloom**:
  1. `ure.gtao`: Half-resolution horizon-angle integrator (`4` slice directions × `steps` per side, rotated via 4×4 Interleaved Gradient Noise with distance falloff to eliminate foreground halos), outputting `(ao, linearDepth01)`.
  2. `ure.gtao-blur`: Separable 2-pass H+V depth-aware bilateral blur at half resolution.
  3. `ure.gtao-composite`: Full-resolution 4-tap depth-bilateral upsample with **Jimenez Multi-Bounce chromatic AO** (preserving warm stone / lush green saturation instead of muddy gray darkening) and HDR emissive protection.

---

## 3. Consequences

- **Zero Breaking Changes**: Existing materials without `terrainSplat` or `stylized` retain identical rendering and zero extra texture binds; `IRenderBackend.renderPostProcess` signature stays untouched by reading `environment.gtao` through `PostProcessVolumetricInput`.
- **Clean Architecture & Mobile Scalability**: All new CPU texture generators are 100% deterministic and headless-testable in `@ure/renderer-core`; `terrainSplatProgram` + 3 lightweight GTAO programs (`32 → 36` total WebGL2 built-in programs) clean up cleanly on `dispose()` and recover automatically on `webglcontextlost`/`webglcontextrestored`.
- **Performance Budget**: Half-res GTAO + 1-draw-call 4-layer terrain splatting keep `elevation-arena` (`4174`) well within 60+ FPS budgets on desktop and easily toggleable on mobile quality tiers.
