import type { TextureDesc } from '@ure/renderer-core';

/** sRGB-encode a linear channel for a legacy-decoded RGBA8 texture. */
function srgbByte(linear: number): number {
  const x = Math.max(0, Math.min(1, linear));
  const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, s)) * 255);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * 1D eye texture for the eye sphere (uv.x = cos(angle from the eye's outward axis)):
 * near-black pupil/dark limbus with the reference's very dark umber iris ring
 * (`particles.ts` eyeMaterial.onBeforeCompile). The wet canopy reflection is left to
 * the engine's PBR environment specular / IBL.
 */
export function createEyeTextureDesc(): TextureDesc {
  const width = 64;
  const height = 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cos = (x / (width - 1)) * 2 - 1;
      const iris = (1 - smoothstep(0.86, 0.93, cos)) * smoothstep(0.55, 0.7, cos);
      const r = 0.0006 + (0.003 - 0.0006) * iris;
      const g = 0.0007 + (0.0035 - 0.0007) * iris;
      const b = 0.0012 + (0.006 - 0.0012) * iris;
      const o = (y * width + x) * 4;
      data[o] = srgbByte(r);
      data[o + 1] = srgbByte(g);
      data[o + 2] = srgbByte(b);
      data[o + 3] = 255;
    }
  }
  return {
    id: 'bird.eye.tex',
    width,
    height,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  };
}
