import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';

/**
 * Procedural anti-aliased textures for Enigma Q/W/E/D Dota 2-inspired void VFX.
 * Identical RGBA8 data on WebGL2 and WebGPU, zero external asset dependencies.
 */

export interface VoidTextureAtlas {
  readonly nebulaDisc: TextureHandle;
  readonly nebulaAbyss: TextureHandle;
  readonly maleficeRuneRing: TextureHandle;
  readonly voidHexShield: TextureHandle;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    sum += amp * valueNoise(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Polar-UV nebula texture specifically mapped to `TerrainDiscMesh` (u = angle 0..1, v = radius 0..1).
 * Because u wraps seamlessly around the azimuth, sampling uses `(cos(a), sin(a))` in noise space
 * so there is ZERO seam across u = 0 / u = 1.
 */
function createPolarNebulaTexture(
  renderer: ForwardRenderer,
  id: string,
  size: number,
  isAbyssBase: boolean,
): TextureHandle {
  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const r = (py + 0.5) / size; // 0 center -> 1 rim
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const ang = u * Math.PI * 2;
      const swirl = ang + r * (isAbyssBase ? -3.6 : 5.2);
      const sx = Math.cos(swirl) * r * (isAbyssBase ? 2.8 : 3.6);
      const sy = Math.sin(swirl) * r * (isAbyssBase ? 2.8 : 3.6);
      const n1 = fbm(sx + 4.3, sy + 2.1);
      const n2 = fbm(sx * 1.9 - 2.7, sy * 1.9 + 6.4);

      const o = (py * size + px) * 4;
      if (isAbyssBase) {
        const edgeFade = smoothstep(1.0, 0.72, r);
        const coreSink = 0.45 + 0.55 * smoothstep(0.0, 0.42, r);
        const wisps = Math.pow(clamp01(n1 * 0.7 + n2 * 0.45), 1.35);
        const rimGlow = Math.exp(-Math.pow((r - 0.91) * 14, 2)) * 0.55;
        const alpha = clamp01((0.36 + wisps * 0.44 + rimGlow) * edgeFade * coreSink);
        data[o] = Math.round(clamp01(0.06 + rimGlow * 0.42 + wisps * 0.14) * 255);
        data[o + 1] = Math.round(clamp01(0.02 + rimGlow * 0.12 + wisps * 0.04) * 255);
        data[o + 2] = Math.round(clamp01(0.14 + rimGlow * 0.75 + wisps * 0.34) * 255);
        data[o + 3] = Math.round(alpha * 255);
      } else {
        const arms = Math.pow(Math.max(0, Math.cos(ang * 3 - r * 7.8 + n1 * 3.1) * 0.5 + 0.5), 2.2);
        const crack =
          Math.pow(clamp01(1 - Math.abs(n2 - 0.5) * 6.5), 2.4) * smoothstep(0.12, 0.4, r);
        const outerRim = Math.exp(-Math.pow((r - 0.95) * 18, 2)) * 0.9;
        const innerFade = smoothstep(0.0, 0.14, r);
        const outerFade = smoothstep(1.0, 0.88, r);
        const energy = clamp01(
          (arms * (0.45 + n1 * 0.55) * 0.82 + crack * 0.65) * innerFade * outerFade + outerRim,
        );
        const star = hash2(px * 0.73, py * 0.91) > 0.9965 && r > 0.15 && r < 0.92 ? 1.0 : 0.0;
        const cr = clamp01(0.46 * energy + crack * 0.45 + star * 0.95);
        const cg = clamp01(0.14 * energy + crack * 0.22 + star * 0.78);
        const cb = clamp01(0.95 * energy + outerRim * 0.55 + star * 1.0);
        const a = clamp01(energy * 0.85 + star * 0.9);
        data[o] = Math.round(cr * 255);
        data[o + 1] = Math.round(cg * 255);
        data[o + 2] = Math.round(cb * 255);
        data[o + 3] = Math.round(a * 255);
      }
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'repeat',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 4,
    data,
  });
}

function createMaleficeRuneRingTexture(renderer: ForwardRenderer, id: string): TextureHandle {
  const width = 256;
  const height = 64;
  const data = new Uint8Array(width * height * 4);
  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const cellU = (u * 8) % 1;
      const edgeTop = Math.exp(-Math.pow((v - 0.82) * 14, 2));
      const edgeBot = Math.exp(-Math.pow((v - 0.18) * 14, 2));
      const band = smoothstep(0.12, 0.26, v) * smoothstep(0.88, 0.74, v) * 0.18;
      // Arcane glyph bars & diamond locks repeated 8x around the shackle ring
      const bar =
        Math.exp(-Math.pow((cellU - 0.5) * 10, 2)) *
        smoothstep(0.24, 0.34, v) *
        smoothstep(0.76, 0.66, v);
      const diag =
        Math.exp(-Math.pow((Math.abs(cellU - 0.5) * 1.4 - Math.abs(v - 0.5)) * 12, 2)) *
        smoothstep(0.16, 0.28, v) *
        smoothstep(0.84, 0.72, v);
      const gap = 1 - smoothstep(0.92, 0.98, Math.abs(cellU - 0.5) * 2) * 0.8;
      const a = clamp01((edgeTop * 0.95 + edgeBot * 0.72 + band + bar * 0.75 + diag * 0.65) * gap);
      const o = (py * width + px) * 4;
      const c = Math.round(a * 255);
      data[o] = c;
      data[o + 1] = c;
      data[o + 2] = c;
      data[o + 3] = c;
    }
  }
  return renderer.uploadTexture({
    id,
    width,
    height,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'repeat',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 4,
    data,
  });
}

function createVoidHexShieldTexture(renderer: ForwardRenderer, id: string): TextureHandle {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const sx = u * 8.0;
      const sy = v * 4.0;
      const row = Math.floor(sy);
      const lx = (sx + (row % 2) * 0.5) % 1;
      const ly = sy % 1;
      const dx = Math.abs(lx - 0.5) * 2;
      const dy = Math.abs(ly - 0.5) * 2;
      const hex = Math.max(dx * 0.866 + dy * 0.5, dy);
      const rim = Math.exp(-Math.pow((hex - 0.88) * 18, 2));
      const inner = Math.exp(-Math.pow((hex - 0.68) * 16, 2)) * 0.22;
      // Pole softening so sphere caps don't show harsh pinching
      const latFade = Math.pow(Math.sin(clamp01(v) * Math.PI), 0.55);
      const bandRim = 0.28 * (1 - Math.sin(clamp01(v) * Math.PI));
      const a = clamp01((rim * 0.86 + inner + 0.08 + bandRim) * latFade);
      const o = (py * size + px) * 4;
      const c = Math.round(a * 255);
      data[o] = c;
      data[o + 1] = c;
      data[o + 2] = c;
      data[o + 3] = c;
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'repeat',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 4,
    data,
  });
}

export function createVoidTextureAtlas(renderer: ForwardRenderer): VoidTextureAtlas {
  return {
    nebulaDisc: createPolarNebulaTexture(renderer, 'sw.vfx.void.nebulaDisc', 256, false),
    nebulaAbyss: createPolarNebulaTexture(renderer, 'sw.vfx.void.nebulaAbyss', 256, true),
    maleficeRuneRing: createMaleficeRuneRingTexture(renderer, 'sw.vfx.void.maleficeRuneRing'),
    voidHexShield: createVoidHexShieldTexture(renderer, 'sw.vfx.void.hexShield'),
  };
}
