<div align="center">

<img src="./docs/assets/branding/seven-engine-logo.jpg" width="136" alt="Seven-Engine Logo" />

# Seven-Engine (URE)

**Universal Realtime Engine — An AI Ready, Zero-Runtime-Dependency 3D / 2.5D / 2D Realtime Game Engine Built from Scratch**

Built with TypeScript Strict Mode and dual graphics backends (**WebGL2** as the default production backend and **WebGPU** as an opt-in backend with startup fallback, device-loss recovery, and optional hardware pass timing), Seven-Engine is engineered around an **AI Ready** philosophy—combining a **modular, data-oriented, loosely coupled, and backend-agnostic** layered architecture with machine-readable specifications and automated verification gates for both human engineers and autonomous coding agents.

[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=flat-square)](./LICENSE)
[![AI Ready](https://img.shields.io/badge/Architecture-AI%20Ready-06B6D4?style=flat-square)](#ai-ready-engineering-philosophy)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.base.json)
[![Graphics](https://img.shields.io/badge/Graphics-WebGL2%20%7C%20WebGPU-0EA5E9?style=flat-square&logo=webgl&logoColor=white)](./packages/renderer-webgl2)
[![Packages](https://img.shields.io/badge/Monorepo-21%20%40ure%2F*%20Packages-6366F1?style=flat-square)](./packages)
[![Runtime Deps](https://img.shields.io/badge/Runtime%20Deps-Zero%20External-10B981?style=flat-square)](./package.json)
[![Tests](https://img.shields.io/badge/Vitest-94%20Suites%20%7C%20270%20Tests-22C55E?style=flat-square&logo=vitest&logoColor=white)](./vitest.config.ts)
[![ADRs](https://img.shields.io/badge/ADRs-74%20Records-8B5CF6?style=flat-square)](./docs/adr)
[![Architecture Gate](https://img.shields.io/badge/Arch%20Gate-0%20Errors-F59E0B?style=flat-square)](./tools/check-architecture.mjs)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.0.0-339933?style=flat-square&logo=node.js&logoColor=white)](./package.json)
[![pnpm](https://img.shields.io/badge/pnpm-%3E%3D10.0.0-F69220?style=flat-square&logo=pnpm&logoColor=white)](./pnpm-workspace.yaml)

<p>
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="#ai-ready-engineering-philosophy">AI Ready</a> ·
  <a href="#showcase-gallery">Showcase Gallery</a> ·
  <a href="#key-features">Key Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#system-architecture-and-dependency-topology">Architecture</a> ·
  <a href="#monorepo-package-map">Package Map</a> ·
  <a href="#documentation-and-adr-index">Docs</a> ·
  <a href="#development-guidelines-and-contributing">Contributing</a> ·
  <a href="#license">License</a>
</p>

<br />

<img src="./docs/assets/branding/seven-engine-ai-ready-poster.jpg" width="100%" alt="Seven-Engine (URE) — AI Ready Modular Deterministic Dual-Backend Realtime Engine" />

</div>

---

## AI Ready Engineering Philosophy

Seven-Engine adopts **AI Ready** as a first-class engineering principle designed for future AI-assisted development and automated software engineering:

| Pillar                                      | Engineering Specification                                                                                                                                                                                  | Automated Enforcement / Evidence                                                                |
| :------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| **Bounded Context & Structural Legibility** | Single-responsibility modules (recommended `<= 350` LOC), flat package layouts, typed `ModuleToken<T>` service resolution, and a strict unidirectional dependency DAG across 21 `@ure/*` packages.         | `tools/check-architecture.mjs` (0 errors, blocks cross-package deep imports)                    |
| **Contract-First Replaceability**           | Core subsystems (physics, rendering backends, audio, terrain, animation) expose stable root contracts and black-box `*.contract.test.ts` suites, enabling internal replacement without breaking consumers. | 94 Vitest suites / 270 tests · `tools/compatibility.test.mjs`                                   |
| **Headless Determinism**                    | Zero global mutable singletons; injectable `Clock`, `SeededRandom`, and `ManualFrameDriver` allow deterministic multi-instance execution and regression replay under Node/Vitest without GPU dependency.   | `tests/integration/engine-isolation.test.ts` · `tests/integration/physics-120-workload.test.ts` |
| **Machine-Readable Governance & Memory**    | Structured task queue (`engine-tasks.json`), long-term architectural memory (`URE-MEMO-001`), lifecycle plan (`URE-PLAN-001`), and 74 ADRs (`ADR-0001`–`ADR-0074`) eliminate implicit tribal knowledge.    | `pnpm check:plan` · `tools/engine-plan.mjs --next`                                              |
| **Verified Zero-History Handover**          | Any fresh session or independent developer can reproduce failures, validate fixes, detect incomplete patches, roll back, and restore solely from repository artifacts.                                     | `pnpm check:clean` · [URE-0014 Handover Replay](./docs/development/ure-0014-handover-replay.md) |

---

## Showcase Gallery

> All screenshots below are unretouched native frames rendered in real time by Seven-Engine under Chromium WebGL2.

### Lighting, Shadows, Global Illumination, TAA, VFX & Natural Dynamics (Phases 2–6)

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/atmosphere-sanctuary.png" alt="Sunlit Sanctuary: 3-Cascade CSM, Volumetric God Rays, Contact Shadows & Box Decals" width="100%" />
      <br />
      <strong>3-Cascade CSM × Volumetric God Rays × Contact Shadows × Depth Decals</strong><br />
      <sub>2×2 Atlas Cascaded Shadow Maps · Shadow-Coupled Scattering Beams · Local Fog Volumes · Projected Rune/Crack/Puddle Decals · Wet SSR</sub><br />
      <code>pnpm demo:atmosphere</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/gi-taa-gallery.png" alt="Cornell GI & TAA Gallery: 108-Probe L2 SH Global Illumination & 16x Halton TAA" width="100%" />
      <br />
      <strong>108-Probe L2 SH Global Illumination × 16× Halton TAA + CAS × Bokeh DOF</strong><br />
      <sub>Real-Time Indirect Color-Bleed GI (Dynamic Rebake) · Sub-Pixel Motion Vectors &amp; History Clamping · Thin-Bar Anti-Aliasing · Vogel-Disk DOF</sub><br />
      <code>pnpm demo:gi</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/vfx-foundry.png" alt="VFX Foundry: Arcane Portal, SSS Jade/Amber, 3D Dissolve, Hologram, Volumetric Clouds & Elemental VFX" width="100%" />
      <br />
      <strong>Composable <code>@ure/vfx</code> × SSS Jade/Amber × 3D Dissolve × Hologram × Clouds</strong><br />
      <sub>Arcane Swirl Portal · 21Hz Fractal HDR Lightning Ribbons · Curl-Noise Fire &amp; Ice Shards · Subsurface Scattering · Ray-Marched Sky Clouds</sub><br />
      <code>pnpm demo:vfx</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/nature-wind-meadow.png" alt="Wind & Meadow Sanctuary: 20,000 GPU-Instanced Grass, PBD Cloth Simulation & 3-Tier Wind Trees" width="100%" />
      <br />
      <strong>20,000 GPU-Instanced Grass (1 DC) × PBD Cloth Simulation × 3-Tier Wind Trees</strong><br />
      <sub>Unified <code>@ure/dynamics</code> Wind Field · Zero-GC PBD Cloth Flags &amp; Canopies · Interactive Grass Trampling · Hierarchical Wind-Bending Trees</sub><br />
      <code>pnpm demo:nature</code>
    </td>
  </tr>
</table>

### Stylized MOBA Arena, Procedural PBR Textures, Night LUT & Tactical HUD (Phases 7–9)

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-combat-hud.png" alt="Phase 9 Combat HUD, Polar Forest Vision & Elemental VFX" width="100%" />
      <br />
      <strong>World-Space Combat HUD × Polar Forest Viewshed × Elemental Fire VFX</strong><br />
      <sub>Segmented HP/Mana Bars · Floating Combat Text · Ward Timers · 84-Tree 2.5D Polar Shadowcasting · Zero-GC <code>@ure/nav</code> A* + RVO · WebAudio Spatial SFX</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-moba-tactical.png" alt="Dota 2 / LoL Style Tactical Input & Anti-Aliased SDF Ground Decals" width="100%" />
      <br />
      <strong>Tactical MOBA Controls × Analytic <code>fwidth</code> SDF Decals × Organic Fog</strong><br />
      <sub>Right-Click Move Chevrons · Left-Click Skillshot &amp; Range Hairlines (Strictly Capped Below Canopies) · C2 Quintic Mist Frontier</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-night-lights.png" alt="Phase 8 Night Mode: Dual 3D LUT Color Grading & 32-Light UBO" width="100%" />
      <br />
      <strong>Dual 3D LUT Night Cycle × 32-Light UBO × Binary-Search POM Flagstones</strong><br />
      <sub>Smooth Day/Dusk/Night 256×16 3D LUT Blending · 17 Warm Point/Spot Lanterns · Scale-Invariant Tangent-Frame POM · Energy Shield Refraction</sub><br />
      <code>pnpm demo:arena</code> (Hotkey <kbd>N</kbd>)
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-day-plaza.png" alt="Phase 7–8 Daytime 4-Layer Terrain Splat, Triplanar Cliffs & Half-Res GTAO" width="100%" />
      <br />
      <strong>4-Layer Height-Blended Terrain × Triplanar Cliffs × Bilateral GTAO</strong><br />
      <sub>Procedural PBR Atlases · Half-Resolution Horizon-Based GTAO · 2×2 Atlas 3-Cascade CSM · GPU-Instanced Forest Groves &amp; Arcane Portals</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
</table>

### Optical Rendering, Relativistic Space Distortion & Hi-Z Temporal SSR

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-blackhole.png" alt="Gargantua Relativistic Black Hole & Elevation Arena" width="100%" />
      <br />
      <strong>Relativistic Black Hole Gravitational Lensing × MOBA High-Ground Arena</strong><br />
      <sub>Schwarzschild Geodesic Ray Bending · Event Horizon Shadow · Photon Ring · Relativistic Doppler Accretion Disk · Singularity Pull Field</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-river.png" alt="Dota 2 Inspired River Preset & High-Ground Fog of War" width="100%" />
      <br />
      <strong>Dota 2-Inspired River Preset × High-Ground Fog of War × Soft Water Reflections</strong><br />
      <sub>High-Ground Line-of-Sight Occlusion · 5-Tier Physical Wading Wakes · Wet Shoreline Blending · Pixel Skeletal Animation FSM</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-showcase.png" alt="Hi-Z Temporal Screen-Space Reflections Courtyard" width="100%" />
      <br />
      <strong>Hi-Z Temporal Screen-Space Reflections (SSR) Four-Zone Courtyard</strong><br />
      <sub>Obsidian Mirror · Roughness Gradient Metallic Strips · Gerstner Reflection Pool · Rain-Slicked Cobblestone Puddles · History AABB Stabilization</sub><br />
      <code>pnpm demo:ssr</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-hiz-pyramid.png" alt="Hi-Z Conservative Min-Depth Pyramid 4-Mip Diagnostic" width="100%" />
      <br />
      <strong>Hi-Z Conservative Min-Depth Pyramid Realtime Diagnostic View</strong><br />
      <sub>Full-Resolution 4-Mip Depth Pyramid Accelerated Marching · One-Key Switching Across Final Composite / SSR Only / Hi-Z / Normal-Roughness</sub><br />
      <code>pnpm demo:ssr</code> (Hotkey <kbd>3</kbd>)
    </td>
  </tr>
</table>

### Fluid Water, Underwater Optics & Full-System Playground

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-coastal.png" alt="Fluid Ocean Coastal Gerstner Waves and Caustics" width="100%" />
      <br />
      <strong>Gerstner Ocean Waves &amp; Shallow Caustics</strong><br />
      <sub>4-Wave Superposition · Beer-Lambert Depth Absorption · Breaking Shore Foam</sub><br />
      <code>pnpm demo:fluid</code>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-underwater.png" alt="Underwater Snell Window and Volumetric Caustics" width="100%" />
      <br />
      <strong>Underwater Camera &amp; Snell's Window</strong><br />
      <sub>Total Internal Reflection · 3D Depth-Reconstructed Seabed Caustics · Underwater Light Shafts</sub><br />
      <code>pnpm demo:fluid</code> (Hotkey <kbd>U</kbd>)
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/assets/screenshots/playground-overview.png" alt="URE Full-System Responsive WebGL2 Playground" width="100%" />
      <br />
      <strong>Full-System WebGL2 and WebGPU Playground</strong><br />
      <sub>PBR · Skeletal Skinning &amp; Blending · Rigid-Body Physics · Terrain · GPU Particles</sub><br />
      <code>pnpm playground</code>
    </td>
  </tr>
</table>

---

## Key Features

### 1. Modern Realtime Rendering, Stylized PBR & Dynamic Atmosphere (`@ure/renderer-core` / `@ure/renderer-webgl2` / `@ure/renderer-webgpu`)

- **Backend-Agnostic Render Graph & Dual Backends**: Unified `IRenderBackend` contract isolates the default WebGL2 backend (`@ure/renderer-webgl2`) and the opt-in WebGPU backend (`@ure/renderer-webgpu`), supporting startup fallback, device-loss recovery, dynamic mesh vertex restoration, and optional GPU timestamp pass timing across all 10 applications ([ADR-0019](./docs/adr/0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md), [ADR-0029](./docs/adr/0029-webgpu-parity-lab.md)–[ADR-0069](./docs/adr/0069-mesh-recovery.md)).
- **Stylized Terrain Splatting, Binary-Search POM & GTAO**: 4-layer height-blended terrain splat shader with seamless triplanar cliff projection, L∞ scale-invariant cotangent-frame Parallax Occlusion Mapping, 8 procedural PBR material presets, top-down stylized unit gradient/Fresnel rim shading, and half-resolution bilateral horizon-based GTAO ([ADR-0025](./docs/adr/0025-dota2-terrain-splat-stylized-materials-and-gtao.md)).
- **32-Light UBO, Dual 3D LUT Day/Night & GPU Mesh Instancing**: Single-draw `std140` `LightsBlock` UBO supporting up to 32 simultaneous point/spot lights, smooth 256×16 dual 3D LUT Day/Dusk/Night color grading, and generic GPU `InstancedMeshBatch` rendering with instanced CSM shadow casting ([ADR-0026](./docs/adr/0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)).
- **CSM Shadows, Volumetric Fog, GI, TAA & Tactical Decals**: 2×2 Atlas 3-cascade CSM with screen-space contact shadows, shadow-coupled Volumetric God Rays, Local Fog Volumes, 3D L2 Spherical Harmonics Light Probe GI, 16× Halton TAA + Motion Vectors + CAS + Bokeh DOF, and depth-projected Box Decals with `fwidth`-AA tactical ground reticles ([ADR-0020](./docs/adr/0020-csm-contact-shadows-volumetric-fog-and-decals.md) / [ADR-0021](./docs/adr/0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)).
- **Hi-Z Temporal SSR, Relativistic Space Distortion & Optical VFX**: Conservative min-depth Hi-Z SSR with 3×3 AABB history stabilization, lens/cloaking optical refraction, energy shield bubbles, dual-MRT heatwaves, 56-step Schwarzschild geodesic black hole lensing, composable multi-track `@ure/vfx` (portals, beams, SSS, 3D dissolve, hologram, volumetric sky clouds), and dual-blend Curl-Noise elemental particles + HDR ribbons ([ADR-0014](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md)–[ADR-0018](./docs/adr/0018-hiz-temporal-screen-space-reflections.md), [ADR-0022](./docs/adr/0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md), [ADR-0024](./docs/adr/0024-nextgen-particles-ribbons-and-elemental-vfx.md)).

### 2. Universal Fluid Water & Natural World Dynamics (`@ure/water` / `@ure/dynamics`)

- **CPU/GPU-Consistent 4-Wave Gerstner Ocean & 5-Tier Wading Ripples**: Shared wave spectrum drives GPU displacement, analytical normals, and zero-GC Archimedes buoyancy; `WaterRippleField` solves a realtime 2D shallow-water equation scaled by submerged volume × velocity, paired with 3D caustics, Beer-Lambert depth absorption, shoreline foam, and an underwater Snell's window view ([ADR-0017](./docs/adr/0017-fluid-and-water-rendering-system.md)).
- **Unified Wind Field, PBD Cloth, GPU Grass & 3-Tier Wind Trees**: `@ure/dynamics` drives 20k GPU-instanced interactive meadow grass blades, zero-GC PBD cloth banners/capes, and three-tier hierarchical wind-bending trees with animated shadows ([ADR-0023](./docs/adr/0023-natural-world-dynamics-grass-cloth-and-wind-trees.md)).

### 3. Custom Physics, Zero-GC Navigation, Polar Viewshed, Animation & Spatial Audio

- **Zero-GC Navigation & Crowd Avoidance (`@ure/nav`)**: Binary-heap `A*` with octile diagonal corner-cutting prevention and Bresenham line-of-sight string-pulling, BFS/Dijkstra `FlowField` for multi-unit formations, and local reciprocal velocity obstacle (`RVO`) crowd separation ([ADR-0027](./docs/adr/0027-navigation-world-hud-and-web-audio-backend.md)).
- **2.5D Polar Horizon Forest Viewshed (`@ure/terrain`)**: Exact heightmap elevation/normal/raycast queries, hysteresis chunked LOD switching, `O(rays × R)` polar horizon shadowcasting across elevation ramps and forest tree occluders (4.7× faster than per-cell raymarching, `< 1ms` at `128×128`), and C2 quintic-smoothed organic fog-of-war overlays (`WorldOverlay`).
- **Pluggable Custom Physics (`@ure/physics`) & Skeletal Animation (`@ure/animation`)**: Fixed-timestep rigid-body simulation with zero-steady-allocation Spatial Hash / SAP broad-phase, optional fast sphere-vs-static-box sweep detection, `HeightfieldCollider`, collision/trigger events, and `SingularityField` gravitational capture; glTF 2.0 dual CPU/GPU skinning, CrossFade blending, and declarative Animation FSM ([ADR-0005](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md), [ADR-0007](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md), [ADR-0012](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md), [ADR-0013](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md), [ADR-0072](./docs/adr/0072-sphere-box-sweep.md), [ADR-0073](./docs/adr/0073-spatial-hash-storage.md)).
- **Sparse-Set ECS, Assets, Spatial Web Audio & World-Space HUD**: Contiguous sparse-set `@ure/ecs`, reference-counted `@ure/assets` (glTF/KTX2), real browser `WebAudioBackend` (`AudioContext` + `PannerNode` HRTF + zero-asset procedural PCM synth with headless mock parity), high-DPI fog-culled world-space combat HUD, and `@ure/debug` profiling tools.

### 4. Mobile-First & AI Ready Engineering Foundation

- **All-Screen Responsive Design**: All layout, camera, rendering, and input paths are driven by `ViewportMetrics` (logical size, clamped DPR, safe area, orientation) alongside 4 tiered `QualityProfile` presets and dynamic resolution scaling—never assuming fixed resolutions or coupling directly to `window`.
- **Zero Global Mutable Singletons & Headless Determinism**: Multiple isolated `Engine` instances can run concurrently in the same process; injectable `Clock`, `SeededRandom`, and `ManualFrameDriver` make all non-GPU core logic 100% deterministic under Node/Vitest.
- **Automated Quality, Compatibility & Reproducibility Gates**: `tools/check-architecture.mjs` enforces the unidirectional dependency DAG and package-root export boundaries; `pnpm check:clean` validates frozen-lockfile installation, legacy consumer compatibility (`tools/compatibility.test.mjs`), plan integrity (`pnpm check:plan`), and full application builds in an isolated temporary workspace; `tools/compare-cpu.mjs` and `tools/test-first-frame.mjs` provide reproducible interleaved CPU and first-frame startup measurements.

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0`
- Any modern desktop or mobile browser with **WebGL2** support (Chrome / Edge / Safari / Firefox)

### Installation & Full Verification Gate

```bash
# 1. Clone the repository
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine

# 2. Install workspace dependencies
pnpm install

# 3. Run the full engineering gate (arch check + TS Strict + ESLint + Prettier + 94 test suites)
pnpm verify

# 4. Run clean-environment isolated build, plan, and compatibility checks
pnpm check:clean
```

### Interactive Demos & Benchmarks

| Command                 | Demo / Suite                 | Highlights                                                                                                                      |
| :---------------------- | :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm game:seven-world` | **The Seven World (MOBA)**   | Full MOBA prototype: GLB hero/minions/structures, waterfall/river, MOBA semantic input (`@ure/input`), safe-area sync, dual GPU |
| `pnpm demo:arena`       | **Elevation Arena**          | Flagship MOBA showcase: 4-layer splat terrain, POM, GTAO, 32-light UBO night LUT, `@ure/nav` A*/RVO, polar forest FoW, HUD, SFX |
| `pnpm demo:nature`      | **Wind & Meadow Sanctuary**  | `@ure/dynamics` 20k GPU-instanced interactive grass, PBD cloth flags/banners, 3-tier wind trees                                 |
| `pnpm demo:vfx`         | **VFX Foundry**              | `@ure/vfx` Arcane Portal, Tesla Beam, Shockwave Nova, SSS Jade/Amber, 3D Dissolve, Hologram, Volumetric Sky Clouds              |
| `pnpm demo:gi`          | **Cornell GI & TAA Gallery** | 108-probe L2 SH color-bleed GI, 16× Halton TAA + Motion Vectors + CAS, Bokeh DOF, grading                                       |
| `pnpm demo:atmosphere`  | **Sunlit Sanctuary**         | 3-cascade CSM 2×2 atlas, Contact Shadows, Volumetric God Rays, Local Fog Volumes, Box Decals                                    |
| `pnpm demo:ssr`         | **SSR Showcase**             | Obsidian mirror, metallic roughness gradient, Gerstner pool, wet stone, 4-Mip Hi-Z diagnostics                                  |
| `pnpm demo:fluid`       | **Fluid Ocean**              | 4-wave Gerstner ocean, reef caustics, shore foam, interactive ripples, underwater Snell's window                                |
| `pnpm demo:ibl`         | **IBL Probe**                | Analytic IBL reference probe and capability gap diagnostic panel                                                                |
| `pnpm playground`       | **URE Playground**           | PBR materials, skeletal animation blending, rigid bodies, terrain, GPU particles, spatial audio, 2D/2.5D/3D dimension lab       |
| `pnpm demo:m0`          | **M0 Headless Demo**         | Minimal GPU-free Node lifecycle loop: initialization, fixed-step ticking, and clean disposal                                    |
| `pnpm bench`            | **Performance Benchmarks**   | Micro-benchmarks covering `@ure/math`, ECS, physics (incl. 120-body active/sleep), terrain, polar viewshed, particles, M7       |

Run `pnpm playground` and open [the WebGPU main scene](http://127.0.0.1:5173/?backend=webgpu). The header shows the active backend. The default is WebGL2, which also handles startup fallback. The main scene requests a replacement device after WebGPU device loss. Run `pnpm test:playground` to exercise both backends and recovery, or `pnpm demo:parity` for the separate side-by-side comparison.

With `pnpm playground` running, open the [dimension lab](http://127.0.0.1:5173/dimensions.html) to pick sprites, swap overlapping layers and inspect perspective meshes. Switch backends and quality tiers in the page. Run `pnpm test:dimensions` to compare the rendered frames and picks.

Run `pnpm game:seven-world` and open [The Seven World on WebGPU](http://127.0.0.1:5182/?backend=webgpu). All ten apps accept `?backend=webgpu&gpuTiming=1` for optional GPU pass timings. Run `pnpm test:world` for gameplay checks, `pnpm test:app-parity` for frame comparisons and `pnpm test:gpu-timing` on timestamp-capable hardware.

### Minimal Engine Bootstrap Example

```ts
import { Engine, LogLevel, ScheduledFrameDriver } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { NAV_TOKEN, NavModule } from '@ure/nav';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import { RENDERER_TOKEN, RendererModule } from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';

const engine = new Engine({
  config: {
    logLevel: LogLevel.Info,
    qualityTier: 'quality',
    initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
  },
  frameDriver: new ScheduledFrameDriver(
    (cb) => requestAnimationFrame(cb),
    (id) => cancelAnimationFrame(id),
  ),
});

engine
  .registerModule(new SceneModule('MainScene'))
  .registerModule(new PhysicsModule({ gravity: { x: 0, y: -9.81, z: 0 } }))
  .registerModule(new NavModule({ cols: 64, rows: 64, cellSize: 1.0 }))
  .registerModule(new WebGL2BackendModule({ canvas }))
  .registerModule(new RendererModule())
  .registerModule({
    name: 'game-loop',
    requires: [SCENE_TOKEN, PHYSICS_TOKEN, NAV_TOKEN, RENDERER_TOKEN],
    initialize: async (ctx) => {
      const scene = ctx.resolve(SCENE_TOKEN);
      const physics = ctx.resolve(PHYSICS_TOKEN);
      const nav = ctx.resolve(NAV_TOKEN);
      const renderer = ctx.resolve(RENDERER_TOKEN);
      // Wire scene nodes, rigid bodies, pathfinding, and render submissions strictly via typed ModuleTokens
      void [scene, physics, nav, renderer, new PerspectiveCamera()];
    },
    dispose: () => {},
  });

await engine.start();
```

---

## System Architecture and Dependency Topology

Seven-Engine enforces a **strict layered unidirectional dependency DAG** (zero circular dependencies and zero cross-package deep imports), continuously verified by [tools/check-architecture.mjs](./tools/check-architecture.mjs):

```mermaid
flowchart TB
  subgraph L5["Layer 5 · Application & Visual Demos"]
    APPS["apps/the-seven-world · playground · elevation-arena · ssr-showcase · fluid-ocean · atmosphere-showcase · gi-taa-showcase · vfx-showcase · nature-showcase · ibl-probe"]
  end

  subgraph L4["Layer 4 · Engine Systems (Zero Cross-System Coupling)"]
    direction LR
    SIM["@ure/ecs · @ure/scene · @ure/camera · @ure/input"]
    PHYS["@ure/physics · @ure/nav · @ure/animation · @ure/particles"]
    WORLD["@ure/terrain · @ure/water · @ure/dynamics · @ure/assets · @ure/audio · @ure/debug"]
    RCORE["@ure/renderer-core"]
    VFX["@ure/vfx"]
  end

  subgraph L2["Layer 2 · Pluggable Graphics Backends"]
    direction LR
    GL2["@ure/renderer-webgl2 (WebGL2 Default Backend)"]
    WGPU["@ure/renderer-webgpu (WebGPU Opt-In Backend)"]
  end

  subgraph L3["Layer 3 · Core Foundation (Zero External Runtime Deps)"]
    direction LR
    CORE["@ure/core (Lifecycle · ModuleToken · Time · EventBus · Worker)"]
    GEO["@ure/geometry (Procedural & Mesh Data)"]
    MATH["@ure/math (RHS Y-Up · Column-Major Float32Array)"]
  end

  APPS --> SIM & PHYS & WORLD & RCORE & VFX & GL2
  SIM & PHYS --> CORE & MATH
  WORLD --> CORE & MATH & GEO
  RCORE --> CORE & MATH & GEO
  VFX --> CORE & MATH & GEO & RCORE
  GL2 & WGPU --> CORE & RCORE
  GEO --> MATH
```

---

## Monorepo Package Map

All 21 internal packages expose stable public contracts solely through their package root (`@ure/*`); cross-package deep imports are disallowed:

| Package                | Path                                                     | Allowed Internal Deps                                           | Core Responsibilities                                                                                    |
| :--------------------- | :------------------------------------------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| `@ure/math`            | [`packages/math`](./packages/math)                       | `[]`                                                            | Zero-dep math foundation (RHS Y-Up, column-major matrices, quaternions, rays, frustum, color)            |
| `@ure/core`            | [`packages/core`](./packages/core)                       | `[]`                                                            | Engine lifecycle, typed `ModuleToken`, time system, EventBus, object pools, worker pools                 |
| `@ure/geometry`        | [`packages/geometry`](./packages/geometry)               | `@ure/math`                                                     | Backend-agnostic mesh data, vertex attributes, primitive builders, and bounding volumes                  |
| `@ure/ecs`             | [`packages/ecs`](./packages/ecs)                         | `@ure/math`, `@ure/core`                                        | Lightweight contiguous sparse-set ECS (Entity / Component / Query / System)                              |
| `@ure/scene`           | [`packages/scene`](./packages/scene)                     | `@ure/math`, `@ure/core`                                        | Scene graph, hierarchical world matrix propagation, visibility inheritance, and local bounds             |
| `@ure/camera`          | [`packages/camera`](./packages/camera)                   | `@ure/math`, `@ure/core`                                        | Perspective/orthographic cameras, frustum extraction, picking rays, Orbit/TopDown controllers            |
| `@ure/input`           | [`packages/input`](./packages/input)                     | `@ure/math`, `@ure/core`                                        | Unified keyboard/mouse/touch/pointer abstraction and deterministic per-frame input snapshots             |
| `@ure/physics`         | [`packages/physics`](./packages/physics)                 | `@ure/math`, `@ure/core`                                        | Pluggable physics pipeline, rigid bodies, heightfield colliders, triggers, singularity fields            |
| `@ure/nav`             | [`packages/nav`](./packages/nav)                         | `@ure/math`, `@ure/core`                                        | Zero-GC navigation grid, binary-heap A* + string-pulling, BFS FlowField, and RVO local crowd avoidance   |
| `@ure/animation`       | [`packages/animation`](./packages/animation)             | `@ure/math`, `@ure/core`                                        | Skeletons, CPU/GPU dual skinning, keyframe sampling, CrossFade blending, and Animation FSM               |
| `@ure/terrain`         | [`packages/terrain`](./packages/terrain)                 | `@ure/math`, `@ure/core`, `@ure/geometry`                       | Exact heightmap elevation/normal/raycast queries, chunked LOD terrain, and Polar Horizon Viewshed        |
| `@ure/water`           | [`packages/water`](./packages/water)                     | `@ure/math`, `@ure/core`, `@ure/geometry`                       | 4-wave Gerstner spectrum, buoyancy sampling, 5-tier interactive ripple field, shoreline bake             |
| `@ure/dynamics`        | [`packages/dynamics`](./packages/dynamics)               | `@ure/math`, `@ure/core`, `@ure/geometry`                       | Unified wind field, zero-GC PBD cloth solver, 20k GPU grass scattering, procedural wind trees            |
| `@ure/particles`       | [`packages/particles`](./packages/particles)             | `@ure/math`, `@ure/core`                                        | Zero-GC SoA particles, Curl-Noise turbulence, dual-blend erosion, velocity stretch & HDR ribbons         |
| `@ure/audio`           | [`packages/audio`](./packages/audio)                     | `@ure/math`, `@ure/core`                                        | Pluggable spatial audio (`WebAudioBackend` HRTF + procedural PCM synth / headless mock backend)          |
| `@ure/debug`           | [`packages/debug`](./packages/debug)                     | `@ure/math`, `@ure/core`                                        | Wireframe/bounds/collider/ray debug drawing and realtime frame-timing profiler                           |
| `@ure/assets`          | [`packages/assets`](./packages/assets)                   | `@ure/math`, `@ure/core`, `@ure/geometry`                       | Async asset loading, reference-counted caching, glTF 2.0 / GLB and KTX2 parsers                          |
| `@ure/renderer-core`   | [`packages/renderer-core`](./packages/renderer-core)     | `@ure/math`, `@ure/core`, `@ure/geometry`                       | Backend-agnostic renderer, PBR/stylized materials, LUTs, 32-light UBO, instanced batches & RenderGraph   |
| `@ure/vfx`             | [`packages/vfx`](./packages/vfx)                         | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/renderer-core` | Composable multi-track VFX subsystem (portals, beams, shockwaves, elemental ice/fire/lightning recipes)  |
| `@ure/renderer-webgl2` | [`packages/renderer-webgl2`](./packages/renderer-webgl2) | `@ure/core`, `@ure/renderer-core`                               | Production WebGL2 backend (4-layer terrain splat, POM, GTAO, CSM, TAA, SSR, water, LUTs, context rescue) |
| `@ure/renderer-webgpu` | [`packages/renderer-webgpu`](./packages/renderer-webgpu) | `@ure/core`, `@ure/renderer-core`                               | Opt-in WebGPU backend (feature-parity pipelines, device-loss recovery, optional GPU timestamp queries)   |

---

## Project Directory Structure

```text
Seven-Engine/
├── apps/
│   ├── the-seven-world/            # MOBA application · GLB hero/minions/buildings · MOBA input · dual-backend recovery
│   ├── playground/                 # WebGL2 and WebGPU Playground + 2D/2.5D/3D Dimension Lab
│   └── examples/
│       ├── elevation-arena/        # Flagship MOBA Arena · Terrain Splat · POM · GTAO · Night LUT · @ure/nav · HUD · Audio
│       ├── ssr-showcase/           # Hi-Z Temporal SSR four-zone showcase & realtime diagnostics
│       ├── fluid-ocean/            # Gerstner ocean · caustics · interactive ripples · underwater Snell's window
│       ├── atmosphere-showcase/    # 3-cascade CSM · Contact Shadows · Volumetric God Rays · Local Fog · Box Decals
│       ├── gi-taa-showcase/        # 108-probe L2 SH Light Probe GI · 16× Halton TAA · Motion Vectors · Bokeh DOF
│       ├── vfx-showcase/           # @ure/vfx Foundry · Arcane Portal · Tesla Beam · SSS · Dissolve · Hologram · Clouds
│       ├── nature-showcase/        # @ure/dynamics Wind & Meadow · 20k GPU Grass · PBD Cloth · 3-Tier Dynamic Trees
│       └── ibl-probe/              # Analytic IBL reference probe & capability diagnostic panel
├── packages/                       # 21 @ure/* core engine packages under strict unidirectional DAG
├── docs/
│   ├── architecture/               # URE-TD-001, URE-PLAN-001, URE-MEMO-001, and WebGPU parity progress
│   ├── adr/                        # 74 Architecture Decision Records (ADR-0001 ~ ADR-0074)
│   ├── api/                        # Public module API reference guides
│   ├── development/                # Iteration manual, task queue (engine-tasks.json), and URE-0001 ~ URE-0014 reports
│   ├── performance/                # Micro-benchmark baselines, CPU comparison archives, and startup timing datasets
│   └── assets/                     # Branding logo, hero banner, and native runtime screenshots
├── tests/
│   ├── integration/                # Cross-system end-to-end headless integration tests (94 test files / 270 tests)
│   └── performance/                # Vitest Bench performance regression suites (incl. 120-body active vs sleep)
├── tools/                          # Architecture gate, clean-env check, CPU replay, browser parity & first-frame probes
├── AGENTS.md                       # AI-Native engineering guide & architectural invariants
├── LICENSE                         # Apache License 2.0
├── README.md                       # English documentation (default)
├── README.zh-CN.md                 # Simplified Chinese documentation
└── package.json                    # Monorepo scripts and full verification entrypoints
```

---

## Milestones & Roadmap

| Phase       | Milestone / Focus                                |  Status  | Core Deliverables                                                                                                                                                           |
| :---------- | :----------------------------------------------- | :------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0**      | Architecture Foundation                          | ✅ Done  | Monorepo, TypeScript Strict, `@ure/math`, `@ure/core`, automated architecture gate                                                                                          |
| **M1**      | Rendering Foundation                             | ✅ Done  | `@ure/renderer-core`, WebGL2 backend, Scene Graph, Camera, Input, Playground                                                                                                |
| **M2**      | Materials & Lighting                             | ✅ Done  | Metallic-Roughness PBR, point lights, directional PCF soft shadows, post-processing pipeline                                                                                |
| **M3**      | Terrain & Environment                            | ✅ Done  | `@ure/terrain` chunked LOD terrain, heightmap raycasting, procedural atmospheric sky                                                                                        |
| **M4**      | Physics & Animation                              | ✅ Done  | Custom `@ure/physics` rigid bodies/forces, `@ure/animation` skeletal skinning & blending                                                                                    |
| **M5**      | Particles & Advanced Rendering                   | ✅ Done  | `@ure/particles`, instanced rendering, ACES tone mapping, HDR Bloom, FXAA                                                                                                   |
| **M6**      | Asset Pipeline & Tooling                         | ✅ Done  | `@ure/assets` (glTF/KTX2), `@ure/debug` profiling & overlays, `@ure/audio` spatial audio                                                                                    |
| **M7**      | Optimization & Backend Expansion                 | ✅ Done  | WebGPU backend prototype, worker compute pool, WebGL context-loss recovery, mobile adaptive scaling                                                                         |
| **VFX-1**   | MOBA Elevation Vision & FSM                      | ✅ Done  | `@ure/ecs`, terrain heightfield colliders, high-ground Viewshed, animation FSM, world-projected masks                                                                       |
| **VFX-2**   | Optical Refraction, Black Hole & Soft Particles  | ✅ Done  | Scene snapshot & depth reconstruction, optical cloaking, Schwarzschild black hole, shield bubbles, heatwaves, soft particles                                                |
| **VFX-3**   | Universal Fluid Water & Hi-Z SSR                 | ✅ Done  | `@ure/water` (Gerstner / caustics / 5-tier wading ripples / underwater view), Hi-Z temporal SSR                                                                             |
| **Phase 1** | Unified Render Infrastructure & GPU Profiling    | ✅ Done  | `ScreenSpaceDataPipeline`, `SceneColorPyramid`, `RenderGraph`, transient target pool, premultiplied sorting, 4 quality tiers, GPU timing                                    |
| **Phase 2** | CSM, Contact Shadows, Volumetric Fog & Decals    | ✅ Done  | 2×2 Atlas CSM, screen-space Contact Shadows, shadow-coupled Volumetric God Rays, Local Fog Volumes, depth-projected Box Decals                                              |
| **Phase 3** | TAA, L2 SH Light Probe GI & Cinematic PostFX     | ✅ Done  | 16× Halton TAA + Motion Vectors + CAS, 3D L2 SH Light Probe GI with dynamic rebake, Vogel-disk HDR Bokeh DOF, Chromatic Aberration                                          |
| **Phase 4** | Composable `@ure/vfx`, Surface FX & Sky Clouds   | ✅ Done  | `@ure/vfx` multi-track VFX subsystem (portals, beams, shockwaves), SSS, 3D Dissolve, Hologram, ray-marched Volumetric Sky Clouds                                            |
| **Phase 5** | Natural Dynamics: Grass, Cloth & Wind Trees      | ✅ Done  | `@ure/dynamics` unified `WindField`, zero-GC PBD `ClothSimulator`, 20k GPU-instanced interactive grass, 3-tier dynamic trees & shadows                                      |
| **Phase 6** | Next-Gen Elemental Particles & HDR Ribbons       | ✅ Done  | Dual-blend erosion shaders, 3D velocity stretching, Curl-Noise turbulence, camera-facing HDR ribbons, Ice/Fire/Lightning VFX                                                |
| **Phase 7** | Stylized Terrain Splat, PBR Kit & GTAO           | ✅ Done  | 4-layer height-blended terrain splat, triplanar cliffs, binary-search POM, 8 procedural PBR presets, stylized unit rim, bilateral GTAO                                      |
| **Phase 8** | 32-Light UBO, Dual 3D LUT & Mesh Instancing      | ✅ Done  | 32-light `std140` Point/Spot UBO, smooth Day/Dusk/Night 256×16 Dual 3D LUT color grading, generic GPU `InstancedMeshBatch` + CSM shadows                                    |
| **Phase 9** | `@ure/nav`, Polar Forest Vision, HUD & WebAudio  | ✅ Done  | Zero-GC `@ure/nav` (A*/FlowField/RVO), 4.7× faster 2.5D Polar Forest Viewshed, MOBA tactical decals, world-space HUD, `WebAudioBackend`                                     |
| **WebGPU**  | Dual-Backend Parity & Device Recovery (R1–R40)   | ✅ Done  | All 10 apps support `?backend=webgpu`, startup fallback, device-loss recovery, and optional GPU pass timing (`ADR-0029`–`ADR-0068`)                                         |
| **Quality** | Reliability, Benchmarks & Handover (URE-0001–14) | 🔄 13/14 | Dynamic mesh/terrain/physics/lifecycle fixes (`ADR-0069`–`ADR-0074`), clean CI checks, 120-body CPU & 40-run startup profiling; `URE-0009` awaits mobile & 2nd GPU hardware |

---

## Documentation and ADR Index

- [Seven Graphics roadmap and handover](./docs/graphics/README.md) · [GGX numerical contract](./docs/graphics/G001-ggx.md) · [ADR-0081 proposal](./docs/adr/0081-graphics-contracts.md)
- [URE-PLAN-001 Long-term design, development and maintenance plan](./docs/architecture/URE-PLAN-001.md) · [Developer and AI agent workflow](./docs/development/agent-iteration.md) · [Current task queue](./docs/development/engine-tasks.json)
- **Capability Gap & WebGPU Roadmap (Long-Term Memory)**: [URE-MEMO-001](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md) · [WebGPU Parity Progress](./docs/architecture/webgpu-progress.md)
- **AI-Native Engineering Constitution & Invariants**: [AGENTS.md](./AGENTS.md)
- **Master Technical Architecture Specification**: [docs/architecture/URE-TD-001.md](./docs/architecture/URE-TD-001.md)
- **Recent Verification & Performance Reports**: [URE-0005 CPU Baseline](./docs/development/ure-0005-cpu.md) · [URE-0011 Safe Area](./docs/development/ure-0011-safe-area.md) · [URE-0012 Physics 120-Body Workload](./docs/development/ure-0012-physics-workload.md) · [URE-0013 First-Frame Profiling](./docs/development/ure-0013-first-frame.md) · [URE-0014 Handover Replay](./docs/development/ure-0014-handover-replay.md)

<details>
<summary><strong>Architecture Decision Records (ADR-0001 ~ ADR-0074, click to expand core index)</strong></summary>

- [ADR Template](./docs/adr/0000-template.md)
- [ADR-0001: Custom Math Module & Spatial / Matrix Conventions](./docs/adr/0001-math-conventions.md)
- [ADR-0002: Monorepo Layout, Package Naming & Dependency Rules](./docs/adr/0002-monorepo-conventions.md)
- [ADR-0003: High-Performance, Responsive, Loosely Coupled & AI-Native Architecture](./docs/adr/0003-ai-native-low-coupling-and-responsive-architecture.md)
- [ADR-0004: M1 Flat Dependency DAG, Render Backend Boundaries & Phased Strategy](./docs/adr/0004-m1-rendering-and-subsystem-boundaries.md)
- [ADR-0005: Custom Loosely Coupled Physics Engine `@ure/physics` & Pluggable Pipeline](./docs/adr/0005-physics-architecture-and-pluggable-pipeline.md)
- [ADR-0006: M2 PBR Materials, Point Lights, Directional PCF Shadows & Post-Processing](./docs/adr/0006-m2-pbr-shadows-and-postprocess-architecture.md)
- [ADR-0007: Custom Skeletal Animation System `@ure/animation` & Dual Skinning Pipeline](./docs/adr/0007-animation-architecture-and-skinning-pipeline.md)
- [ADR-0008: Universal Chunked Terrain `@ure/terrain` & Procedural Atmospheric Sky](./docs/adr/0008-terrain-and-sky-environment-architecture.md)
- [ADR-0009: Loosely Coupled Particles `@ure/particles`, GPU Instancing, Transform Feedback & Bloom/FXAA](./docs/adr/0009-particles-instancing-and-advanced-postprocess.md)
- [ADR-0010: M6 Asset Pipeline (KTX2/glTF), Debug Visualization, Profiling & Spatial Audio](./docs/adr/0010-asset-pipeline-ktx2-debug-profiling-and-audio.md)
- [ADR-0011: M7 WebGPU Backend Prototype, Worker Compute Pipeline & Mobile Adaptive Optimization](./docs/adr/0011-m7-webgpu-backend-worker-compute-and-mobile-optimization.md)
- [ADR-0012: Sparse-Set ECS `@ure/ecs`, Terrain Heightfield Colliders & Collision/Trigger Events](./docs/adr/0012-ecs-architecture-heightfield-collider-and-collision-events.md)
- [ADR-0013: Animation FSM, Terrain Viewshed, Incremental Dynamic Textures & World Overlay Masks](./docs/adr/0013-animation-fsm-terrain-los-and-world-overlay-mask.md)
- [ADR-0014: Scene Background Snapshots, Sampleable Depth & Universal Lens Optical Refraction](./docs/adr/0014-scene-snapshot-and-optical-refraction-pipeline.md)
- [ADR-0015: Singularity Gravitational Field, Particle Force Sampling & Screen-Space Optical Distortion](./docs/adr/0015-singularity-field-and-screen-space-distortion-pipeline.md)
- [ADR-0016: Depth-Aware Optical Surfaces (Planar Refraction / Shield Bubbles), Multi-Mode Distortion & Soft Particles](./docs/adr/0016-planar-refraction-shields-heatwaves-and-soft-particles.md)
- [ADR-0017: Universal Fluid & Water Rendering System (`@ure/water`, Gerstner Waves, Caustics, Foam, Shore Interaction & Underwater View)](./docs/adr/0017-fluid-and-water-rendering-system.md)
- [ADR-0018: Hi-Z Min-Depth Pyramid & Temporally Stabilized Screen-Space Reflections (SSR)](./docs/adr/0018-hiz-temporal-screen-space-reflections.md)
- [ADR-0019: Unified Screen-Space Data Pipeline, Lightweight RenderGraph, Transparent Sorting & Hardware GPU Pass Profiling (Phase 1)](./docs/adr/0019-screen-space-data-pipeline-render-graph-and-gpu-profiling.md)
- [ADR-0020: Cascaded Shadow Maps (2×2 Atlas CSM), Contact Shadows, Volumetric Fog & Depth-Projected Box Decals (Phase 2)](./docs/adr/0020-csm-contact-shadows-volumetric-fog-and-decals.md)
- [ADR-0021: Temporal Anti-Aliasing (TAA / Motion Vectors / CAS), L2 SH Light Probe GI & Cinematic HDR PostFX (Phase 3)](./docs/adr/0021-taa-motion-vectors-light-probes-sh-and-cinematic-postfx.md)
- [ADR-0022: Composable VFX Subsystem (`@ure/vfx`), Surface FX (SSS / Dissolve / Hologram), Portals & Volumetric Sky Clouds (Phase 4)](./docs/adr/0022-composable-vfx-subsystem-sss-dissolve-hologram-portals-and-clouds.md)
- [ADR-0023: Natural World Dynamics (`@ure/dynamics`), PBD Cloth, GPU-Instanced Interactive Grass & Wind Trees (Phase 5)](./docs/adr/0023-natural-world-dynamics-grass-cloth-and-wind-trees.md)
- [ADR-0024: Next-Gen Stylized Particles (Dual-Blend Erosion / Velocity Stretch / Curl Noise), HDR Ribbons & Elemental VFX (Phase 6)](./docs/adr/0024-nextgen-particles-ribbons-and-elemental-vfx.md)
- [ADR-0025: 4-Layer Height-Blended Terrain Splat, Triplanar Cliffs, Stylized PBR Materials & Half-Res Bilateral GTAO (Phase 7)](./docs/adr/0025-dota2-terrain-splat-stylized-materials-and-gtao.md)
- [ADR-0026: 32 Dynamic Point/Spot Lights UBO, Dual 3D LUT Day/Night Grading & Generic GPU Instanced Meshes (Phase 8)](./docs/adr/0026-dynamic-lights-ubo-lut-daynight-and-instanced-meshes.md)
- [ADR-0027: Zero-GC Navigation (`@ure/nav`: A* / FlowField / RVO), World-Space Combat HUD & Web Audio Spatial Backend (Phase 9)](./docs/adr/0027-navigation-world-hud-and-web-audio-backend.md)
- [ADR-0028: Reusable MOBA / RTS Semantic Input & Tactical Interaction Framework](./docs/adr/0028-moba-tactical-input-and-interaction-framework.md)
- `ADR-0029` ~ `ADR-0068`: Dual-Backend WebGPU Parity, Device Recovery & Optional GPU Pass Timing (see [docs/adr/](./docs/adr/) and [AGENTS.md](./AGENTS.md))
- [ADR-0069: Dynamic Mesh Recovery](./docs/adr/0069-mesh-recovery.md) · [ADR-0070: Terrain Edit Invalidation](./docs/adr/0070-terrain-edit-invalidation.md) · [ADR-0071: Terrain Submissions](./docs/adr/0071-terrain-submissions.md) · [ADR-0072: Sphere-Box Sweep](./docs/adr/0072-sphere-box-sweep.md) · [ADR-0073: Spatial Hash Storage](./docs/adr/0073-spatial-hash-storage.md) · [ADR-0074: Disposal During Initialization](./docs/adr/0074-disposal-during-initialization.md)

</details>

<details>
<summary><strong>Public Module API References (22 guides, click to expand)</strong></summary>

- [`@ure/math` API Reference](./docs/api/math.md)
- [`@ure/core` API Reference](./docs/api/core.md)
- [M1 Rendering & Subsystems API Overview](./docs/api/m1-systems.md)
- [M2 PBR, Lighting, Shadows & Post-Processing API](./docs/api/m2-materials-lighting.md)
- [M3 Terrain & Atmospheric Sky API](./docs/api/terrain-sky.md)
- [`@ure/physics` API Reference](./docs/api/physics.md)
- [`@ure/animation` API Reference](./docs/api/animation.md)
- [M5 Particles, Bloom & FXAA API](./docs/api/particles-postprocess.md)
- [M6 Asset Pipeline, Debug Profiling & Spatial Audio API](./docs/api/m6-assets-debug-audio.md)
- [M7 WebGPU Prototype, Worker Pool & Adaptive Optimization API](./docs/api/m7-optimization-webgpu-worker.md)
- [`@ure/ecs`, Heightfield & Trigger Events API](./docs/api/ecs-heightfield-triggers.md)
- [Elevation Viewshed, Animation FSM & World Overlay API](./docs/api/elevation-vision-fsm.md)
- [Scene Snapshot & Optical Refraction API](./docs/api/optical-refraction.md)
- [Gravitational Singularity & Screen-Space Distortion API](./docs/api/gravitational-distortion.md)
- [Depth-Aware Optical Surfaces & Soft Particles API](./docs/api/optical-surfaces-and-soft-particles.md)
- [`@ure/water` Fluid & Water Rendering System API](./docs/api/fluid-water-system.md)
- [Hi-Z Temporal Screen-Space Reflections (SSR) API](./docs/api/screen-space-reflections.md)
- [Unified Render Infrastructure & GPU Profiling API (Phase 1)](./docs/api/render-infrastructure-and-gpu-profiling.md)
- [CSM, Contact Shadows, Volumetric Fog & Box Decals API (Phase 2)](./docs/api/csm-volumetric-and-decals.md)
- [L2 SH Light Probe GI, TAA & Cinematic PostFX API (Phase 3)](./docs/api/taa-gi-and-cinematic-postfx.md)
- [Composable VFX (`@ure/vfx`), Surface FX, Portals & Volumetric Sky Clouds API (Phase 4)](./docs/api/vfx-and-advanced-materials.md)
- [Natural World Dynamics (`@ure/dynamics`): Wind, PBD Cloth, GPU Grass & Wind Trees API (Phase 5)](./docs/api/natural-world-dynamics.md)

</details>

<details>
<summary><strong>Performance Micro-Benchmark Baselines (8 reports, click to expand)</strong></summary>

- [M0 Core & Math Performance Baseline](./docs/performance/m0-baseline.md)
- [`@ure/physics` Performance Baseline](./docs/performance/physics-baseline.md)
- [`@ure/animation` Performance Baseline](./docs/performance/animation-baseline.md)
- [`@ure/terrain` Performance Baseline](./docs/performance/terrain-baseline.md)
- [Viewshed Visibility Performance Baseline](./docs/performance/viewshed-baseline.md)
- [`@ure/particles` Performance Baseline](./docs/performance/particles-baseline.md)
- [`@ure/ecs` & `HeightfieldCollider` Performance Baseline](./docs/performance/ecs-heightfield-baseline.md)
- [M7 Stress Test & Mobile Optimization Baseline](./docs/performance/m7-stress-baseline.md)

</details>

---

## Development Guidelines and Contributing

Before submitting changes, all contributors and AI Coding Agents must review [AGENTS.md](./AGENTS.md) and [URE-TD-001.md](./docs/architecture/URE-TD-001.md):

1. **Non-Negotiable Architectural Invariants**: Right-handed Y-Up coordinate system, column-major `Float32Array` matrices, zero global mutable singletons, TypeScript Strict Mode (no `any` or `@ts-ignore`), and zero cross-package deep imports.
2. **Contract-First & ADR Governance**: Preserve public contracts and passing `*.contract.test.ts` suites when refactoring or swapping subsystem internals; any change to core module boundaries, public APIs, or rendering/physics/backend contracts requires a corresponding `docs/adr/NNNN-*.md`.
3. **Pre-Commit Verification Gate**: Every commit must pass the full automated check suite:

```bash
pnpm format           # Format codebase with Prettier
pnpm verify           # check:arch (0 errors) + typecheck + lint + format:check + vitest
pnpm bench            # Compare hot-path changes against performance baselines
```

---

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).

---

<div align="center">
  <sub>Built with craft from scratch in TypeScript · WebGL2 / WebGPU · <strong>Seven-Engine (URE)</strong></sub>
</div>
