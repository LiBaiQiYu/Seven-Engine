import type { TextureDesc } from './handles';

/**
 * Procedural CPU texture generators (checkerboard albedo, beveled tile normal map)
 * for M2 PBR material testing and prototyping without external image dependencies.
 */

export function createCheckerTextureDesc(
  id: string,
  size: number = 64,
  squares: number = 8,
  colorA: readonly [number, number, number, number] = [230, 234, 240, 255],
  colorB: readonly [number, number, number, number] = [74, 88, 112, 255],
): TextureDesc {
  const data = new Uint8Array(size * size * 4);
  const cell = Math.max(1, Math.floor(size / squares));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const useA = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) === 0;
      const c = useA ? colorA : colorB;
      const idx = (y * size + x) * 4;
      data[idx] = c[0];
      data[idx + 1] = c[1];
      data[idx + 2] = c[2];
      data[idx + 3] = c[3];
    }
  }
  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
    data,
  };
}

/**
 * Generate a crisp tangent-space beveled-panel normal map (`RGBA8`, neutral = `(128, 128, 255)`).
 */
export function createBevelNormalMapDesc(
  id: string,
  size: number = 128,
  tiles: number = 4,
  strength: number = 2.0,
): TextureDesc {
  const heights = new Float32Array(size * size);
  const tileSize = size / tiles;
  const bevel = tileSize * 0.16;

  for (let y = 0; y < size; y++) {
    const ty = y % tileSize;
    const dy = Math.min(ty, tileSize - 1 - ty);
    for (let x = 0; x < size; x++) {
      const tx = x % tileSize;
      const dx = Math.min(tx, tileSize - 1 - tx);
      const edgeDist = Math.min(dx, dy);
      const h = edgeDist < bevel ? edgeDist / bevel : 1.0;
      heights[y * size + x] = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;

      const hL = heights[y * size + xPrev] ?? 0;
      const hR = heights[y * size + xNext] ?? 0;
      const hD = heights[yPrev * size + x] ?? 0;
      const hU = heights[yNext * size + x] ?? 0;

      const nx = (hL - hR) * strength;
      const ny = (hD - hU) * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
    data,
  };
}
