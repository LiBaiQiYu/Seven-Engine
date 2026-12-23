import {
  type ForwardRenderer,
  type HdrEnvironmentSource,
  bakeHdrEnvironment,
} from '@ure/renderer-core';
import { mulberry32 } from '../bird/util';

/**
 * Procedural out-of-focus forest canopy equirectangular HDR, matching the reference
 * backdrop's soft green bokeh. Baked by the engine's CPU LKG IBL into a prefiltered
 * cubemap + SH irradiance + BRDF LUT so the feathers reflect the same canopy they sit in.
 */
export function createForestHdr(width = 128, height = 64): HdrEnvironmentSource {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const data = new Float32Array(w * h * 4);
  const rng = mulberry32(7);
  const blobs: { x: number; y: number; z: number; r: number; b: number; cos: number }[] = [];
  for (let i = 0; i < 48; i++) {
    const az = (rng() - 0.5) * Math.PI * 2;
    const el = (rng() - 0.35) * 1.2;
    let x = Math.sin(az) * Math.cos(el);
    let y = Math.sin(el);
    let z = -Math.cos(az) * Math.cos(el);
    const l = Math.hypot(x, y, z) || 1;
    x /= l;
    y /= l;
    z /= l;
    const r = 0.06 + rng() * 0.14;
    const b = 0.15 + rng() * 0.6;
    blobs.push({ x, y, z, r, b, cos: Math.cos(r) });
  }
  const hash = (x: number, y: number, z: number) => {
    const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, y: number, z: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    let fx = x - ix;
    let fy = y - iy;
    let fz = z - iz;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    fz = fz * fz * (3 - 2 * fz);
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const x00 = mix(hash(ix, iy, iz), hash(ix + 1, iy, iz), fx);
    const x10 = mix(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), fx);
    const x01 = mix(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), fx);
    const x11 = mix(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), fx);
    return mix(mix(x00, x10, fy), mix(x01, x11, fy), fz);
  };
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const dR = 0.05;
  const dG = 0.12;
  const dB = 0.055;
  const mR = 0.13;
  const mG = 0.32;
  const mB = 0.125;
  const lR = 0.26;
  const lG = 0.48;
  const lB = 0.23;
  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * Math.PI;
    const sinT = Math.sin(theta);
    const dy = Math.cos(theta);
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w - 0.5) * Math.PI * 2;
      const dx = sinT * Math.cos(phi);
      const dz = sinT * Math.sin(phi);
      const n =
        noise(dx * 2.2, dy * 2.2, dz * 2.2) * 0.6 +
        noise(dx * 4.7 - 3.1, dy * 4.7 - 3.1, dz * 4.7 - 3.1) * 0.4;
      const t1 = smooth(0.25, 0.7, n);
      const t2 = smooth(0.62, 0.9, n) * 0.6;
      let r = dR + (mR - dR) * t1;
      let g = dG + (mG - dG) * t1;
      let b = dB + (mB - dB) * t1;
      r += (lR - r) * t2;
      g += (lG - g) * t2;
      b += (lB - b) * t2;
      const up = dy;
      const hScale = 0.55 + (1.15 - 0.55) * smooth(-0.6, 0.7, up);
      r *= hScale;
      g *= hScale;
      b *= hScale;
      // bokeh discs
      for (const bl of blobs) {
        const cd = dx * bl.x + dy * bl.y + dz * bl.z;
        if (cd < bl.cos) continue;
        const a = Math.acos(Math.max(-1, Math.min(1, cd)));
        const disc = 1 - smooth(bl.r * 0.82, bl.r, a);
        const rim = smooth(bl.r * 0.6, bl.r * 0.95, a) * disc;
        const wgt = bl.b * (disc * 0.35 + rim * 0.25);
        r += (lR * 0.5 + 0.06) * wgt;
        g += (lG * 0.5 + 0.08) * wgt;
        b += lB * 0.5 * wgt;
      }
      // environment map: brighter canopy overhead, greyer so plumage keeps its own colours
      const upGlow = 1 + 1.6 * smooth(0.2, 1.0, up);
      r *= upGlow;
      g *= upGlow;
      b *= upGlow;
      const sky = Math.pow(Math.max(up, 0), 6);
      r += 0.5 * sky;
      g += 0.55 * sky;
      b += 0.45 * sky;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = lum + (r - lum) * 0.45;
      g = lum + (g - lum) * 0.45;
      b = lum + (b - lum) * 0.45;
      // slight gain so the canopy carries diffuse fill
      const gain = 2.0;
      const o = (y * w + x) * 4;
      data[o] = r * gain;
      data[o + 1] = g * gain;
      data[o + 2] = b * gain;
      data[o + 3] = 1;
    }
  }
  return { width: w, height: h, data };
}

/** Bakes and binds a forest HDR environment to the renderer's ambient slot. */
export function attachForestEnvironment(renderer: ForwardRenderer): void {
  const source = createForestHdr(128, 64);
  const baked = bakeHdrEnvironment(source, {
    id: 'bird.forest-env',
    cubemapSize: 64,
    mipLevels: 5,
    prefilterSamples: 24,
    brdfLutSize: 32,
    brdfLutSamples: 32,
  });
  const ambient = renderer.environment.ambient;
  ambient.envMap = renderer.uploadCubemap(baked.prefilteredCubemap);
  ambient.brdfLut = renderer.uploadTexture(baked.brdfLut);
  ambient.irradianceSh = baked.irradianceSh;
  ambient.envRotation = 0;
  ambient.multiScatterEnabled = true;
}
