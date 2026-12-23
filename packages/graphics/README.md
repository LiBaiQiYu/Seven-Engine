# `@ure/graphics` — Seven Graphics Standalone Lightweight Library

A zero-dependency, tree-shakeable WebGPU-first (with automatic WebGL2 fallback) 3D graphics library designed for both **plain JavaScript** (ESM / zero-build `<script type="module">`) and **TypeScript** developers.

## 1. Quickstart (npm — Plain JavaScript or TypeScript)

```js
import { createGraphics, createBox, createMaterial, createCamera } from '@ure/graphics';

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

## 2. Zero-Build Browser Usage (`<script type="module">`)

Run `pnpm build:graphics-sdk` to emit standalone single-file ES2022 bundles into `dist/graphics-sdk/`, then import directly from any `index.html` without Vite/Webpack/Rollup (see [`examples/hello-js.html`](examples/hello-js.html)):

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

## 3. Subpath Exports & Standalone Single-File Bundles

| Subpath                  | Standalone Bundle (`dist/graphics-sdk/`)        | Scope                                                                                                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@ure/graphics`          | `seven-graphics.min.js` (~52 KB gzip)           | Dual-backend (`webgpu` → `webgl2` auto fallback), PBR, geometry, camera, `MeshObject`, `OrbitController`                                                                                                                                                                       |
| `@ure/graphics/webgl2`   | `seven-graphics-webgl2.min.js` (~37 KB gzip)    | WebGL2-only (zero WebGPU code)                                                                                                                                                                                                                                                 |
| `@ure/graphics/webgpu`   | `seven-graphics-webgpu.min.js` (~41 KB gzip)    | WebGPU-only (zero WebGL2 code)                                                                                                                                                                                                                                                 |
| `@ure/graphics/ibl`      | `seven-graphics-ibl.min.js` (~11 KB gzip)       | Optional `.hdr` parser, CPU + WebGPU Compute IBL baker, presets                                                                                                                                                                                                                |
| `@ure/graphics/textures` | `seven-graphics-textures.min.js` (~3.8 KB gzip) | Optional KTX2 parser, BC7 / ASTC / ETC2 compressed texture upload & capability selector                                                                                                                                                                                        |
| `@ure/graphics/advanced` | Tree-shaken ESM subpath                         | Full `ForwardRenderer` / `GraphicsSession` pipeline, `Material` (`alphaMap`, `useVertexAlpha`, `wireframe`, `clippingPlanes`, `shaderExtension`), `SceneOverlayRenderPass`, `prewarm`, `captureFrame`, wireframe helpers & `AsyncAssetParser` / `buildGlbResources` (ADR-0120) |

### Choosing Core vs Advanced

- **Stay on `@ure/graphics` (Core)** for lightweight product viewers, simple PBR/unlit scenes, minimal bundle size, or zero-build `<script type="module">` demos.
- **Import `@ure/graphics/advanced`** when you need 4× MSAA HDR post-processing (Bloom / DOF / TAA / LUT / dual-scene Reveal overlay), custom `RenderPass`, local clipping planes, custom GLSL/WGSL shader extensions, `shadingModel: 'feather'`, `Material.wireframe` / `alphaMap` / `useVertexAlpha`, `captureFrame()` async readback, `prewarm()`, or background-thread GLB/KTX2 parsing.

## 4. Plain-JS Runtime Safety

All entry points validate inputs at runtime without relying on TypeScript:

- Invalid or missing `canvas` / unmatched CSS selector / non-`<canvas>` element → clear `TypeError`.
- Invalid `backend`, `quality`, `width`/`height`/`maxDpr`, `fov`/`near`/`far`, `metallic`/`roughness`/`opacity`, `color`, or `[x, y, z]` vectors → clear `TypeError` / `RangeError`.
- Non-array `items` in `gfx.render(camera, items)` or non-function `onFrame` in `startLoop` → clear `TypeError`.
- Calling rendering/upload/lifecycle methods after `gfx.dispose()` → clear `Error`.
- Unsupported GPU/browser device → actionable `Error` listing attempted backends and failure cause.
