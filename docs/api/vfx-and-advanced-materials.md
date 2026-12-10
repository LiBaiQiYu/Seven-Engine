# Composable VFX, Surface FX (SSS / Dissolve / Hologram), Portals & Volumetric Sky Clouds API (Phase 4 / ADR-0022)

Phase 4 introduces the independent composable VFX subsystem `@ure/vfx` alongside opt-in advanced surface FX shaders, dimensional portal refraction, and ray-marched procedural volumetric sky clouds + world cloud shadows.

---

## 1. `@ure/vfx` Composable VFX Subsystem

`@ure/vfx` sits in Layer 4 with dependencies `[@ure/math, @ure/core, @ure/geometry, @ure/renderer-core]` and zero DOM or WebGL2 imports.

### Engine Integration

`VfxModule` declares `requires = [RENDERER_TOKEN]` so `ModuleManager` automatically initializes `RendererModule` first and invokes `VfxManager.bindRenderer()` to upload shared lightweight proxy meshes (`__ure_vfx_proxy_sphere__` and vertical `__ure_vfx_portal_quad__`):

```ts
import { RendererModule } from '@ure/renderer-core';
import {
  VFX_TOKEN,
  VfxModule,
  createArcanePortalRecipe,
  createShockwaveNovaRecipe,
} from '@ure/vfx';

engine.registerModule(new RendererModule()).registerModule(new VfxModule());
await engine.initialize();

const vfx = engine.resolve(VFX_TOKEN);
vfx.spawn(createArcanePortalRecipe({ radius: 2.2 }), { position: { x: 0, y: 0, z: -5 } });
vfx.spawn(createShockwaveNovaRecipe(), { position: { x: 2, y: 0, z: 1 } });
```

### Per-Frame Collection Loop

```ts
vfx.update(dt);
const out = vfx.collectOutputs();

// Feed transient volumetric haze spheres into environment.volumetricFog.volumes
renderer.environment.volumetricFog.volumes = [...staticVolumes, ...out.fogVolumes];

renderer.renderFrame(
  cameraView,
  viewport,
  [...sceneSubmissions, ...out.submissions],
  undefined,
  0xffffffff,
  [...sceneBillboards, ...out.billboards],
  out.beamLines,
  [...sceneDecals, ...out.decals],
);
```

### Declarative Multi-Track Recipes

Every `VfxEffectRecipe` composes one or more tracks (`decal`, `particles`, `distortion`, `local-fog`, `energy-beam`, `portal-disc`) sharing a single lifecycle, scale, position, optional `targetPosition`, and deterministic `SeededRandom` seed:

| Built-in Recipe               | Loop | Composed Tracks                                                        |
| ----------------------------- | :--: | ---------------------------------------------------------------------- |
| `createArcanePortalRecipe()`  | Yes  | `portal-disc` + `vortex-orbit` additive sparks + glowing `rune-circle` |
| `createShockwaveNovaRecipe()` |  No  | `shockwave` distortion + `radial-burst` sparks + `scorch` + local fog  |
| `createEnergyBeamRecipe()`    | Yes  | Multi-strand 22 Hz crackling lightning arcs + additive plasma cores    |
| `createDissolveBurstRecipe()` |  No  | `rising-embers` additive sparks + glowing `impact-ring` decal          |
| `createHologramAuraRecipe()`  | Yes  | Subtle rising cyan data motes + sci-fi `rune-circle` floor projector   |

---

## 2. Opt-In PBR Surface FX (`@ure/renderer-core`)

All three surface FX blocks are opt-in on `MaterialOptions` and add zero visual change when omitted or `enabled: false`:

### Subsurface Scattering (`SubsurfaceParams`)

Approximates wrap diffuse scattering and view-aligned backlit transmittance from both the directional sun and up to 4 point lights (ideal for jade, wax, foliage, skin, and amber):

```ts
import { Material, createSubsurfaceParams } from '@ure/renderer-core';

const jade = new Material({
  id: 'jade-sculpture',
  shadingModel: 'pbr',
  baseColor: { r: 0.14, g: 0.42, b: 0.28, a: 1 },
  roughness: 0.22,
  subsurface: createSubsurfaceParams({
    color: { r: 0.24, g: 0.96, b: 0.56, a: 1 },
    strength: 1.05,
    distortion: 0.38,
    power: 2.8,
  }),
});
```

### 3D Procedural Dissolve (`DissolveParams`)

World-space 3D FBM erosion with glowing HDR molten/arcane rim band:

```ts
import { Material, createDissolveParams } from '@ure/renderer-core';

const artifact = new Material({
  id: 'molten-artifact',
  shadingModel: 'pbr',
  doubleSided: true,
  dissolve: createDissolveParams({
    progress: 0.45, // animate 0..1
    edgeWidth: 0.085,
    noiseScale: 2.4,
    edgeColor: { r: 1.0, g: 0.42, b: 0.08, a: 1 },
    edgeIntensity: 5.5,
  }),
});
```

### Sci-Fi / Arcane Hologram (`HologramParams`)

Animated horizontal scanlines, Fresnel silhouette rim boost, and subtle phase flicker:

```ts
import { Material, createHologramParams } from '@ure/renderer-core';

const holo = new Material({
  id: 'holo-core',
  shadingModel: 'pbr',
  hologram: createHologramParams({
    strength: 0.95,
    color: { r: 0.16, g: 0.88, b: 1.0, a: 1 },
    scanlineDensity: 24,
    phase: 0, // increment with elapsed time each frame
  }),
});
```

---

## 3. Dimensional Portal Refraction (`refractionStyle: 'portal'`)

Set `refractionStyle: 'portal'` on any transmissive `Material` (`transmission > 0.01`) to render an arcane swirling nebula vortex with depth-warped starfield, luminous plasma rim, and smooth circular background blending via `RefractionRenderPass`.

---

## 4. Volumetric Sky Clouds & World Cloud Shadows (`SkyConfig`)

Extend `renderer.environment.sky` to activate ray-marched procedural FBM cumulus clouds with Henyey-Greenstein solar silver-lining and world-space directional sun cloud shadow modulation:

```ts
renderer.environment.sky.enabled = true;
renderer.environment.sky.cloudsEnabled = true;
renderer.environment.sky.cloudCoverage = 0.54; // 0..1 coverage
renderer.environment.sky.cloudDensity = 0.92; // optical density
renderer.environment.sky.cloudSpeed = 1.0; // drift velocity
renderer.environment.sky.cloudShadowStrength = 0.38; // ground sun shadow modulation (0..1)
// Increment per frame:
renderer.environment.sky.cloudTime += dt;
```

---

## 5. Interactive Showcase

```bash
pnpm demo:vfx        # Dev server on http://127.0.0.1:4179/
pnpm demo:vfx:build  # Production bundle
pnpm demo:vfx:preview
```
