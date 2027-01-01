# Seven World Scene Polish & Performance Report

Date: 2026-12-30  
Scope: `apps/seven-world/` (zero edits inside `packages/@ure/*`, complying with ADR-0140 customs discipline)

## 1. Visual Polish Summary

- **Outdoor Canyon HDR IBL & AgX Tone Mapping** (`apps/seven-world/src/render/canyon-ibl.ts`, `arena-renderer.ts`):
  - Replaced the 32px indoor `createStudioHdr(64, 32)` with a deterministic 128×64 outdoor Rift Gorge sky HDR (`bakeCanyonIbl`, aligned to `(-0.52, 0.78, -0.34)`), eliminating blackened bronze reflections and dark metallic silhouettes.
  - Switched tone mapping from `aces` to `agx` with calibrated Day / Dusk / Moonlight Night curves in `stage2-daynight.ts`, lifting night lane readability while preserving warm sunlight vs cool canyon fill contrast.
- **Architecture & Ground Integration** (`stage2-structures.ts`, `road-edge-details.ts`):
  - Replaced horizontally banded `carved-sanctuary-limestone` on Radiant towers/crystal/nexus with `bastionTex`, upgraded gilded bronze trim (`metallic: 0.76, roughness: 0.34`), and lifted Dire basalt stone (`0x9094a2` + cool sky-biased rim light).
  - Added grounded octagonal seat aprons (`y = -0.02`) on both Radiant and Dire towers plus soft radial AO collar discs (`y + 0.025`).
  - Darkened and softened `sw.p3.puddle` decals (`{ 0.055, 0.072, 0.068 }`, opacity `0.20–0.24`) and crack wear decals (`{ 0.055, 0.06, 0.05 }`, opacity `0.28–0.36`), eliminating milky grey smudges, and added 4 subtle tower/bridge-approach cracks.
- **Foliage, Clouds & Hero/Minion Fusion** (`stage1-biome-props.ts`, `canyon-cloud-system.ts`, `voxel-rig.ts`, `combat-visuals.ts`):
  - Diversified Radiant pine/oak/accent/shrub and Dire crimson/charred canopy `tintHex` palettes.
  - Enhanced canyon cloud sunlit crest vs cool slate trough contrast.
  - Added sky-biased `createStylizedMaterialParams` rim lighting on hero/minion armor, skin, dark cloth, and brushed steel (`roughness: 0.26, metallic: 0.78`), tempered emissive weapons for `agx`, and placed procedural `64×64` Gaussian contact-shadow discs beneath living heroes, minions, and summons.

## 2. Performance & Quality Tier Architecture

- **3-Tier Quality Preset System** (`quality-config.ts`, `app/main.ts`, `ui/m0-hud.ts`):
  - Added `low` / `balanced` / `high` presets controlling DPR cap (`1.0 / 1.5 / 2.0`), CSM atlas resolution (`1024 / 1536 / 2048`), cascades (`2 / 3 / 3`), PCF, screen-space contact shadows, GTAO, refraction pyramid, bloom, decals, plume grass, procedural texture sizes (`rockTexSize: 256 / 256 / 384`, `leafTexSize: 192 / 256 / 256`), and minor-decor shadows.
  - Wired `?quality=` query param, `localStorage` persistence, and a compact HUD toolbar cycle button (`低 / 中 / 高`).
- **Spatial Biome Chunking & Off-Screen Culling** (`spatial-batch-chunker.ts`, `arena-renderer.ts`, `stage1-water.ts`, `tactical-brush-system.ts`, `stage1-foliage.ts`, `stage1-biome-props.ts`, `road-edge-details.ts`, `combat-visuals.ts`):
  - Splits wide cross-lane static instanced batches (`> 16` instances and X-span `>= 76m`) into 3 biome zones (`[-48, 48]`), keeping compact batches unsplit while attaching tight `worldBounds` AABBs to every chunk (`staticChunkCount`: `84` on `balanced`/`high`, `76` on `low`).
  - Tags low 0.7m road curbs and minor decor as `minor-decor` shadows (disabled on `low`/`balanced`, enabled on `high`), keeping tall trees, landmarks, towers, units, and the bridge parapet casting shadows on all tiers.
  - Culls off-screen river simulation/uploads (`|camTargetX| > 74`), drifting leaves/dragonflies (`> 68m`), tactical brush groups (`> 60m`), decals (`> 58m`, zero-GC array), non-player units (`> 66m`), and point lights (`> 56m`).
- **Sliced Async Init & Prewarm Deduplication** (`arena-renderer.ts`):
  - Split `initStage1Async` into 6 `await nextPaint()` stages with live progress updates and deduplicated `staticChunkedBatches` by `(material.id, castShadow, hasEmissive)` before `renderer.prewarm(...)`.

## 3. BEFORE vs AFTER Real-Browser Benchmarks (`1414×800`)

> **Capture Note**: BEFORE `mid_river_day`, `dire_tower_lava`, and `brush_cliff_edge` captured the default `vision` Fog of War overlay (masking `x > -17` outside Radiant spawn sight, which also caused the dark navy band seen on BEFORE screenshots). `radiant_base` was fully sunlit in both runs. All AFTER art captures used `--overlay none` to inspect true lighting, river clarity, Dire stone, lava, decals, and night readability. All 6 runs recorded `0` console errors and `0` WebGPU validation errors.

