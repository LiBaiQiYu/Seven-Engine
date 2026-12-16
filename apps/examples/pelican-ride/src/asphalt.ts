import { createPlaneGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import { Material, type ForwardRenderer } from '@ure/renderer-core';

// A tile in road coordinates. Fine gravel, repaired seams, tyre wear
// and a separate tangent-space normal use the same periodic height field.
export function createAsphalt(renderer: ForwardRenderer) {
  const n = 512;
  const color = new Uint8Array(n * n * 4),
    normal = new Uint8Array(color.length);
  const height = new Float32Array(n * n);
  let seed = 711;
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y / n;
      const tire = Math.exp(-((a - 0.31) ** 2) * 510) + Math.exp(-((a - 0.68) ** 2) * 510);
      const seam =
        Math.abs(
          y - (139 + 12 * Math.sin(x * 0.02454369) + 4 * Math.sin(x * 0.19635) + 2 * rand()),
        ) < 1.5;
      const grit = (rand() + rand() - 1) * (1 - 0.45 * tire);
      const level = 93 + 48 * grit - 16 * tire - (seam ? 24 : 0) + 3 * Math.sin(y * 0.51);
      const k = y * n + x;
      height[k] = grit - (seam ? 0.5 : 0);
      color.set([level, level + 9, level + 14, 255], 4 * k);
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = y * n + x;
      const dx = (height[k] ?? 0) - (height[y * n + ((x + 1) % n)] ?? 0);
      const dy = (height[k] ?? 0) - (height[((y + 1) % n) * n + x] ?? 0);
      normal.set([128 + dx * 40, 128 + dy * 40, 248, 255], k * 4);
    }
  const map = (id: string, data: Uint8Array) =>
    renderer.uploadTexture({
      id,
      width: n,
      height: n,
      data,
      generateMipmaps: true,
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
    });
  const material = new Material({
    id: 'asphalt',
    shadingModel: 'pbr',
    roughness: 0.85,
    metallic: 0.025,
    castShadow: false,
    normalScale: 0.7,
    baseColorTexture: map('road-rock', color),
    normalTexture: map('road-normal', normal),
    uvScale: [16, 1],
  });
  const item = {
    material,
    mesh: renderer.uploadMesh(createPlaneGeometry({ id: 'tarmac', width: 9600, depth: 217 })),
    worldMatrix: new Matrix4(),
  };
  item.worldMatrix.elements[12] = 305;
  item.worldMatrix.elements[13] = -559.85;
  return {
    item,
    update(distance: number) {
      material.uvOffset[0] = (distance % 600) / 600;
    },
    refresh() {
      const mesh = renderer.getMeshHandle('tarmac'),
        c = renderer.getTextureHandle('road-rock'),
        d = renderer.getTextureHandle('road-normal');
      if (!mesh || !c || !d) throw Error('路面材质恢复失败');
      item.mesh = mesh;
      material.baseColorTexture = c;
      material.normalTexture = d;
    },
  };
}
