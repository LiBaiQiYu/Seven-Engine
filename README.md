<!--
  README Iteration Layout (3-Zone Cadence Architecture):
  - ZONE 1 (High-Frequency · update every phase): Live Baseline table, Rolling Recent Iterations (keep latest 4), Epoch Roadmap row.
  - ZONE 2 (Low-Frequency · update on architecture shifts): AI Ready pillars, Showcase gallery, Quick Start, Core Capabilities, DAG & Package Map.
  - ZONE 3 (Append-Only / Link-Out · zero bloat): Interactive Demos table, Verification commands, Categorized Doc & ADR Range Hub.
  Never scatter fast-moving counts (tests / ADRs / bundle bytes) across Zone 2 prose; keep them exclusively in Zone 1.
-->

<div align="center">

<img src="./docs/assets/branding/seven-engine-logo.jpg" width="132" alt="Seven-Engine Logo" />

# Seven-Engine (URE)

**Universal Realtime Engine — AI-Ready, Zero-Runtime-Dependency 3D / 2.5D / 2D Realtime Engine & Standalone Graphics Core**

Built from scratch in **TypeScript Strict Mode** with a dual-backend architecture (**WebGL2** default + **WebGPU** opt-in, startup fallback, runtime device-loss recovery, and optional GPU timestamp queries). Seven-Engine combines a **23.2 KB gzip** standalone graphics core (`40.9 KB` WebGL2 single-file CDN in `@seven-engine/graphics@0.1.0-alpha`) with a modular **22-package** game engine governed by machine-readable contracts, deterministic headless tests, and automated architecture gates.

