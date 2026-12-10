# `@ure/vfx`

Backend-agnostic, zero-DOM, composable real-time Visual Effects subsystem for Universal Realtime Engine (ADR-0022).

## Capabilities

- **Composable Effect Recipes (`VfxEffectRecipe`)**: Combine decals, soft particle bursts, screen-space distortion proxies, local volumetric fog pulses, procedural energy/lightning beams, and dimensional portal surfaces under one unified timeline & lifecycle.
- **Deterministic Simulation (`VfxManager` & `VfxModule`)**: Fixed/variable `dt` stepping with seeded randomness (`SeededRandom`), zero-GC billboard & beam segment emission, and full headless Vitest testability.
- **Built-in Production Recipes**:
  - `createArcanePortalRecipe` — Dimensional portal arch vortex + sparks + pulsing rune decal
  - `createShockwaveNovaRecipe` — Expanding distortion shockwave + scorch decal + burst sparks + transient mist sphere
  - `createEnergyBeamRecipe` — Crackling multi-branch electric arc / plasma beam between two world anchors
  - `createDissolveBurstRecipe` — Rising molten embers + charred ground mark synchronized with surface dissolve
  - `createHologramAuraRecipe` — Floating cyan scan motes + ground projection ring decal
