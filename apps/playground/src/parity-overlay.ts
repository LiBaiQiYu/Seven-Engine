import type { ForwardRenderer } from '@ure/renderer-core';
export function installOverlay(renderer: ForwardRenderer) {
  const mask = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) {
    mask[4 * i] = Math.min(255, (i % 16) * 23);
    mask[4 * i + 1] = i % 16 === 6 ? 80 : 0;
    mask[4 * i + 2] = i % 16 === 10 ? 105 : 0;
  }
  const overlay = renderer.uploadTexture({
    id: 'parity-visibility',
    width: 16,
    height: 16,
    format: 'rgba8',
    data: mask,
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  });

  Object.assign(renderer.environment.worldOverlay, {
    enabled: false,
    texture: overlay,
    minX: -4,
    minZ: -4,
    sizeX: 8,
    sizeZ: 8,
  });
}
