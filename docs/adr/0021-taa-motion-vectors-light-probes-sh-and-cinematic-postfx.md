# ADR-0021: Temporal Anti-Aliasing (TAA), L2 Spherical Harmonics Light Probe GI & Cinematic HDR Post-Processing (Phase 3)

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** URE Architecture Team
- **Related:** [URE-TD-001](../architecture/URE-TD-001.md), [ADR-0006](./0006-m2-pbr-shadows-and-postprocess-architecture.md), [ADR-0018](./0018-hiz-temporal-screen-space-reflections.md), [ADR-0019](./0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md), [ADR-0020](./0020-csm-contact-shadows-volumetric-fog-and-decals.md)

---

## 1. Context

With Phase 1 (`ScreenSpaceDataPipeline`, `RenderGraph`, GPU Pass Profiling) and Phase 2 (2×2 CSM, Contact Shadows, Shadow-Coupled Volumetric God Rays, Depth-Projected Box Decals) complete, two foundational capabilities still bound real-time visual quality on WebGL2 / Mobile-First targets:

1. **Temporal Stability & Sub-Pixel Anti-Aliasing**: Thin geometry edges, specular micro-highlights, half-res volumetric shafts, and screen-space reflections shimmer under camera motion without sub-pixel jitter accumulation and history variance clipping.
2. **Spatially Varying Global Illumination (GI)**: A single global hemisphere ambient term cannot express bounce color bleeding (e.g., sunlight bouncing off red or emerald walls onto neutral marble) or darken indoor sky IBL reflections beneath roofs.
3. **Unified Cinematic Linear HDR Post-Processing**: Depth of Field (Bokeh DOF), Chromatic Aberration, Film Grain, and Color Grading (saturation, contrast, temperature, tint) should compose cleanly within the single HDR post-process chain without per-effect ad-hoc passes.

---

## 2. Decision

### 2.1 Temporal Anti-Aliasing (TAA) & Camera Motion Vectors (`@ure/renderer-core` + `@ure/renderer-webgl2`)

- Introduce `TaaConfig` on `RenderEnvironment.taa` (`enabled`, `jitterScale`, `historyWeight`, `varianceGamma`, `sharpenStrength`, `debugView: 'final' | 'motion-vectors'`).
- Provide deterministic **Halton (2, 3)** 16-sample sub-pixel jitter utilities (`getHaltonJitter`, `applyProjectionJitter`). `ForwardRenderer` applies sub-pixel projection jitter only during main scene rendering while preserving exact **unjittered** `viewProjectionMatrix` and previous-frame `prevUnjitteredViewProjection` for reprojection.
- WebGL2 `GlTaaPipeline` runs in linear HDR space right after Volumetric/SSR/Distortion and before Bloom/ACES:
  1. Reconstructs world position from full-res `sceneDepth` + `invUnjitteredViewProjection`, reprojects through `prevUnjitteredViewProjection` to obtain exact per-pixel camera velocity (`motion-vectors` debug view supported).
  2. Samples history via **5-tap Catmull-Rom bicubic** filter to prevent bilinear blur.
  3. Rejects disocclusions & ghosting via **3×3 YCoCg Mean/StdDev Variance Clipping** (`varianceGamma`) with Karis-weighted luminance stability.
  4. Applies **Contrast-Adaptive Sharpening (CAS)** (`sharpenStrength`) directly in the resolve pass with zero extra render targets.

### 2.2 3D Light Probe Volumes & Spherical Harmonics GI (`@ure/renderer-core` + `@ure/renderer-webgl2`)

- Introduce `IrradianceVolume` (`boundsMin`, `boundsMax`, `gridX/Y/Z`, flat `Float32Array` of 9-band L2 SH + sky visibility per probe) and `LightProbeGiConfig` on `RenderEnvironment.gi`.
- Provide zero-allocation L2 SH math (`shClear`, `shAddHemisphere`, `shAddDirectionalLight`, `shAddPointLight`, `shEvaluateIrradiance`) and a deterministic CPU multi-bounce analytical baker (`bakeIrradianceVolume`) supporting **bounce emitter surfaces** (colored wall/floor bounce patches) and **occlusion boxes** (darkening indoor sky visibility so roofs block outdoor sky IBL).
- Pack each 3D probe into a 4-texel RGBA8 perceptually encoded 2D atlas (`width = gridX * 4`, `height = gridY * gridZ`, `L0` sqrt-encoded up to `6.0` HDR + signed `L1x/y/z` + `L2_0` zonal harmonic + `skyVisibility`) uploaded incrementally only when `volume.version` increments.
- `PBR_FRAGMENT_SHADER` samples 8 corner probes via `texelFetch`, trilinearly interpolates directional SH irradiance + `skyVisibility`, replacing flat diffuse ambient with spatially varying colored indirect bounce while attenuating outdoor specular IBL indoors.

### 2.3 Linear HDR Bokeh DOF & Cinematic Grading (`PostProcessConfig`)

- Extend `PostProcessConfig` (all opt-in with zero-cost defaults) with:
  - Optical Depth of Field (`dofEnabled`, `dofFocusDistance`, `dofFocusRange`, `dofMaxBlur`) executed via a 12-tap Vogel-disk depth-aware Bokeh pass in linear HDR space prior to Bloom.
  - Lens & Color Grading (`chromaticAberration`, `filmGrain`, `saturation`, `contrast`, `temperature`, `tint`, `grainTime`) folded into the existing final HDR composite pass (zero extra FBO switches).

### 2.4 Quality Profile Scaling

- Extend `QualityProfile` with `taaEnabled` (`false` on `performance`; `true` on `balanced` / `quality` / `ultra`) and `giEnabled` (`true` across all tiers because 2D probe atlas lookup is <0.15 ms GPU on mobile).

---

## 3. Consequences

- **Positive:** Dramatic leap in temporal edge stability, real colored indirect GI bounce & indoor specular grounding, and cinema-grade lens/grading controls — all strictly backend-agnostic and 100% deterministic in headless tests.
- **Trade-offs:** Camera-only depth reprojection handles static geometry & camera movement accurately; dynamic skinned/moving meshes rely on tight 3×3 YCoCg variance clipping to prevent ghosting until per-object velocity buffers are added if needed later.
- **Zero-Cost Opt-In:** `taa.enabled = false`, `gi.enabled = false`, `dofEnabled = false`, and neutral grading defaults guarantee zero visual change and zero GPU overhead for existing scenes.
