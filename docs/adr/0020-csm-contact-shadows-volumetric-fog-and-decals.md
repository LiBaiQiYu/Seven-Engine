# ADR-0020: Cascaded Shadow Maps (CSM), Contact Shadows, Volumetric Fog / Sun Shafts & Depth-Projected Box Decals (Phase 2)

- **Status**: Accepted
- **Date**: 2026-12-10
- **Related**: URE-TD-001 (§9.6–§9.8, §19.1), ADR-0006, ADR-0018, ADR-0019

---

## Context

Phase 1 (ADR-0019) established a unified `ScreenSpaceDataPipeline`, `RenderGraph`, `TransientRenderTargetPool`, and hardware GPU pass profiling. To elevate Seven-Engine from single-map shadows and clear-air shading to full atmospheric real-time visuals across both open scenes and top-down MOBA arenas, Phase 2 introduces three tightly coupled rendering systems built directly on Phase 1 infrastructure:

1. **Cascaded Shadow Maps (CSM) & Contact Shadows**: Single orthographic shadow maps suffer from texel stretching across large view distances and miss sub-decimeter contact crevices under feet, rocks, and pillars.
2. **Volumetric Fog & Shadow-Coupled Sun Shafts (God Rays)**: Without physically grounded volumetric scattering, scenes lack depth layering, sunlight volume through architectural gaps/foliage, and localized atmospheric mist/smoke volumes.
3. **Depth-Projected Box Decals**: Static meshes cannot easily receive dynamic blast scorch marks, ground cracks, spell rune circles, or rain puddles across uneven terrain and stepped ramps without geometric Z-fighting or mesh duplication.

---

## Decision

### 1. Frustum-Fitted 2×2 Atlas Cascaded Shadow Maps & Screen-Space Contact Shadows

- Add `packages/renderer-core/src/csm.ts`:
  - Computes 1–4 PSSM cascades via `computeShadowCascadeSplits` (log-linear blend `cascadeLambda`).
  - Fits each cascade tightly to its world-space frustum slice bounding sphere (rotationally invariant to eliminate shadow shimmering on camera yaw/pitch) and snaps texel origins to `atlasResolution / 2`.
  - Packs all cascades into a single `2×2` quadrant `DEPTH_COMPONENT24` shadow atlas so zero additional texture units are consumed.
- Extend `IRenderBackend.beginShadowPass(shadowMap, viewportRect?)` with an optional atlas sub-viewport (`x, y, width, height, clear`) preserving 100% compatibility with single-map callers.
- Upgrade `SHADOW_SAMPLING_CHUNK` in `@ure/renderer-webgl2` to select the active cascade by linear view depth, sample the matching `2×2` atlas quadrant with edge padding, and cross-fade seamlessly across cascade boundaries (`csmBlendFraction`).
- Add optional screen-space **Contact Shadows** (8–12 short view-space depth rays along `sunDir` applied before tone mapping on sun-facing pixels) to ground fine geometric crevices.

### 2. Half-Resolution Shadow-Coupled Volumetric Fog & Sun Shafts

- Add `packages/renderer-core/src/volumetric-config.ts` defining `VolumetricFogConfig` and up to 4 `LocalFogVolume` descriptors (box/sphere AABBs for localized mist, dust shafts, or spell fog).
- Implement the 5-stage volumetric pipeline in `@ure/renderer-webgl2` (`volumetric-shaders.ts`, `gl-volumetric-pipeline.ts`):
  1. **Half-Res Point-Sampled Linear Depth** (`texelFetch` 2×2 — strictly no depth averaging).
  2. **Half-Res Single-Scattering Raymarch (`RGBA16F`: `rgb = acc`, `a = transmittance T`)**:
     - Quadratic near-dense step distribution + per-pixel fixed IGN jitter (zero temporal smear).
     - Single-tap shadow-map / CSM atlas visibility lookup per step so true 3D geometry carves volumetric shafts with parallax.
     - Clamped dual-lobe Henyey-Greenstein phase function (`g1 ≈ 0.76`, `g2 ≈ 0.24`, clamped `<= phaseClamp`) for luminous backlit dust without blinding forward blowouts.
     - Exponential height density + up to 4 local fog volumes + analytic far haze tail beyond `maxDistance` (zero hard clipping seam).
     - Energy-conserving transmittance accumulation (`acc += T * src * (1 - Ti); T *= Ti`).
  3. **2-Pass Separable Depth-Aware 7-Tap Bilateral Blur** at half resolution.
  4. **Full-Res 4-Tap Depth-Bilateral Upsample & HDR Linear Composite** (`col = col * T + acc`, strictly before HDR Bloom & ACES Tone Mapping so intense shafts interact naturally with Bloom).
- Link `volumetricSteps` to the 4-tier `QualityProfile` (`performance = 0` skip, `balanced = 16`, `quality = 24`, `ultra = 36`).

### 3. Depth-Projected Box Decal System

- Add `packages/renderer-core/src/decal.ts` (`DecalDesc`, `DecalPattern`) and `DecalRenderPass` (`decal-pass.ts`), registered in `RenderGraph` right after `OpaqueRenderPass` (before `WaterRenderPass`, `RefractionRenderPass`, and `PostProcessRenderPass`).
- `DecalRenderPass` reuses `ctx.screenSpace.acquireColorSnapshot({ needColor: false, needDepth: true })` from Phase 1, then draws front-face-culled (`cullMode: 'front'`, `depthTest: false`, `depthWrite: false`) unit-box volumes via `IRenderBackend.drawDecals(...)`.
- In `@ure/renderer-webgl2` (`decal-shader.ts`, `gl-decals.ts`), each fragment reconstructs world position from `sceneDepthCopy` + `invViewProjection`, projects into the decal's local `[-0.5, 0.5]^3` box via `invModelMatrix`, evaluates either a bound albedo texture or built-in procedural patterns (`rune-circle`, `scorch`, `crack`, `puddle`, `impact-ring`), applies smooth projection-box & lifecycle fades, and blends color/HDR emissive onto `sceneColor`.

---

## Consequences

- **Positive**:
  - Dramatic visual leap in spatial depth, large-world shadow crispness, near-field contact grounding, and dynamic surface storytelling with zero geometric modification.
  - All three systems share Phase 1's `ScreenSpaceDataPipeline`, `RenderGraph` pass profiling, and `QualityProfile` budgets with clean degradation on low-end mobile devices.
- **Trade-offs**:
  - 2×2 CSM atlas partitions the shadow texture resolution into four `(R/2) × (R/2)` tiles; `quality` (`2048px` → `1024px` per cascade) and `ultra` (`4096px` → `2048px` per cascade) keep near cascades crisp.
  - Volumetric raymarching runs at half resolution (`1/4` pixel area) with single-tap hard shadow lookups; `performance` tier disables raymarching (`steps = 0`) cleanly.
