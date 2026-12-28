# `@ure/graphics` 5-Minute Quickstart

`@ure/graphics` is Seven-Engine's zero-dependency, tree-shakeable, WebGPU-first (with automatic WebGL2 fallback) graphics library for both **plain JavaScript** and **TypeScript**.

> **Current Status (Tier 0 → Tier 1)**: `@ure/graphics` is currently maintained inside this monorepo (`private: true` until `URE-0040` completes standalone npm publishing for `0.1.0-alpha.1`). Today you can consume it via the workspace or build the zero-build single-file browser bundles locally.

## 1. Option A — Build Zero-Build Single-File Bundles (`<script type="module">`)

```bash
git clone https://github.com/LiBaiQiYu/Seven-Engine.git
cd Seven-Engine
pnpm install --frozen-lockfile
pnpm build:graphics-sdk
```

This emits standalone ES2022 bundles into `dist/graphics-sdk/`:

| Subpath                  | Bundle                                          | Scope                                                      |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------------- |
| `@ure/graphics`          | `seven-graphics.min.js`                         | Dual-backend (`webgpu` → `webgl2` fallback), PBR, geometry |
| `@ure/graphics/webgl2`   | `seven-graphics-webgl2.min.js`                  | WebGL2-only (zero WebGPU code)                             |
| `@ure/graphics/webgpu`   | `seven-graphics-webgpu.min.js`                  | WebGPU-only (zero WebGL2 code)                             |
| `@ure/graphics/ibl`      | `seven-graphics-ibl.min.js`                     | HDR parser + CPU / WebGPU Compute IBL baker                |
| `@ure/graphics/textures` | `seven-graphics-textures.min.js`                | KTX2 + BC7 / ASTC / ETC2 compressed textures               |
| `@ure/graphics/advanced` | ESM subpath (for `ForwardRenderer` / full pass) | MSAA HDR, Bloom/DOF/TAA, custom `RenderPass`, shaders      |

Create an `index.html` next to `seven-graphics.min.js`:

```html
<!doctype html>
<html>
  <body style="margin:0;background:#0d121a">
    <canvas id="app" style="width:100vw;height:100vh;display:block"></canvas>
    <script type="module">
      import {
        createGraphics,
        createSphere,
        createMaterial,
        createCamera,
      } from './seven-graphics.min.js';

      const gfx = await createGraphics({ canvas: '#app', background: '#0d121a' });
      const ball = gfx.createMesh(
        createSphere({ radius: 0.8 }),
        createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 }),
      );
      const camera = createCamera({ fov: 45, position: [0, 1.2, 3.2], target: [0, 0, 0] });
      gfx.attachOrbit(camera, { target: [0, 0, 0] });

      gfx.startLoop((dt) => {
        ball.rotation[1] += dt * 0.6;
        gfx.render(camera, [ball]);
      });
    </script>
  </body>
</html>
```

Serve the folder with any static HTTP server (e.g., `npx serve .`) and open it in a WebGL2/WebGPU browser.

## 2. Option B — Import Inside the Monorepo (JS / TS)

```ts
import { createGraphics, createBox, createMaterial, createCamera } from '@ure/graphics';

const gfx = await createGraphics({ canvas: '#app', backend: 'auto' });
const mat = createMaterial({ color: '#4da6ff', metallic: 0.2, roughness: 0.4 });
const box = gfx.createMesh(createBox({ width: 1, height: 1, depth: 1 }), mat);
const camera = createCamera({ fov: 45, position: [0, 1.5, 3.5], target: [0, 0, 0] });
gfx.startLoop((dt) => {
  box.rotation[1] += dt;
  gfx.render(camera, [box]);
});
```

## 3. Core vs Advanced

- Stay on **`@ure/graphics`** for lightweight product viewers, simple PBR/unlit scenes, and minimal bundle size.
- Import **`@ure/graphics/advanced`** when you need 4× MSAA HDR post-processing (Bloom, DOF, TAA, LUT, Reveal overlay), custom `RenderPass`, local clipping planes, `MaterialShaderExtension`, `prewarm()`, `captureFrame()`, or background GLB/KTX2 parsing.

## 4. Next Steps

- Package reference: [`packages/graphics/README.md`](../../packages/graphics/README.md)
- Hardware verification matrix: [`docs/development/device-coverage-matrix.md`](../development/device-coverage-matrix.md)
- Contributing & Tier 0/1 roadmap: [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · [`ADR-0140`](../adr/0140-governance-convergence-and-tier0.md)
