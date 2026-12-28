# `@seven-engine/graphics` 5-Minute Quickstart (`0.1.0-alpha.1`)

`@seven-engine/graphics` (monorepo package `@ure/graphics`) is Seven-Engine's zero-dependency, tree-shakeable, WebGPU-first (with automatic WebGL2 fallback) graphics library for both **plain JavaScript** and **TypeScript**.

> **Alpha Pre-release Notice**: `0.1.0-alpha.1` is an early alpha release. APIs may break before `0.2.0` / `1.0.0`. Hardware verified today: Windows/NVIDIA (`RTX 4080`, `RTX 5060`) & partial Intel iGPU. AMD, Apple Silicon (Metal), Android, and iOS Safari are explicitly unverified — see [`device-coverage-matrix.md`](../development/device-coverage-matrix.md).

## 1. Option A — Install Self-Contained Package (npm / Local Tarball)

Zero runtime dependencies, zero `workspace:*` references, zero bundler aliases required:

```bash
# Once published to npm:
npm install @seven-engine/graphics@0.1.0-alpha.1

# Or build and install the verified local tarball from this repo:
pnpm pack:graphics
npm install ./dist/npm/seven-engine-graphics-0.1.0-alpha.1.tgz
```

```ts
import { createGraphics, createBox, createMaterial, createCamera } from '@seven-engine/graphics';

const gfx = await createGraphics({ canvas: '#app', backend: 'auto' });
const mat = createMaterial({ color: '#4da6ff', metallic: 0.2, roughness: 0.4 });
const box = gfx.createMesh(createBox({ width: 1, height: 1, depth: 1 }), mat);
const camera = createCamera({ fov: 45, position: [0, 1.5, 3.5], target: [0, 0, 0] });
gfx.startLoop((dt) => {
  box.rotation[1] += dt;
  gfx.render(camera, [box]);
});
```

All 6 subpaths work natively in Node ESM and TypeScript (`NodeNext` & `Bundler`, `skipLibCheck: false`):
`@seven-engine/graphics`, `@seven-engine/graphics/webgl2`, `@seven-engine/graphics/webgpu`, `@seven-engine/graphics/ibl`, `@seven-engine/graphics/textures`, `@seven-engine/graphics/advanced`.

## 2. Option B — Zero-Build Browser / CDN (`<script type="module">`)

```bash
pnpm build:graphics-sdk
```

This emits standalone ES2022 single-file bundles into `dist/graphics-sdk/` (also packed under `@seven-engine/graphics/cdn/*`):

| Subpath                           | Bundle                           | Measured Size (raw / gzip-9) | Scope                                                      |
| --------------------------------- | -------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `@seven-engine/graphics`          | `seven-graphics.min.js`          | `313.5 KB` / `81.0 KB`       | Dual-backend (`webgpu` → `webgl2` fallback), PBR, geometry |
| `@seven-engine/graphics/webgl2`   | `seven-graphics-webgl2.min.js`   | `164.9 KB` / `41.9 KB`       | WebGL2-only (zero WebGPU code)                             |
| `@seven-engine/graphics/webgpu`   | `seven-graphics-webgpu.min.js`   | `176.8 KB` / `45.5 KB`       | WebGPU-only (zero WebGL2 code)                             |
| `@seven-engine/graphics/ibl`      | `seven-graphics-ibl.min.js`      | `36.1 KB` / `11.0 KB`        | HDR parser + CPU / WebGPU Compute IBL baker                |
| `@seven-engine/graphics/textures` | `seven-graphics-textures.min.js` | `47.6 KB` / `13.9 KB`        | KTX2 + BC7 / ASTC / ETC2 compressed textures               |
| `@seven-engine/graphics/advanced` | `dist/advanced.js` (ESM subpath) | `1.09 MB` / `291.5 KB`       | MSAA HDR, Bloom/DOF/TAA, custom `RenderPass`, shaders      |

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

Serve the folder with any static HTTP server (e.g. `npx serve .`) and open it in a WebGL2/WebGPU browser.

## 3. Next Steps

- Package reference & changelog: [`packages/graphics/README.md`](../../packages/graphics/README.md) · [`packages/graphics/CHANGELOG.md`](../../packages/graphics/CHANGELOG.md)
- Release evidence: [`docs/graphics/URE-0040-alpha-release.md`](../graphics/URE-0040-alpha-release.md)
- Contributing: [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · [`ADR-0141`](../adr/0141-graphics-alpha-single-package-distribution.md)