### Startup Timings

| Run                     |      `initCompleteMs` | Breakdown (`terrain / props / prewarm`) | `totalCreateMs` | `firstNonBlackMs` |
| ----------------------- | --------------------: | --------------------------------------- | --------------: | ----------------: |
| WebGPU BEFORE           |              9,121 ms | 1,807 / 3,761 / 3,536 ms                |       10,081 ms |         11,978 ms |
| WebGPU AFTER `low`      | **6,889 ms (-24.5%)** | 831 / 2,599 / 3,447 ms                  |    **7,926 ms** |      **9,462 ms** |
| WebGPU AFTER `balanced` | **8,207 ms (-10.0%)** | 1,819 / 2,836 / 3,529 ms                |    **9,206 ms** |     **11,120 ms** |
| WebGPU AFTER `high`     |             10,463 ms | 3,081 / 3,720 / 3,648 ms                |       11,466 ms |         13,366 ms |
| WebGL2 BEFORE           |             21,588 ms | 1,805 / 3,732 / 16,030 ms               |       22,107 ms |         47,812 ms |
| WebGL2 AFTER `balanced` | **20,507 ms (-5.0%)** | 1,826 / 2,848 / 15,810 ms               |   **21,099 ms** |     **47,024 ms** |

### WebGPU Per-Viewpoint Metrics (BEFORE vs AFTER `balanced`)

| Viewpoint          | FPS (BEFORE → AFTER) | Median / P95 ms    | Draw Calls (`sh`)       | Triangles                      | Culled    |
| ------------------ | -------------------- | ------------------ | ----------------------- | ------------------------------ | --------- |
| `radiant_base`     | 111.5 → **114.4**    | 8.3/9.6 → 7.9/11.5 | 155 (45) → **143 (36)** | 384,160 → **186,166 (-51.5%)** | 144 → 164 |
| `mid_river_day`    | 121.8 → **126.8**    | 8.3/9.0 → 7.6/10.2 | 141 (21) → **131 (6)**  | 419,322 → **412,876 (-1.5%)**  | 133 → 136 |
| `dire_tower_lava`  | 131.7 → 126.7        | 7.5/8.5 → 7.9/9.4  | 95 (18) → **95 (15)**   | 376,744 → **264,598 (-29.8%)** | 176 → 171 |
| `brush_cliff_edge` | 117.4 → **128.3**    | 8.7/9.5 → 7.7/9.7  | 146 (24) → **138 (12)** | 420,428 → **385,654 (-8.3%)**  | 131 → 133 |
| `mid_river_night`  | 123.1 → **130.4**    | 8.1/9.0 → 7.5/8.7  | 141 (21) → **131 (6)**  | 419,320 → **412,902 (-1.5%)**  | 133 → 136 |

### WebGPU Quality Tier Scaling (`low` / `high`) & WebGL2 `balanced`

| Viewpoint          | WebGPU `low` FPS / DC (`sh`) / Tris | WebGPU `high` FPS / DC (`sh`) / Tris | WebGL2 `balanced` FPS / GPU ms / DC (`sh`) / Tris |
| ------------------ | ----------------------------------- | ------------------------------------ | ------------------------------------------------- |
| `radiant_base`     | **144.0** / 120 (24) / 170,648      | 111.9 / 156 (48) / 195,612           | **116.1** / 2.513 / 143 (36) / 186,186            |
| `mid_river_day`    | **135.7** / 109 (4) / 324,352       | 126.3 / 150 (24) / 478,120           | **117.8** / 3.974 / 131 (6) / 412,882             |
| `dire_tower_lava`  | **144.6** / 78 (10) / 223,190       | 132.6 / 107 (27) / 296,234           | **133.2** / 2.392 / 95 (15) / 264,576             |
| `brush_cliff_edge` | **136.9** / 117 (8) / 306,238       | 119.4 / 158 (30) / 446,008           | **118.1** / 1.576 / 138 (12) / 385,644            |
| `mid_river_night`  | **140.3** / 109 (4) / 324,390       | 125.0 / 150 (24) / 478,116           | **117.1** / 3.451 / 131 (6) / 412,908             |

## 4. Screenshot Artifacts

Root: `C:/Users/62507/.gemini/antigravity/brain/d1b821a3-6f2d-4cb2-a5d1-0ab306ea5550/seven-world-polish/`

- BEFORE: `before/` (WebGPU), `before-gl2/` (WebGL2)
- AFTER: `after-balanced/` (WebGPU), `after-low/` (WebGPU), `after-high/` (WebGPU), `after-webgl2/` (WebGL2)
- Canonical views: `radiant_base.png`, `mid_river_day.png`, `dire_tower_lava.png`, `brush_cliff_edge.png`, `mid_river_night.png`

## 5. Notes & Next Opportunities

- `WebGL2` cold shader prewarm remains ~15.8s inside the browser driver (`15,810 ms` out of `20,507 ms`), unchanged by app-side asset optimization.
- `staticChunkCount: 84` (`balanced`/`high`) retains full triangle savings (`-51.5%` Radiant base, `-29.8%` Dire) while cutting shadow draw calls by `-16.7%` to `-71.4%`.
- Future visual iteration can optionally soften `debug-overlay.ts`'s Fog of War slate tone (`minBrightness: 0.22`) for live play visibility across explored terrain if desired by design.
