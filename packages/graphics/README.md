# `@seven-engine/graphics` (`0.1.0-alpha`) — Seven Graphics Standalone Lightweight Library

A zero-dependency, tree-shakeable WebGPU-first (with automatic WebGL2 fallback) 3D graphics library designed for both **plain JavaScript** (ESM / zero-build `<script type="module">`) and **TypeScript** developers.

> **Alpha Pre-release Notice**: `0.1.0-alpha` is an early alpha release. APIs may undergo breaking changes before `0.2.0` / `1.0.0`. See [`CHANGELOG.md`](./CHANGELOG.md) and the [Device Coverage Matrix](https://github.com/LiBaiQiYu/Seven-Engine/blob/main/docs/development/device-coverage-matrix.md) for verified vs. unverified hardware.

## 1. Quickstart (npm / Local Tarball — Plain JavaScript or TypeScript)

```bash
# Once published to npm:
npm install @seven-engine/graphics@0.1.0-alpha

# Or pack & install the self-contained tarball locally (zero workspace:* deps):
pnpm pack:graphics
npm install ./dist/npm/seven-engine-graphics-0.1.0-alpha.tgz
```

```js
import { createGraphics, createBox, createMaterial, createCamera } from '@seven-engine/graphics';

const gfx = await createGraphics({ canvas: '#app', background: '#0d121a' });
const mat = createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
const box = gfx.createMesh(createBox({ width: 1, height: 1, depth: 1 }), mat, {
  position: [0, 0.5, 0],
});
const camera = createCamera({ fov: 45, position: [0, 1.2, 3.2], target: [0, 0.3, 0] });
gfx.attachOrbit(camera, { target: [0, 0.3, 0] });

gfx.startLoop((dt) => {
  box.rotation[1] += dt * 0.8;
  gfx.render(camera, [box]);
});
```

## 2. Zero-Build Browser / CDN Usage (`<script type="module">`)

Run `pnpm build:graphics-sdk` (or `pnpm pack:graphics`) to emit standalone single-file ES2022 bundles into `dist/graphics-sdk/` and `dist/npm/seven-engine-graphics/dist/cdn/`, then import directly from any `index.html` without Vite/Webpack/Rollup:

```html
<canvas id="app"></canvas>
<script type="module">
  import {
    createGraphics,
    createSphere,
    createMaterial,
    createCamera,
  } from './seven-graphics.min.js';

  const gfx = await createGraphics({ canvas: '#app' });
  const ball = gfx.createMesh(
    createSphere({ radius: 0.8 }),
    createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 }),
  );
  const camera = createCamera({ fov: 45, position: [0, 1.2, 3.2] });
  gfx.startLoop(() => gfx.render(camera, [ball]));
</script>
```

## 3. Subpath Exports & Standalone Single-File Bundles (`0.1.0-alpha`)

| Subpath                           | CDN Bundle (`dist/cdn/`)         | Measured Size (raw / gzip-9)         | Scope                                                                                                                                |
| --------------------------------- | -------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@seven-engine/graphics`          | `seven-graphics.min.js`          | `313.5 KB` / `81.0 KB` (single-file) | Dual-backend (`webgpu` → `webgl2` auto fallback), PBR, geometry, camera, `MeshObject`, `SceneGroup`, `OrbitController`, glTF helpers |
| `@seven-engine/graphics/webgl2`   | `seven-graphics-webgl2.min.js`   | `164.9 KB` / `41.9 KB` (single-file) | WebGL2-only (zero WebGPU code)                                                                                                       |
| `@seven-engine/graphics/webgpu`   | `seven-graphics-webgpu.min.js`   | `176.8 KB` / `45.5 KB` (single-file) | WebGPU-only (zero WebGL2 code)                                                                                                       |
| `@seven-engine/graphics/ibl`      | `seven-graphics-ibl.min.js`      | `36.1 KB` / `11.0 KB` (single-file)  | Optional `.hdr` parser, CPU + WebGPU Compute IBL baker, presets                                                                      |
| `@seven-engine/graphics/textures` | `seven-graphics-textures.min.js` | `47.6 KB` / `13.9 KB` (single-file)  | Optional KTX2 parser, BC7 / ASTC / ETC2 compressed texture upload & procedural PBR/terrain textures                                  |
| `@seven-engine/graphics/advanced` | ESM subpath (`dist/advanced.js`) | `1.09 MB` / `291.5 KB` (shared ESM)  | Full `ForwardRenderer` / `GraphicsSession`, custom `RenderPass`, shader extensions, `prewarm`, `captureFrame`, world HUD, minimap    |

Multi-entry ESM chunks under `dist/` share runtime classes (`Vector3`, `Matrix4`) across subpaths while keeping `webgl2` and `webgpu` entry closures isolated.

## 4. Core vs Full Boundary & Upgrade Path ([ADR-0143](https://github.com/LiBaiQiYu/Seven-Engine/blob/main/docs/adr/0143-core-full-boundary-and-p4-shader-parity.md))

- **Core (`@seven-engine/graphics` root)** is intentionally frozen as the lightweight standalone 3D SDK (`pbr`/`unlit`, single shadow map, 4× MSAA, IBL, ACES/Reinhard tone mapping, glTF, `OrbitController`, `SceneGroup`), keeping single-backend bundles strictly under `Three.js r180 / 2` (`<= 50/55 KB` gzip-9).
- **Full (`@seven-engine/graphics/advanced`)** exposes `ForwardRenderer`, `Material`, custom `RenderPass`, terrain/water/CSM/SSR/GTAO/TAA/volumetric fog, `MaterialShaderExtension`, and `auditShaderExtension` / `assertShaderExtensionParity`.
- Use `promoteCoreMaterial(coreMat, overrides?)` (exported from `@seven-engine/graphics/advanced`) to promote a Core material into a Full `Material` losslessly with zero Core bundle overhead.

## 5. Plain-JS Runtime Safety & Strict TypeScript

- All entry points validate inputs at runtime (`TypeError` / `RangeError` for invalid canvas, options, vectors, or post-dispose calls).
- Packed tarball ships `202` rewritten standalone `.d.ts` files with zero `@ure/*` imports and zero quarantined experimental declarations, verified with `tsc --strict --skipLibCheck false` under both `NodeNext` and `Bundler`.
- Run `pnpm check:graphics-pack` to reproduce the full clean-room tarball install, Node ESM import, backend isolation, and strict type check.
