# Natural World Dynamics: Wind Field, PBD Cloth, GPU Grass & Dynamic Trees API (Phase 5 / ADR-0023)

Phase 5 introduces **`@ure/dynamics`** (`packages/dynamics`, Layer 4, deps `[@ure/math, @ure/core, @ure/geometry]`) along with minimal backend-agnostic renderer extensions for zero-allocation dynamic vertex updates, 3-tier hierarchical foliage vertex wind (shared across main & CSM shadow passes), and single-draw-call GPU-instanced interactive grass meadows.

---

## 1. Unified Global & Localized Wind Field (`WindField`)

`WindField` drives CPU soft-body cloth aerodynamics and syncs directly to `renderer.environment.wind` for GPU grass and dynamic trees:

```ts
import { WindField } from '@ure/dynamics';

const wind = new WindField({
  direction: { x: 0.85, y: 0, z: 0.52 },
  speed: 5.2,
  gustStrength: 0.72,
  gustFrequency: 0.72,
  turbulence: 0.52,
});

// Trigger a localized radial wind shockwave (ripples grass, snaps cloth, shakes trees)
wind.addImpulse({ position: { x: 1, y: 1, z: 0 }, radius: 11, strength: 22, duration: 1.5 });
wind.update(dt);
```

---

## 2. Zero-GC Real-Time PBD Cloth Simulation (`ClothSimulator`)

`ClothSimulator` uses flat `Float32Array` Verlet / Position-Based Dynamics with structural, shear, and 2-hop bend constraints, triangle aerodynamic wind drag & lift, sphere/capsule collider response, and real-time smooth normal recomputation straight into `cloth.vertexData`:

```ts
import { ClothSimulator } from '@ure/dynamics';
import { Material } from '@ure/renderer-core';

const flag = new ClothSimulator({
  id: 'royal-flag',
  cols: 18,
  rows: 10,
  width: 2.75,
  height: 1.52,
  origin: { x: 0, y: 5, z: 0 },
  orientation: 'vertical-xy',
  pinPreset: 'left-edge',
  stiffness: 0.9,
  windDrag: 1.4,
});

// Upload once with `dynamic = true` (`gl.DYNAMIC_DRAW`)
const clothHandle = renderer.uploadMesh(flag.mesh, true);

// Each frame: solve PBD + push deformed positions & smooth normals via zero-alloc `gl.bufferSubData`
flag.step(dt, wind, [{ kind: 'sphere', position: heroPos, radius: 0.75 }]);
renderer.updateMeshVertices(clothHandle.id, 0, flag.vertexData);
```

---

## 3. GPU-Instanced Interactive Grass Fields (`GrassField` + `GlGrassPass`)

Renders 15,000–25,000 curved 3D grass blades in **1 single `gl.drawElementsInstanced` draw call** with cached static GPU VBOs, rolling gust waves, backlit SSS translucency, 3-cascade CSM shadows, world cloud shadows, L2 SH GI, WorldOverlay Fog-of-War, and up to 8 live sphere interactors / spring-recovering trample wakes (`GrassTrampleTrail`):

```ts
import { GrassTrampleTrail, createGrassBladeGeometry, scatterGrassField } from '@ure/dynamics';

const bladeMesh = renderer.uploadMesh(createGrassBladeGeometry('meadow:blade'));
const scattered = scatterGrassField({
  count: 20000,
  minX: -14,
  maxX: 14,
  minZ: -14,
  maxZ: 14,
  getHeightAt: (x, z) => heightmap.getHeightAt(x, z),
});
const trail = new GrassTrampleTrail({ recoveryRate: 0.9, stampSpacing: 0.8 });

// Each frame:
trail.updatePrimary(actorPos, 1.5, dt);
renderer.renderFrame(
  camView,
  viewport,
  submissions,
  undefined,
  0xffffffff,
  [],
  null,
  [],
  [
    {
      id: 'main-meadow',
      bladeMesh,
      instanceData: scattered.instanceData,
      instanceCount: scattered.instanceCount,
      instanceVersion: 1,
      baseColor: { r: 0.06, g: 0.2, b: 0.06, a: 1 },
      tipColor: { r: 0.42, g: 0.76, b: 0.18, a: 1 },
      subsurfaceStrength: 1.55,
      interactors: trail.interactors,
    },
  ],
);
```

---

## 4. Hierarchical Dynamic Trees (`createDynamicTreeGeometry` + `foliageWind`)

Generates sculpted multi-branch trunks and tiered organic leaf-cluster canopies (`oak`, `pine`, `blossom`). Enabling `foliageWind` on trunk & canopy materials activates 3-tier hierarchical GPU wind (trunk sway + branch radial bend + high-frequency leaf flutter) identically in **both** the main PBR pass and the CSM Shadow depth pass so ground shadows sway in sync:

```ts
import { createDynamicTreeGeometry } from '@ure/dynamics';
import { Material, createFoliageWindParams, createSubsurfaceParams } from '@ure/renderer-core';

const oak = createDynamicTreeGeometry({ id: 'hero-oak', archetype: 'oak', height: 7.4, seed: 101 });
const canopyMat = new Material({
  id: 'oak-canopy',
  shadingModel: 'pbr',
  baseColor: { r: 0.16, g: 0.48, b: 0.18, a: 1 },
  subsurface: createSubsurfaceParams({
    strength: 1.35,
    color: { r: 0.62, g: 0.96, b: 0.22, a: 1 },
  }),
  foliageWind: createFoliageWindParams({
    trunkStrength: 0.36,
    branchStrength: 0.32,
    flutterStrength: 0.18,
    treeHeight: 7.4,
  }),
});
```

---

## 5. Interactive Showcase

```bash
pnpm demo:nature        # Dev server on http://127.0.0.1:5180/
pnpm demo:nature:build  # Production bundle
pnpm demo:nature:preview # Preview on http://127.0.0.1:4180/
```
