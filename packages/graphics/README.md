# `@ure/graphics` — Seven Graphics Standalone Lightweight Library

A zero-dependency, tree-shakeable WebGPU-first (with automatic WebGL2 fallback) 3D graphics library designed for both **plain JavaScript** (ESM / `<script type="module">`) and **TypeScript** developers.

## Quickstart (Plain JavaScript or TypeScript)

```js
import { createGraphics, createBox, createMaterial, createCamera, MeshObject } from '@ure/graphics';

const gfx = await createGraphics({ canvas: document.getElementById('canvas') });
const box = new MeshObject(
  gfx.uploadMesh(createBox({ width: 1, height: 1, depth: 1 })),
  createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 }),
);
const camera = createCamera({ fov: 45, position: [0, 1.2, 3.2], target: [0, 0, 0] });

gfx.startLoop((dt) => {
  box.rotation[1] += dt * 0.8;
  gfx.render(camera, [box]);
});
```

## Subpath Exports (Extreme Tree-Shaking)

- `@ure/graphics` — Default dual-backend (`webgpu` → `webgl2` auto fallback), Core PBR, geometry primitives, camera, `MeshObject`, `OrbitController`.
- `@ure/graphics/webgl2` — WebGL2-only ultra-lightweight entry (~24 KB gzip).
- `@ure/graphics/webgpu` — WebGPU-only ultra-lightweight entry (~27 KB gzip).
- `@ure/graphics/ibl` — Optional Radiance `.hdr` parser, CPU + WebGPU Compute IBL baker, and studio/coastal presets.
- `@ure/graphics/textures` — Optional KTX2 parser, BC7 / ASTC / ETC2 compressed texture helpers, and capability-gated format selector.
