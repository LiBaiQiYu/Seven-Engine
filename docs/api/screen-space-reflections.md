# Screen-Space Reflections (SSR) & Wetness API Reference (ADR-0018)

Universal Realtime Engine (URE) ships a production-grade, backend-agnostic **Hi-Z Accelerated Temporal Screen-Space Reflection (SSR)** pipeline with roughness-controlled bilateral blur, Schlick-Roughness Fresnel weighting, 4-border screen-edge fade, history-frame temporal stabilization, procedural rain-wetness puddles, and seamless `@ure/water` ocean reflection integration.

---

## 1. Quick Start

Enable SSR directly on `renderer.environment.ssr` (disabled by default so non-SSR scenes pay zero MRT/Hi-Z overhead):

```ts
const ssr = renderer.environment.ssr;
ssr.enabled = true;
ssr.hiZEnabled = true; // Conservative Hi-Z min-depth pyramid traversal
ssr.halfResolution = false; // Full-res on desktop, auto half-res on 'balanced' tier
ssr.maxSteps = 48; // Ray-marching iterations (16..96)
ssr.maxDistance = 42; // Max reflection ray travel in world meters
ssr.thickness = 0.42; // Adaptive depth intersection thickness
ssr.maxRoughness = 0.68; // Rougher surfaces skip tracing cleanly
ssr.intensity = 1.15; // Reflection strength multiplier
ssr.edgeFade = 0.15; // 4-border screen-edge fade width
ssr.blurRadius = 6.5; // Max roughness-controlled bilateral blur radius (texels)
ssr.temporalBlend = 0.84; // History-frame reprojection blend with 3x3 AABB clamp
ssr.debugView = 'final'; // 'final' | 'ssr-only' | 'hiz-depth' | 'normals-roughness'
```

---

## 2. Reflective Materials & Procedural Rain Puddles

`Material` exposes three properties controlling surface reflection & rain wetness across PBR and Water surfaces:

| Property         | Type                 | Default | Description                                                                                                                                                                                              |
| ---------------- | -------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wetness`        | `number` (`0..1`)    | `0`     | Rain wetness intensity on upward-facing surfaces (`N.y > 0.4`). Darkens porous dielectrics, flattens puddle normals toward `+Y`, and drops roughness to mirror-smooth `0.042` inside procedural puddles. |
| `wetPuddleScale` | `number` (`0.05..8`) | `0.55`  | World-space frequency of procedural multi-octave rain puddles.                                                                                                                                           |
| `ssrIntensity`   | `number` (`0..2`)    | `1.0`   | Per-material SSR reflectivity multiplier (`0` excludes a material from SSR).                                                                                                                             |

Example rain-slick cobblestone plaza:

```ts
const wetCobble = new Material({
  id: 'wet-cobble',
  shadingModel: 'pbr',
  baseColorTexture: cobbleAlbedo,
  normalTexture: cobbleNormal,
  roughness: 0.86,
  metallic: 0.04,
  wetness: 0.94,
  wetPuddleScale: 0.44,
  ssrIntensity: 1.5,
});
```

---

## 3. Multi-Stage GPU Pipeline Architecture

When `renderer.environment.ssr.enabled === true`:

1. **Dual-Target MRT Scene Pass** (`COLOR_ATTACHMENT0` = HDR linear radiance, `COLOR_ATTACHMENT1` = `RGBA8` octahedral world normal `RG`, effective roughness `B`, F0/reflectivity mask `A`). Non-reflective sky, emissives, and water foam write `A = 0`; blended particles and debug lines mask out `ATTACHMENT1` writes.
2. **Conservative Hi-Z Min-Depth Pyramid** (`GlHiZPyramid`): Copies hardware `DEPTH_COMPONENT24` to `R32F` (or 16-bit `RGBA8` fallback) and downsamples with `min()` across up to 8 mip levels (`3x3` odd-dimension conservative edge check).
3. **Hi-Z Accelerated Screen-Space Ray Marching** (`SSR_TRACE_FRAGMENT_SHADER`): Frustum-clipped screen UVZ ray marching with temporal Interleaved Gradient Noise (IGN) roughness cone jitter, Hi-Z mip leaping, 4-step binary refinement, adaptive linear depth thickness, sky/back-ray rejection, and 4-border `edgeFade`.
4. **Roughness-Controlled Bilateral Separable Blur** (`SSR_BLUR_FRAGMENT_SHADER`): Horizontal + vertical normal/depth/roughness-aware filter keeping mirror surfaces (`roughness < 0.06`) razor-sharp while softening rough metals without halo bleeding.
5. **History-Frame Temporal Stabilization** (`SSR_TEMPORAL_FRAGMENT_SHADER`): Reprojects current world position via `prevViewProjection * invViewProjection`, clamps history to the current 3×3 neighborhood variance AABB (`mean ± 1.45σ`) to prevent ghosting, and ping-pongs history targets across frames.
6. **Physical Fresnel Composite** (`SSR_COMPOSITE_FRAGMENT_SHADER`): Blends HDR reflections using Schlick-Roughness Fresnel right before HDR Bloom → ACES Tone Mapping → FXAA so bright reflected neon & sun glints naturally bloom!

---

## 4. QualityProfile Automatic Scaling

| `QualityTier` | SSR Enabled                           | Resolution    | Max Steps |
| ------------- | ------------------------------------- | ------------- | --------- |
| `quality`     | Preserved (`true` if enabled)         | Full (`1.0×`) | `48`      |
| `balanced`    | Preserved (`true` if enabled)         | Half (`0.5×`) | `32`      |
| `performance` | Auto-disabled (`false`, 1 MRT target) | —             | —         |

---

## 5. Interactive Demo

Run the **Rain-Slick Neon Courtyard & Reflective Hall** showcase:

```bash
pnpm demo:ssr
```

Controls: Left-drag to orbit, scroll to zoom, `1`–`4` to cycle live diagnostic views (`final`, `ssr-only`, `hiz-depth`, `normals-roughness`), `S`/`H`/`T` to toggle SSR / Hi-Z / Temporal Stability, `Q` to cycle camera showcase presets.