[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=flat-square)](./LICENSE)
[![Live Site](https://img.shields.io/badge/Live_Site-ure--engine.pages.dev-0EA5E9?style=flat-square)](https://ure-engine.pages.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x_Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.base.json)
[![Graphics](https://img.shields.io/badge/Graphics-WebGL2_%7C_WebGPU-06B6D4?style=flat-square&logo=webgl&logoColor=white)](./packages/renderer-webgl2)
[![Runtime Deps](https://img.shields.io/badge/Runtime_Deps-Zero_External-10B981?style=flat-square)](./package.json)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.0.0-339933?style=flat-square&logo=node.js&logoColor=white)](./package.json)

<p>
  <strong>English</strong> ·
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="https://ure-engine.pages.dev">Official Website</a>
</p>

<p>
  <a href="#live-baseline--progress">Live Baseline</a> ·
  <a href="#ai-ready-engineering">AI Ready</a> ·
  <a href="#visual-showcase">Showcase</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#architecture--packages">Architecture</a> ·
  <a href="#demos--verification">Demos & Gates</a> ·
  <a href="#documentation-hub">Docs & ADRs</a>
</p>

<br />

<img src="./docs/assets/branding/seven-engine-ai-ready-poster.jpg" width="100%" alt="Seven-Engine (URE) — AI-Ready Modular Dual-Backend Realtime Engine" />

</div>

---

<!-- ==================== ZONE 1: LIVE SNAPSHOT & ROADMAP (UPDATE EVERY PHASE) ==================== -->

## Live Baseline & Progress

> Single source of truth for current verified metrics. Full handover log: [`docs/graphics/HANDOFF.md`](./docs/graphics/HANDOFF.md) · Machine-readable queue: [`docs/development/engine-tasks.json`](./docs/development/engine-tasks.json).

### Current Snapshot

| Dimension                   | Verified Baseline                                                                                                                           | Source / Gate                                                                                                            |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------- |
| **Active Stage**            | `URE-0040–0044` & `ADR-0144–0149` done · Seven World Living Singularity V9 · `@seven-engine/graphics@0.1.0-alpha` ready for npm 2FA publish | [`CHANGELOG.md`](./CHANGELOG.md) · [`ADR-0149`](./docs/adr/0149-refraction-shader-extensions.md)                         |
| **Monorepo Scope**          | `22` internal `@ure/*` packages · `17` tiered app/portal targets · `0` external runtime deps                                                | [`app-tiers.json`](./docs/development/app-tiers.json) · [`tools/check-architecture.mjs`](./tools/check-architecture.mjs) |
| **Core Graphics Footprint** | `40.9 KB` WebGL2 · `44.6 KB` WebGPU · `79.0 KB` dual-backend CDN (gzip-9) · `781.8 KB` npm tarball (`202` `.d.ts`)                          | [`URE-0040`](./docs/graphics/URE-0040-alpha-release.md) · [`P11`](./docs/graphics/P11-standalone-graphics-sdk.md)        |
| **GPU Parity & Perf**       | `0/255` dual-backend diff · `64.3×` Compute IBL · `4.0×` BC7 · `60 FPS` half-res Sun · CI SwiftShader smoke                                 | [`device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md)                                              |
| **Automated Verification**  | `245` Vitest suites (`785` tests) · `60/60` graphics contracts · `10/10` compat · clean-room `check:graphics-pack` · `0` errors             | `pnpm verify` · `pnpm check:compat` · `pnpm check:graphics-pack`                                                         |
| **Governance Archive**      | `149` ADRs (`Proposed = 0`, `INDEX.md`) · `24` API docs (incl. 5-min quickstart) · `44` tasks (`43` done / `1` blocked / `0` ready)         | [`docs/adr/INDEX.md`](./docs/adr/INDEX.md) · [`docs/api/graphics-quickstart.md`](./docs/api/graphics-quickstart.md)      |

### Recent Iterations (Rolling Latest 4)

- **Perf, Optical Refraction & Seven World V9 (`ADR-0144`–`0149`)** — Landed full-pass async prewarm (`ADR-0144`), `RenderQueue` sorting & cascade shadow culling (`ADR-0145`), WebGPU single-encoder & dynamic uniform ring (`ADR-0146`), WebGL2 `SceneBlock` UBO & texture cache (`ADR-0147`), zero-alloc polar viewshed & audio fast paths (`ADR-0148`), and dual-backend optical refraction shader extensions (`ADR-0149`); upgraded Seven World with center bridge, river runes, RTS box selection, Dota 2/LoL keybinds, Enigma Q/W/E/R/D VFX, and **Living Singularity V9** world-space volumetric wave fluid (`36×48×36` anisotropic sheets, 8 hierarchical chains, grounded surges, Schwarzschild lensing).
- **Seven World M5 Balance & Symmetry (`URE-0044`)** — Zero `packages/@ure/*` changes (ADR-0140). Fixed `hero_enchanter` self-double-dip (`27–0` non-mirror → `64.4%` dec), 4-tick `aiReverseOrder` phase bias (`enemyTeam` `+1.3` kills/match), shared tower `heroAggro`, `isPlayer && !isAi` navigation, and alternating wave spawns; 60-match pool converged to `Blue 21 | Red 23 | Timeouts 16` (`47.7%`, `20×900` & `s2` both `50.0%`), all 7 heroes `35.3%–65.9%` dec (`hero_controller` `43.8%` / `36.1%` 60-match).
- **Core/Full Boundary & P4 Shader Parity (`URE-0043` / [`ADR-0143`](./docs/adr/0143-core-full-boundary-and-p4-shader-parity.md))** — Superseded `ADR-0081` (`Proposed = 0`), added zero-Core-bloat `coreMaterialToMaterialOptions` / `promoteCoreMaterial`, recorded `naga-cli 31.0.1` pilot (`17.16 ms`, gzip `+61.6%`), and landed `auditShaderExtension` + WebGL2 `UNLIT_FRAGMENT_SHADER` `v_localY` fix (9 production extensions pass with 0 errors).
- **`@ure/renderer-core` Subpath Split & Quarantine (`URE-0042` / [`ADR-0142`](./docs/adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md))** — Split into 6 declared subpaths (`contract`/`material`/`pipeline`/`session`/`procedural`/`experimental`), added `MaterialExtensionToken<T>` / `SkyConfig.extensions`, quarantined `feather` & `sky-backdrops` to `/experimental` (zero `.d.ts` leak in packed tarball), and migrated all packages, tools, tests, and 16 Vite configs.

### Epoch Roadmap

| Epoch                                         | Scope                                                                                         | Status   | Reference                                                                                                                                                           |
| :-------------------------------------------- | :-------------------------------------------------------------------------------------------- | :------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M0–M7**                                     | Core math/ECS/physics/animation/terrain/particles/assets/audio/WebGPU base                    | ✅ Done  | [`URE-TD-001`](./docs/architecture/URE-TD-001.md)                                                                                                                   |
| **VFX 1–3 & Phase 1–9**                       | RenderGraph, CSM, GTAO, SSR, TAA, GI, Water, Dynamics, VFX, Nav, MOBA HUD                     | ✅ Done  | [`ADR-0012`–`ADR-0028`](./docs/adr/INDEX.md)                                                                                                                        |
| **WebGPU Parity (R1–R40)**                    | Dual-backend feature parity, startup fallback, device recovery, GPU timing                    | ✅ Done  | [`webgpu-progress.md`](./docs/architecture/webgpu-progress.md)                                                                                                      |
| **Quality (`URE-0001–14`)**                   | Lifecycle/recovery hardening, 120-body CPU & first-frame baselines                            | 🔄 13/14 | [`URE-0014`](./docs/development/ure-0014-handover-replay.md) (`URE-0009` awaits mobile + 2nd GPU)                                                                   |
| **Seven Graphics (`P0–P11`)**                 | G001–G010 contracts, Lab, P4–P7 core/IBL, P8–P10 Compute/BC7, P11 `@ure/graphics` SDK         | ✅ Done  | [`docs/graphics/README.md`](./docs/graphics/README.md) · [`P11`](./docs/graphics/P11-standalone-graphics-sdk.md)                                                    |
| **Governance & Alpha (`ADR-0140`–`0141`)**    | Tier 0 convergence, 100% green CI baseline, `@seven-engine/graphics@0.1.0-alpha` (`URE-0040`) | ✅ Done  | [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md) · [`URE-0040`](./docs/graphics/URE-0040-alpha-release.md)                                         |
| **Tier 1–2 & M5 (`URE-0041`–`0044`)**         | CI SwiftShader smoke, `renderer-core` 6 subpaths, Core/Full & shader parity, Seven World M5   | ✅ Done  | [`ADR-0142`](./docs/adr/0142-renderer-core-subpath-boundaries-and-example-quarantine.md) · [`ADR-0143`](./docs/adr/0143-core-full-boundary-and-p4-shader-parity.md) |
| **Perf, Refraction & V9 (`ADR-0144`–`0149`)** | Prewarm, RenderQueue, single-encoder/UBO, zero-alloc viewshed/audio, refraction & Enigma V9   | ✅ Done  | [`ADR-0144`](./docs/adr/0144-complete-async-pipeline-prewarm.md)–[`ADR-0149`](./docs/adr/0149-refraction-shader-extensions.md)                                      |
| **Next · Publish & Device Matrix**            | npm 2FA publish (`@seven-engine/graphics@0.1.0-alpha`), `URE-0009` physical mobile + 2nd GPU  | 🔄 Next  | [`engine-tasks.json`](./docs/development/engine-tasks.json) · [`device-coverage-matrix.md`](./docs/development/device-coverage-matrix.md)                           |

---

<!-- ==================== ZONE 2: STABLE CORE (LOW-FREQUENCY ARCHITECTURE) ==================== -->

## AI-Ready Engineering

Seven-Engine treats **AI-Ready** as a first-class engineering invariant so both human engineers and AI coding agents can reason about, modify, and verify subsystems with bounded context and zero guesswork:

| Pillar                        | Design Invariant                                                                                                                 | Machine-Checked Gate                                                 |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| **Bounded Context & DAG**     | Single-responsibility files, flat package layout, typed `ModuleToken<T>` DI, and a strict unidirectional 22-package DAG.         | `pnpm check:arch` (blocks cycles, deep imports, and oversized files) |
| **Contract-First Subsystems** | Physics, render backends, audio, terrain, and math formulas expose black-box contracts so internals can be swapped safely.       | `pnpm test` · `pnpm check:graphics` · `pnpm check:compat`            |
| **Headless Determinism**      | Zero global mutable singletons; injectable `Clock`, `SeededRandom`, and `ManualFrameDriver` enable 100% deterministic Node runs. | `tests/integration/engine-isolation.test.ts`                         |
| **Machine-Readable Memory**   | Structured task queue (`engine-tasks.json`), handover logs, long-term capability memos, and ADRs codify every decision.          | `pnpm check:plan` · `node tools/engine-plan.mjs --next`              |
| **Zero-Context Handover**     | A fresh session can reproduce archived faults, verify fixes, and rebuild all apps in an isolated temp copy.                      | `pnpm check:clean` · `pnpm test:p7-hdr-ibl --replay ...`             |

---

## Visual Showcase

> Unretouched realtime screenshots rendered natively by Seven-Engine. Interactive demos are live at **[ure-engine.pages.dev](https://ure-engine.pages.dev)**.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/atmosphere-sanctuary.png" alt="Sunlit Sanctuary: 3-Cascade CSM, Volumetric God Rays & Decals" width="100%" />
      <br />
      <strong>3-Cascade CSM × Volumetric God Rays × Box Decals</strong><br />
      <sub>2×2 Atlas CSM · Shadow-coupled light shafts · Local fog · Depth-projected decals</sub><br />
      <code>pnpm demo:atmosphere</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/gi-taa-gallery.png" alt="Cornell GI & TAA Gallery" width="100%" />
      <br />
      <strong>108-Probe L2 SH GI × 16× Halton TAA + CAS × Bokeh DOF</strong><br />
      <sub>Dynamic SH rebake · Motion vectors & history clamp · Vogel-disk HDR DOF</sub><br />
      <code>pnpm demo:gi</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/vfx-foundry.png" alt="VFX Foundry" width="100%" />
      <br />
      <strong>Composable <code>@ure/vfx</code> × SSS × 3D Dissolve × Volumetric Clouds</strong><br />
      <sub>Arcane portal · HDR lightning ribbons · Curl-noise fire/ice · Ray-marched clouds</sub><br />
      <code>pnpm demo:vfx</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/nature-wind-meadow.png" alt="Wind & Meadow Sanctuary" width="100%" />
      <br />
      <strong>20k GPU Grass (1 DC) × PBD Cloth × 3-Tier Wind Trees</strong><br />
      <sub>Unified <code>@ure/dynamics</code> wind field · Zero-GC PBD cloth · Character grass bend</sub><br />
      <code>pnpm demo:nature</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-combat-hud.png" alt="Elevation Arena Combat HUD & Polar Viewshed" width="100%" />
      <br />
      <strong>MOBA Arena × Polar Forest Viewshed × <code>@ure/nav</code> × Combat HUD</strong><br />
      <sub>4-layer terrain splat · Binary-search POM · Bilateral GTAO · A*/FlowField/RVO · WebAudio</sub><br />
      <code>pnpm demo:arena</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/elevation-arena-blackhole.png" alt="Relativistic Black Hole & Gravitational Lensing" width="100%" />
      <br />
      <strong>Schwarzschild Black Hole × Gravitational Lensing</strong><br />
      <sub>Geodesic light bending · Photon ring · Doppler accretion disk · Singularity force field</sub><br />
      <code>pnpm demo:arena</code>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/ssr-showcase.png" alt="Hi-Z Temporal SSR Showcase" width="100%" />
      <br />
      <strong>Hi-Z Temporal SSR × Conservative Min-Depth Pyramid</strong><br />
      <sub>Roughness-gradient reflections · Wet puddles · 4-Mip Hi-Z diagnostics</sub><br />
      <code>pnpm demo:ssr</code>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/fluid-ocean-coastal.png" alt="Fluid Ocean Gerstner Waves & Underwater Snell Window" width="100%" />
      <br />
      <strong>4-Wave Gerstner Ocean × Caustics × Underwater Snell Window</strong><br />
      <sub>CPU/GPU matched buoyancy · 5-tier shallow-water ripples · Beer-Lambert absorption</sub><br />
      <code>pnpm demo:fluid</code>
    </td>
  </tr>
</table>

---

## Quick Start

### Prerequisites & Verification

Requires **Node.js `>= 22.0.0`**, **pnpm `>= 10.0.0`**, and a WebGL2/WebGPU-capable browser.

```bash
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine
pnpm install

pnpm verify        # check:arch + check:graphics + typecheck + lint + format:check + vitest
pnpm check:plan    # validate task queue integrity and handover consistency
pnpm check:clean   # isolated temp-dir frozen install, compatibility, and all-app build
```

### Path A: Standalone Graphics Core (`23.2 KB` gzip, Zero `Engine` Overhead)

Use `createCoreGraphicsSession` when you want a lightweight, tree-shakeable dual-backend PBR renderer with automatic WebGPU → WebGL2 fallback and device-loss recovery (`ADR-0090` / `ADR-0091`):

```ts
import { createCoreGraphicsSession } from '@ure/renderer-core';
import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';

const session = await createCoreGraphicsSession({
  canvas,
  candidates: [webgpuCoreBackendCandidate(), webgl2CoreBackendCandidate()],
});

session.render(scene, camera);
session.dispose();
```

### Path B: Full Modular Engine (`Engine` + Typed `ModuleToken<T>` DI)

Compose only the subsystems your game or simulation needs:

```ts
import { Engine, LogLevel, ScheduledFrameDriver } from '@ure/core';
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
  .registerModule(new RendererModule());

await engine.start();
```

---

## Core Capabilities

- **Dual-Backend Rendering & Seven Graphics Core (`@ure/renderer-core`, `@ure/renderer-webgl2`, `@ure/renderer-webgpu`)**: Parallel **Core Profile** (lightweight PBR, HDR `.hdr` cubemap multi-scattering IBL, shadows, instancing) and **Full Profile** (RenderGraph, 2×2 CSM, Contact Shadows, GTAO, Hi-Z Temporal SSR, 16× Halton TAA + CAS, 3D L2 SH GI, 32-light UBO, Dual 3D LUTs, Bokeh DOF, Volumetric Fog & Clouds, Box Decals, Optical Refraction & Relativistic Black Hole).
- **Natural World & Fluid Simulation (`@ure/terrain`, `@ure/water`, `@ure/dynamics`, `@ure/vfx`, `@ure/particles`)**: Chunked LOD terrain with 4-layer height-blended splat, triplanar cliffs, binary-search POM, and 2.5D polar forest Viewshed; 4-wave Gerstner water with buoyancy, caustics, and shallow-water ripples; unified wind field, zero-GC PBD cloth, 20k GPU grass, 3-tier wind trees; composable multi-track VFX and SoA elemental particles.
- **Simulation, Navigation & Audio (`@ure/ecs`, `@ure/physics`, `@ure/nav`, `@ure/animation`, `@ure/assets`, `@ure/audio`)**: Sparse-set ECS; pluggable fixed-step rigid-body physics with zero-allocation Spatial Hash, sphere-box sweep, heightfield colliders, and singularity fields; zero-GC A*/FlowField/RVO navigation; dual CPU/GPU skeletal skinning + FSM; glTF/GLB/KTX2/`.hdr` asset cache; HRTF `WebAudioBackend` with headless mock parity.
- **Responsive & Resilient by Default**: `ViewportMetrics` (logical size, clamped DPR, safe area, orientation), 4-tier `QualityProfile`, WebGL context-loss & WebGPU device-loss recovery, and zero-allocation hot paths.

---

## Architecture & Packages

All **22** `@ure/*` packages follow a strict unidirectional dependency DAG enforced by [`tools/check-architecture.mjs`](./tools/check-architecture.mjs). Cross-package deep imports are forbidden.

```mermaid
flowchart TB
  subgraph L5["Layer 5 · Applications, Labs & Official Site"]
    APPS["apps/the-seven-world · playground · 10 examples (incl. studio-compare Lab & sun) · site/"]
    GSDK["@ure/graphics (Standalone JS/TS SDK · 5 single-file bundles)"]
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
    GL2["@ure/renderer-webgl2 (Core + Full)"]
    WGPU["@ure/renderer-webgpu (Core + Full)"]
  end

  subgraph L3["Layer 3 · Core Foundation (Zero External Runtime Deps)"]
    direction LR
    CORE["@ure/core"]
    GEO["@ure/geometry"]
    MATH["@ure/math"]
  end

  APPS --> SIM & PHYS & WORLD & RCORE & VFX & GL2 & WGPU
  GSDK --> CORE & MATH & GEO & RCORE & GL2 & WGPU
  SIM & PHYS --> CORE & MATH
  WORLD --> CORE & MATH & GEO
  RCORE --> CORE & MATH & GEO
  VFX --> CORE & MATH & GEO & RCORE
  GL2 & WGPU --> CORE & RCORE
  GEO --> MATH
```

<details>
<summary><strong>22-Package Monorepo Map (click to expand)</strong></summary>

| Package                | Path                                                     | Allowed Internal Deps                                                                      | Responsibility                                                                               |
| :--------------------- | :------------------------------------------------------- | :----------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| `@ure/math`            | [`packages/math`](./packages/math)                       | `[]`                                                                                       | RHS Y-Up column-major matrices, quaternions, rays, frustums, color math                      |
| `@ure/core`            | [`packages/core`](./packages/core)                       | `[]`                                                                                       | `Engine` lifecycle, `ModuleToken<T>` DI, clock, `EventBus`, pools, worker pool               |
| `@ure/geometry`        | [`packages/geometry`](./packages/geometry)               | `@ure/math`                                                                                | Backend-agnostic mesh data, vertex layouts, procedural primitives, bounds                    |
| `@ure/ecs`             | [`packages/ecs`](./packages/ecs)                         | `@ure/math`, `@ure/core`                                                                   | Contiguous sparse-set ECS (`Entity`, `Component`, `Query`, `System`)                         |
| `@ure/scene`           | [`packages/scene`](./packages/scene)                     | `@ure/math`, `@ure/core`                                                                   | Scene hierarchy, world transform propagation, visibility, local bounds                       |
| `@ure/camera`          | [`packages/camera`](./packages/camera)                   | `@ure/math`, `@ure/core`                                                                   | Perspective/orthographic cameras, frustum extraction, ray picking, controllers               |
| `@ure/input`           | [`packages/input`](./packages/input)                     | `@ure/math`, `@ure/core`                                                                   | Unified keyboard/mouse/touch snapshots & MOBA/RTS tactical input routing                     |
| `@ure/physics`         | [`packages/physics`](./packages/physics)                 | `@ure/math`, `@ure/core`                                                                   | Pluggable broadphase/narrowphase/solver, heightfield colliders, triggers, force fields       |
| `@ure/nav`             | [`packages/nav`](./packages/nav)                         | `@ure/math`, `@ure/core`                                                                   | Zero-GC navgrid, A* + line-of-sight smoothing, FlowField, RVO crowd avoidance                |
| `@ure/animation`       | [`packages/animation`](./packages/animation)             | `@ure/math`, `@ure/core`                                                                   | Skeletons, CPU/GPU skinning, CrossFade blending, planar 2-bone IK, animation FSM             |
| `@ure/terrain`         | [`packages/terrain`](./packages/terrain)                 | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | Heightmap queries, chunked LOD, edit invalidation, 2.5D polar Viewshed                       |
| `@ure/water`           | [`packages/water`](./packages/water)                     | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | 4-wave Gerstner spectrum, buoyancy, 5-tier ripple field, shoreline baking                    |
| `@ure/dynamics`        | [`packages/dynamics`](./packages/dynamics)               | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | Unified wind field, zero-GC PBD cloth, 20k GPU grass scatter, 3-tier wind trees              |
| `@ure/particles`       | [`packages/particles`](./packages/particles)             | `@ure/math`, `@ure/core`                                                                   | Zero-GC SoA particles, curl noise, velocity stretch, dual-blend erosion, HDR ribbons         |
| `@ure/audio`           | [`packages/audio`](./packages/audio)                     | `@ure/math`, `@ure/core`                                                                   | Pluggable spatial audio (`WebAudioBackend` HRTF + procedural synth / headless mock)          |
| `@ure/debug`           | [`packages/debug`](./packages/debug)                     | `@ure/math`, `@ure/core`                                                                   | Wireframe/bounds/collider/ray overlays and realtime frame profiler                           |
| `@ure/assets`          | [`packages/assets`](./packages/assets)                   | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | Async ref-counted cache, glTF 2.0/GLB, KTX2, and Radiance `.hdr` (RGBE) parser/encoder       |
| `@ure/renderer-core`   | [`packages/renderer-core`](./packages/renderer-core)     | `@ure/math`, `@ure/core`, `@ure/geometry`                                                  | `CoreRenderer`, `GraphicsSession`, PBR/IBL baker, RenderGraph, materials, 32-light UBO, LUTs |
| `@ure/vfx`             | [`packages/vfx`](./packages/vfx)                         | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/renderer-core`                            | Composable multi-track VFX (portals, beams, shockwaves, elemental recipes)                   |
| `@ure/renderer-webgl2` | [`packages/renderer-webgl2`](./packages/renderer-webgl2) | `@ure/core`, `@ure/renderer-core`                                                          | WebGL2 Core + Full backend (multi-scatter IBL, CSM, GTAO, SSR, TAA, water, context recovery) |
| `@ure/renderer-webgpu` | [`packages/renderer-webgpu`](./packages/renderer-webgpu) | `@ure/core`, `@ure/renderer-core`                                                          | WebGPU Core + Full backend (Compute IBL, BC7/ASTC, half-res particles, device recovery)      |
| `@ure/graphics`        | [`packages/graphics`](./packages/graphics)               | `@ure/math`, `@ure/core`, `@ure/geometry`, `@ure/camera`, `@ure/assets`, `@ure/renderer-*` | Standalone zero-dependency JS/TS graphics SDK with 5 tree-shakeable subpaths & bundles       |

</details>

---

<!-- ==================== ZONE 3: APPEND-ONLY DEMOS & LINK-OUT HUB ==================== -->

## Demos & Verification

All applications default to WebGL2; append `?backend=webgpu` to request WebGPU (with automatic WebGL2 fallback) and `&gpuTiming=1` for hardware pass timing where supported.

### Interactive Applications & Online Previews

| Command                  | Application          | Highlights                                                                                      | Live Preview                                                                       |
| :----------------------- | :------------------- | :---------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| `pnpm game:seven-world`  | **The Seven World**  | MOBA prototype: GLB heroes/minions/buildings, river/waterfall, MOBA input, dual-backend         | [ure-seven-world.pages.dev](https://ure-seven-world.pages.dev)                     |
| `pnpm demo:arena`        | **Elevation Arena**  | 4-layer splat, POM, GTAO, 32-light night LUT, `@ure/nav`, polar Viewshed, black hole, HUD       | [ure-elevation-arena.pages.dev](https://ure-elevation-arena.pages.dev)             |
| `pnpm demo:atmosphere`   | **Sunlit Sanctuary** | 3-cascade CSM, contact shadows, volumetric god rays, local fog, box decals                      | [ure-atmosphere-showcase.pages.dev](https://ure-atmosphere-showcase.pages.dev)     |
| `pnpm demo:gi`           | **Cornell GI & TAA** | 108-probe L2 SH GI (live rebake), 16× Halton TAA + CAS, motion vectors, Bokeh DOF               | [ure-gi-taa-showcase.pages.dev](https://ure-gi-taa-showcase.pages.dev)             |
| `pnpm demo:vfx`          | **VFX Foundry**      | Arcane portal, HDR lightning ribbons, SSS, 3D dissolve, hologram, volumetric sky clouds         | [ure-vfx-showcase.pages.dev](https://ure-vfx-showcase.pages.dev)                   |
| `pnpm demo:sun`          | **Heliosphere Sol**  | 3D magnetic prominence arches, surface-aligned particles, half-res haze, mobile touch 60 FPS    | [ure-vfx-showcase.pages.dev/sun.html](https://ure-vfx-showcase.pages.dev/sun.html) |
| `pnpm demo:nature`       | **Wind & Meadow**    | 20k GPU grass (1 DC), zero-GC PBD cloth, 3-tier dynamic wind trees & shadows                    | [ure-nature-showcase.pages.dev](https://ure-nature-showcase.pages.dev)             |
| `pnpm demo:ssr`          | **SSR Showcase**     | Hi-Z temporal SSR, roughness metal strips, wet puddles, 4-Mip Hi-Z diagnostics                  | [ure-ssr-showcase.pages.dev](https://ure-ssr-showcase.pages.dev)                   |
| `pnpm demo:fluid`        | **Fluid Ocean**      | 4-wave Gerstner ocean, caustics, click ripples, underwater Snell's window                       | [ure-fluid-ocean.pages.dev](https://ure-fluid-ocean.pages.dev)                     |
| `pnpm playground`        | **URE Playground**   | Full-system sandbox + `/dimensions.html` (2D/2.5D/3D) + `/parity.html`                          | [ure-playground.pages.dev](https://ure-playground.pages.dev)                       |
| `pnpm demo:lab`          | **P2 Graphics Lab**  | 4-way sync comparison: CPU Float64 · Three.js r180 · Seven WebGL2 · Seven WebGPU                | Local (`studio-compare`)                                                           |
| `pnpm demo:ride`         | **Pelican Ride**     | Procedural coastal seascape, planar 2-bone IK, paper/pigment synthesis                          | Local (`pelican-ride`)                                                             |
| `pnpm demo:ibl`          | **IBL Probe**        | Analytic IBL reference probe and capability diagnostic panel                                    | Local (`ibl-probe`)                                                                |
| `pnpm demo:feather-bird` | **Feather Bird**     | Procedural 84-bone hummingbird, feather shading, spatial audio, dual-scene reveal, dual-backend | [ure-feather-bird.pages.dev](https://ure-feather-bird.pages.dev)                   |

### Verification & Benchmark Suites

```bash
pnpm verify             # Full PR gate: arch + 60 graphics contracts + typecheck + lint + format + 229 Vitest suites (702 tests)
pnpm check:graphics     # Replay all G001–G010 & P2–P11 numerical/contract tests in Node
pnpm check:graphics-pack # Clean-room tarball install, Node ESM 6 subpaths, and strict tsc (NodeNext & Bundler)
pnpm check:plan         # Verify engine-tasks.json, ADR headers/index, app-tiers.json, and governance checks
pnpm bench              # Vitest performance benchmarks (math, ECS, 120-body physics, viewshed, particles)
pnpm test:p11-graphics-sdk --replay docs/graphics/evidence/P11-graphics-sdk-nvidia.json   # Replay archived GPU evidence
```

---

## Documentation Hub

Instead of duplicating long lists here, README links directly to the canonical indexes:

| Category                   | Canonical Entrypoints                                                                                                                                                                                                                                 |
| :------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AI Collaboration Rules** | [`AGENTS.md`](./AGENTS.md) · [Iteration Manual](./docs/development/agent-iteration.md) · [Task Queue (`engine-tasks.json`)](./docs/development/engine-tasks.json) · [Handoff Log](./docs/development/changelog-handoff.md)                            |
| **Governance & Coverage**  | [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md) · [ADR Index (`INDEX.md`)](./docs/adr/INDEX.md) · [App Tiers (`app-tiers.json`)](./docs/development/app-tiers.json) · [Device Matrix](./docs/development/device-coverage-matrix.md) |
| **Seven Graphics Track**   | [Roadmap & Boundaries](./docs/graphics/README.md) · [Current Handover (`HANDOFF.md`)](./docs/graphics/HANDOFF.md) · [5-Min Quickstart](./docs/api/graphics-quickstart.md) · [`CHANGELOG.md`](./CHANGELOG.md)                                          |
| **Architecture & Plans**   | [`URE-TD-001` Master Spec](./docs/architecture/URE-TD-001.md) · [`URE-PLAN-001`](./docs/architecture/URE-PLAN-001.md) · [`URE-MEMO-001`](./docs/architecture/URE-MEMO-001-gap-analysis-and-webgpu-roadmap.md)                                         |
| **Public API References**  | [`docs/api/`](./docs/api) (24 module & feature guides, incl. [`graphics-quickstart.md`](./docs/api/graphics-quickstart.md))                                                                                                                           |
| **Performance Baselines**  | [`docs/performance/`](./docs/performance) (micro-benchmarks, 120-body CPU archive, first-frame datasets)                                                                                                                                              |

See the auto-generated [`docs/adr/INDEX.md`](./docs/adr/INDEX.md) for the complete lifecycle-tracked list of all `143` ADRs (`Accepted` / `Proposed` / `Deprecated` / `Superseded by ADR-XXXX`).

---

## Contributing & License

Before submitting changes, read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`AGENTS.md`](./AGENTS.md), and confirm `pnpm verify` and `pnpm check:plan` pass with zero errors.

- **Architecture Invariants**: RHS Y-Up, column-major `Float32Array`, zero global singletons, TypeScript Strict Mode (no `any` / `@ts-ignore`), no cross-package deep imports.
- **ADR Governance**: Changes to module boundaries, public contracts, or backend semantics require a new `docs/adr/NNNN-*.md` with a canonical `- **Status:**` header (run `node tools/check-adrs.mjs --write-index`).
- **Upstream Customs**: Do not leak single-app structs into core packages (`@ure/renderer-core`, etc.); see [`ADR-0140`](./docs/adr/0140-governance-convergence-and-tier0.md).

Licensed under the [Apache License, Version 2.0](./LICENSE) (see [`NOTICE`](./NOTICE)).

---

<div align="center">
  <sub>Built from scratch in TypeScript · WebGL2 / WebGPU · <strong>Seven-Engine (URE)</strong></sub>
</div>
