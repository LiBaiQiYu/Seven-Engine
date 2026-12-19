import { clamp } from '@ure/math';
import { fbm3, ridged3 } from './noise';
import type { SpectralKind } from './simulation';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface RgbaImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface PlanetPbrMaps {
  readonly albedo: RgbaImageData;
  readonly normal: RgbaImageData;
  readonly metallicRoughness: RgbaImageData;
  readonly emissive: RgbaImageData;
}

export interface BasaltSurfaceMaps {
  readonly albedo: RgbaImageData;
  readonly normal: RgbaImageData;
}

function byte(v: number): number {
  return Math.round(clamp(v, 0, 255));
}

function lerp3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Synthesizes a bespoke seamless 3D-noise photosphere emissive map tailored to each spectral type:
 * - `blue-giant` (B2): diamond-white ionized core + sapphire-cyan magnetic plasma channels
 * - `gold-sun` (G2): cellular solar granulation + warm burnished amber lanes + magnetic sunspots
 * - `red-dwarf` (M1): deep dark-ruby super-granules fractured by incandescent copper-gold fissures
 */
export function createStarPhotosphereTexture(
  kind: SpectralKind,
  width = 256,
  height = 128,
): RgbaImageData {
  const data = new Uint8Array(width * height * 4);
  const seedOff = kind === 'blue-giant' ? 1.7 : kind === 'gold-sun' ? 11.3 : 23.9;

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const lat = (0.5 - v) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let px = 0; px < width; px++) {
      const lon = ((px + 0.5) / width) * Math.PI * 2;
      const sx = cosLat * Math.cos(lon);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lon);

      const warp = fbm3(sx * 3.2 + seedOff, sy * 3.2 - seedOff, sz * 3.2 + 4.1, 3) * 0.65;
      const wx = sx * 4.8 + warp;
      const wy = sy * 4.8 - warp * 0.8;
      const wz = sz * 4.8 + warp * 0.6;

      let rgb: [number, number, number];
      if (kind === 'blue-giant') {
        const plasma = fbm3(wx + 2, wy + 5, wz - 3, 4);
        const filaments = ridged3(wx * 1.45, wy * 1.45, wz * 1.45, 3);
        const t = clamp(plasma * 0.58 + filaments * 0.62 - 0.14, 0, 1);
        rgb =
          t < 0.55
            ? lerp3([36, 98, 218], [136, 206, 255], t / 0.55)
            : lerp3([136, 206, 255], [250, 253, 255], (t - 0.55) / 0.45);
      } else if (kind === 'gold-sun') {
        const gran = ridged3(wx * 1.65, wy * 1.65, wz * 1.65, 4);
        const macro = fbm3(sx * 2.5 + 8, sy * 2.5 - 3, sz * 2.5 + 2, 3);
        const spot = clamp((0.31 - macro) / 0.14, 0, 1);
        const t = clamp((gran * 0.82 + macro * 0.32 - 0.1) * (1 - spot * 0.68), 0, 1);
        rgb =
          t < 0.45
            ? lerp3([112, 38, 8], [238, 136, 28], t / 0.45)
            : lerp3([238, 136, 28], [255, 246, 208], (t - 0.45) / 0.55);
      } else {
        const cells = fbm3(wx * 0.95 - 5, wy * 0.95 + 3, wz * 0.95 + 7, 4);
        const cracks = Math.pow(clamp(ridged3(wx * 1.35, wy * 1.35, wz * 1.35, 3), 0, 1), 1.7);
        const t = clamp(cells * 0.35 + cracks * 0.85 - 0.08, 0, 1);
        rgb =
          t < 0.5
            ? lerp3([66, 12, 8], [204, 48, 18], t / 0.5)
            : lerp3([204, 48, 18], [255, 198, 114], (t - 0.5) / 0.5);
      }

      const idx = (py * width + px) * 4;
      data[idx] = byte(rgb[0]);
      data[idx + 1] = byte(rgb[1]);
      data[idx + 2] = byte(rgb[2]);
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * Generates synchronized 4-map PBR textures for Trisolaris in a single seamless 3D spherical pass:
 * - Albedo (abyssal oceans, turquoise shelves, basalt plateaus, ochre highlands, polar frost)
 * - Tangent-space Normal (Sobel height gradients for dramatic tri-solar grazing relief)
 * - Metallic-Roughness (glossy specular oceans catching 3 colored sun glints vs matte rock)
 * - Emissive (tectonic magma rift network that ignites during scorch / Roche disruption)
 */
export function createTrisolaranPlanetMaps(width = 384, height = 192): PlanetPbrMaps {
  const count = width * height;
  const albedo = new Uint8Array(count * 4);
  const normal = new Uint8Array(count * 4);
  const mr = new Uint8Array(count * 4);
  const emissive = new Uint8Array(count * 4);
  const heightField = new Float32Array(count);

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const lat = (0.5 - v) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    const polar = clamp((Math.abs(sinLat) - 0.76) / 0.16, 0, 1);

    for (let px = 0; px < width; px++) {
      const lon = ((px + 0.5) / width) * Math.PI * 2;
      const sx = cosLat * Math.cos(lon);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lon);

      const cont = fbm3(sx * 2.35 + 3.1, sy * 2.35 - 1.7, sz * 2.35 + 5.2, 4);
      const mountain = ridged3(sx * 5.8 - 2.4, sy * 5.8 + 4.1, sz * 5.8 - 1.2, 4);
      const detail = fbm3(sx * 10.5 + 1.1, sy * 10.5 - 3.3, sz * 10.5 + 2.7, 3);
      const riftRaw = ridged3(sx * 4.4 + 9.2, sy * 4.4 - 6.1, sz * 4.4 + 3.5, 3);
      const rift = Math.pow(clamp((riftRaw - 0.48) / 0.42, 0, 1), 3.4);

      const seaLevel = 0.5;
      const isLand = cont >= seaLevel;
      const elev = isLand ? clamp((cont - seaLevel) / 0.34, 0, 1) : 0;
      const hVal = isLand ? 0.12 + elev * 0.55 + mountain * 0.42 - rift * 0.25 : 0.04;
      heightField[py * width + px] = hVal;

      let r: number;
      let g: number;
      let b: number;
      let roughness: number;
      let metallic = 0.04;

      if (!isLand) {
        const shelf = clamp((cont - 0.42) / 0.08, 0, 1);
        r = 12 + shelf * 24;
        g = 38 + shelf * 62;
        b = 84 + shelf * 64;
        roughness = 0.17 + shelf * 0.08;
        metallic = 0.06;
      } else {
        const high = clamp(elev + mountain * 0.35, 0, 1);
        const landRgb =
          high < 0.48
            ? lerp3([62, 54, 48], [148, 102, 68], high / 0.48)
            : lerp3([148, 102, 68], [198, 178, 152], (high - 0.48) / 0.52);
        r = landRgb[0] + (detail - 0.5) * 28;
        g = landRgb[1] + (detail - 0.5) * 22;
        b = landRgb[2] + (detail - 0.5) * 18;
        roughness = 0.88 - high * 0.12;
      }

      if (polar > 0) {
        const ice = clamp(polar + (detail - 0.46) * 0.35, 0, 1);
        r += (224 - r) * ice;
        g += (235 - g) * ice;
        b += (246 - b) * ice;
        roughness += (0.34 - roughness) * ice;
      }

      const idx = (py * width + px) * 4;
      albedo[idx] = byte(r);
      albedo[idx + 1] = byte(g);
      albedo[idx + 2] = byte(b);
      albedo[idx + 3] = 255;

      // glTF 2.0 MetallicRoughness: G = roughness, B = metallic
      mr[idx] = 255;
      mr[idx + 1] = byte(roughness * 255);
      mr[idx + 2] = byte(metallic * 255);
      mr[idx + 3] = 255;

      // Tectonic magma fissures (bright across continents, subtle warm glow along coastal faults)
      const lavaMask = isLand ? rift * 1.15 : rift * 0.25;
      emissive[idx] = byte(lavaMask * 255);
      emissive[idx + 1] = byte(lavaMask * 165);
      emissive[idx + 2] = byte(lavaMask * 75);
      emissive[idx + 3] = 255;
    }
  }

  // Sobel tangent-space normal pass from heightField
  const strength = 5.4;
  for (let py = 0; py < height; py++) {
    const yUp = Math.max(0, py - 1);
    const yDn = Math.min(height - 1, py + 1);
    for (let px = 0; px < width; px++) {
      const xLt = (px - 1 + width) % width;
      const xRt = (px + 1) % width;
      const hL = heightField[py * width + xLt] ?? 0;
      const hR = heightField[py * width + xRt] ?? 0;
      const hU = heightField[yUp * width + px] ?? 0;
      const hD = heightField[yDn * width + px] ?? 0;
      const dx = (hR - hL) * strength;
      const dy = (hD - hU) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (py * width + px) * 4;
      normal[idx] = byte((-dx * inv * 0.5 + 0.5) * 255);
      normal[idx + 1] = byte((dy * inv * 0.5 + 0.5) * 255);
      normal[idx + 2] = byte((inv * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  return {
    albedo: { width, height, data: albedo },
    normal: { width, height, data: normal },
    metallicRoughness: { width, height, data: mr },
    emissive: { width, height, data: emissive },
  };
}

/** Seamless swirling cyclone & trade-wind cloud map for the 3D atmospheric shell. */
export function createPlanetCloudTexture(width = 384, height = 192): RgbaImageData {
  const data = new Uint8Array(width * height * 4);
  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const lat = (0.5 - v) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let px = 0; px < width; px++) {
      const lon = ((px + 0.5) / width) * Math.PI * 2;
      // Zonal Coriolis swirl shear along latitude
      const swirl = sinLat * 1.45;
      const sx = cosLat * Math.cos(lon + swirl);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lon + swirl);

      const n1 = fbm3(sx * 3.8 + 14.2, sy * 5.8 - 2.1, sz * 3.8 + 7.6, 4);
      const n2 = fbm3(sx * 8.4 - 4.7, sy * 9.2 + 6.3, sz * 8.4 - 9.1, 3);
      const density = clamp((n1 * 0.72 + n2 * 0.34 - 0.54) * 3.2, 0, 1);
      const idx = (py * width + px) * 4;
      data[idx] = 246;
      data[idx + 1] = 249;
      data[idx + 2] = 255;
      data[idx + 3] = byte(density * 215);
    }
  }
  return { width, height, data };
}

/** Dedicated alien volcanic basalt & cracked desert crust texture pair for Surface Sky View. */
export function createBasaltSurfaceMaps(size = 256): BasaltSurfaceMaps {
  const count = size * size;
  const albedo = new Uint8Array(count * 4);
  const normal = new Uint8Array(count * 4);
  const heights = new Float32Array(count);

  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      // Torus-embedded 3D coordinates for seamless 2D tiling
      const tx = Math.cos(u) * 2.2;
      const ty = Math.sin(u) * 2.2;
      const tz = Math.cos(v) * 2.2 + Math.sin(v) * 1.1;
      const base = fbm3(tx + 4, ty - 2, tz + 6, 4);
      const crack = ridged3(tx * 2.3 - 5, ty * 2.3 + 7, tz * 2.3, 3);
      const h = base * 0.65 + crack * 0.35;
      heights[y * size + x] = h;

      const rgb = lerp3([38, 30, 28], [134, 86, 56], clamp(h * 1.15 - 0.1, 0, 1));
      const idx = (y * size + x) * 4;
      albedo[idx] = byte(rgb[0]);
      albedo[idx + 1] = byte(rgb[1]);
      albedo[idx + 2] = byte(rgb[2]);
      albedo[idx + 3] = 255;
    }
  }

  for (let y = 0; y < size; y++) {
    const yU = (y - 1 + size) % size;
    const yD = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xL = (x - 1 + size) % size;
      const xR = (x + 1) % size;
      const dx = ((heights[y * size + xR] ?? 0) - (heights[y * size + xL] ?? 0)) * 4.5;
      const dy = ((heights[yD * size + x] ?? 0) - (heights[yU * size + x] ?? 0)) * 4.5;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      normal[idx] = byte((-dx * inv * 0.5 + 0.5) * 255);
      normal[idx + 1] = byte((dy * inv * 0.5 + 0.5) * 255);
      normal[idx + 2] = byte((inv * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  return {
    albedo: { width: size, height: size, data: albedo },
    normal: { width: size, height: size, data: normal },
  };
}

/** Astronomical optical diffraction flare sprite: clean radial atmosphere + delicate 4-point star cross. */
export function createOpticalFlareSprite(size = 128): RgbaImageData {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const edge = clamp(1 - r, 0, 1);
      // Smooth quartic window guarantees zero visible circular cutoff at billboard boundary
      const window = edge * edge * edge;
      const radial = Math.exp(-r * r * 6.5) * 0.78 + Math.pow(edge, 3.8) * 0.24;
      const spikeH = Math.exp(-Math.abs(dy) * 38) * Math.exp(-Math.abs(dx) * 4.2) * 0.45;
      const spikeV = Math.exp(-Math.abs(dx) * 38) * Math.exp(-Math.abs(dy) * 4.2) * 0.36;
      const alpha = clamp((radial + spikeH + spikeV) * window, 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = byte(alpha * 255);
    }
  }
  return { width: size, height: size, data };
}

/** Ultra-smooth Gaussian radial glow for deep-space stars, nebula wisps, and Roche plumes. */
export function createSoftGlowSprite(size = 96): RgbaImageData {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const edge = clamp(1 - r, 0, 1);
      const alpha = clamp((Math.exp(-r * r * 10.5) * 0.8 + edge * edge * 0.24) * edge, 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = byte(alpha * 255);
    }
  }
  return { width: size, height: size, data };
}

/** Pure 1D vertical exponential horizon-mist ramp (horizontal-invariant -> zero spots, zero upper seam). */
export function createHorizonGradientTexture(height = 64): RgbaImageData {
  const width = 4;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    // v = 0 at zenith (+86 deg, strictly 0 alpha) -> v = 1 at horizon (-1 deg, soft peak then feather)
    const v = (y + 0.5) / height;
    const skyFade = Math.pow(clamp((v - 0.45) / 0.55, 0, 1), 3.6);
    const groundFeather = clamp((1 - v) * 14, 0, 1);
    const alpha = clamp(skyFade * groundFeather, 0, 1);
    const aByte = byte(alpha * 255);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Premultiply RGB by alpha so additive blending fades cleanly to 0 at zenith on both WebGPU & WebGL2
      data[idx] = aByte;
      data[idx + 1] = aByte;
      data[idx + 2] = aByte;
      data[idx + 3] = aByte;
    }
  }
  return { width, height, data };
}

/**
 * Razor-sharp astronomical pinpoint star sprite with tiny crystalline diffraction cross
 * (replaces puffy Gaussian blobs for background stars).
 */
export function createPinpointStarSprite(size = 64): RgbaImageData {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r2 = nx * nx + ny * ny;
      const r = Math.sqrt(r2);
      const edgeWindow = clamp(1 - r, 0, 1);
      const w2 = edgeWindow * edgeWindow;
      // Compact diamond core + crisp 4-point star glint (avoids mipmap extinction on tiny quads)
      const core = Math.exp(-r2 * 18.0);
      const spikeH = Math.exp(-Math.abs(ny) * 18.0) * Math.exp(-Math.abs(nx) * 3.4);
      const spikeV = Math.exp(-Math.abs(nx) * 18.0) * Math.exp(-Math.abs(ny) * 3.4);
      const intensity = clamp((core + (spikeH + spikeV) * 0.42) * w2, 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = byte(intensity * 255);
    }
  }
  return { width: size, height: size, data };
}

/**
 * Seamless 360-degree equirectangular Deep-Space Cosmic Panorama:
 * - Tilted Milky Way galactic band with warm core bulge & sapphire outer arms
 * - Domain-warped dark molecular dust rifts (Great Rift) carved through star clouds
 * - Organic lacy emission nebula filaments (teal O-III & rose-violet H-alpha, zero circular spots)
 * - Baked micro-star dust field attenuated naturally by dark dust lanes
 */
export function createCosmicSkyTexture(width = 768, height = 384): RgbaImageData {
  const data = new Uint8Array(width * height * 4);
  // Orient Milky Way diagonally across the default camera view (yaw=0.58, pitch=0.40)
  const cx = Math.cos(-0.34);
  const sx = Math.sin(-0.34);
  const cz = Math.cos(0.46);
  const sz = Math.sin(0.46);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dx = Math.cos(theta) * sinPhi;
      const dy = cosPhi;
      const dz = Math.sin(theta) * sinPhi;

      // Rotate into galactic coordinates (gx, gy, gz) where gy = galactic latitude
      const rx = dx * cz - dy * sz;
      const ry0 = dx * sz + dy * cz;
      const gy = ry0 * cx - dz * sx;
      const gz = ry0 * sx + dz * cx;
      const gx = rx;

      // Low-frequency domain warp for natural irregular Milky Way silhouette
      const warpA = fbm3(gx * 2.1 + 11.4, gy * 2.1 - 3.7, gz * 2.1 + 6.2, 3) - 0.5;
      const warpB = fbm3(gx * 3.4 - 5.1, gy * 3.4 + 9.3, gz * 3.4 - 2.8, 3) - 0.5;
      const warpedLat = gy + warpA * 0.24 + warpB * 0.08;

      // Galactic plane band & asymmetric golden core bulge facing camera look direction
      const wideBand = Math.exp(-warpedLat * warpedLat * 6.5);
      const tightBand = Math.exp(-warpedLat * warpedLat * 20.0);
      const coreDir = smoothstep(-0.35, 0.9, -gx * 0.52 - gz * 0.85);
      const coreBulge = Math.exp(-warpedLat * warpedLat * 16.0) * (0.25 + 0.75 * coreDir);

      // Billowing star-cloud density
      const cloudMacro = fbm3(
        gx * 3.2 + warpA * 1.3,
        gy * 5.2 + warpB * 0.9,
        gz * 3.2 - warpA * 1.1,
        4,
      );
      const cloudFine = fbm3(
        gx * 7.5 - warpB * 1.2,
        gy * 11.0 + warpA * 1.0,
        gz * 7.5 + warpB * 1.2,
        3,
      );
      const starClouds = smoothstep(0.28, 0.82, cloudMacro * 0.68 + cloudFine * 0.32);

      // Dark molecular dust rifts (Great Rift veins slicing through galactic center)
      const riftRidge = ridged3(
        gx * 4.4 + warpA * 1.6,
        gy * 10.5 + warpB * 1.2,
        gz * 4.4 - warpA * 1.4,
        4,
      );
      const darkRift = smoothstep(0.46, 0.82, riftRidge) * Math.exp(-warpedLat * warpedLat * 30.0);
      const dustTransmit = 1.0 - darkRift * 0.82;

      // Organic lacy emission nebulae filaments (high-contrast ridges, zero circular blobs)
      const nebRegionA = smoothstep(0.42, 0.78, fbm3(gx * 2.4 + 19.2, gy * 3.0, gz * 2.4 - 8.4, 3));
      const nebFilA = Math.pow(
        smoothstep(0.44, 0.9, ridged3(gx * 6.2 + warpA * 1.8, gy * 7.5 + warpB * 1.5, gz * 6.2, 4)),
        2.2,
      );
      const tealFilament = nebRegionA * nebFilA * (0.32 + 0.68 * wideBand);

      const nebRegionB = smoothstep(0.48, 0.82, fbm3(gx * 2.7 - 14.5, gy * 3.2 + 5.1, gz * 2.7, 3));
      const nebFilB = Math.pow(
        smoothstep(
          0.48,
          0.92,
          ridged3(gx * 5.6 - warpB * 1.7, gy * 6.8 - warpA * 1.4, gz * 5.6 + 4.1, 4),
        ),
        2.4,
      );
      const roseFilament = nebRegionB * nebFilB * (0.28 + 0.72 * wideBand);

      // Deep velvety linear HDR space composition (subtle enough that stars & ribbons pop cleanly!)
      const deepVeil = 0.0012 + 0.005 * wideBand * cloudMacro;
      let r = deepVeil * 0.32;
      let g = deepVeil * 0.56;
      let b = deepVeil * 1.35;

      // Deep sapphire-cobalt outer Milky Way spiral arms
      const outerGlow = wideBand * starClouds * dustTransmit * 0.042;
      r += outerGlow * 0.24;
      g += outerGlow * 0.52;
      b += outerGlow * 1.32;

      // Subtle warm amber-gold galactic core & inner dust clouds (rich chroma, never grey fog)
      const coreGlow = (tightBand * 0.45 + coreBulge * 0.85) * starClouds * dustTransmit * 0.048;
      r += coreGlow * 1.32;
      g += coreGlow * 0.78;
      b += coreGlow * 0.38;

      // Delicate teal O-III & deep rose-violet H-alpha lacy nebula filaments
      r += tealFilament * dustTransmit * 0.016 + roseFilament * dustTransmit * 0.068;
      g += tealFilament * dustTransmit * 0.064 + roseFilament * dustTransmit * 0.022;
      b += tealFilament * dustTransmit * 0.095 + roseFilament * dustTransmit * 0.072;

      // Note: ZERO baked pixel stars here (1px equirectangular texels blur into squares under FOV);
      // all crisp pinpoint stars are rendered resolution-independently by the starfield batch.
      const invGamma = 1 / 2.2;
      const idx = (y * width + x) * 4;
      data[idx] = byte(Math.pow(clamp(r, 0, 1), invGamma) * 255);
      data[idx + 1] = byte(Math.pow(clamp(g, 0, 1), invGamma) * 255);
      data[idx + 2] = byte(Math.pow(clamp(b, 0, 1), invGamma) * 255);
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * Domain-warped wispy vapor/plasma cloud sprite (irregular organic tendrils, zero round-dot core).
 */
export function createNebulaVaporSprite(size = 96): RgbaImageData {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r = Math.hypot(nx, ny);
      const radialEnv = Math.pow(clamp(1 - r * 1.06, 0, 1), 2.8);
      const wx = fbm3(nx * 2.4 + 4.1, ny * 2.4 - 2.3, 1.7, 3) - 0.5;
      const wy = fbm3(nx * 2.4 - 7.2, ny * 2.4 + 5.8, 3.1, 3) - 0.5;
      const cloud = fbm3(nx * 3.1 + wx * 1.4, ny * 3.1 + wy * 1.4, 2.2, 4);
      const wisp = smoothstep(0.28, 0.84, cloud) * radialEnv;
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = byte(clamp(wisp, 0, 1) * 255);
    }
  }
  return { width: size, height: size, data };
}

/**
 * Irregular jagged molten-rock debris chunk sprite (angular volcanic silhouette + hot core).
 */
export function createMoltenShardSprite(size = 64): RgbaImageData {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);
      // Compact irregular polygonal volcanic rock silhouette (avoid butterfly lobes)
      const rockRad =
        0.56 +
        0.08 * Math.cos(ang * 2 + 0.6) +
        0.07 * Math.sin(ang * 3 - 0.4) +
        0.05 * Math.cos(ang * 5 + 1.1);
      const edge = smoothstep(rockRad + 0.14, rockRad - 0.08, r);
      const grain = fbm3(nx * 4.5 + 2.1, ny * 4.5 - 3.4, 0.8, 3);
      const heat = clamp((1 - r / Math.max(0.15, rockRad)) * 0.85 + grain * 0.35, 0, 1);
      // Hot white-gold magma core grading to deep volcanic orange-red rocky rim
      const idx = (y * size + x) * 4;
      data[idx] = byte(clamp(0.75 + heat * 0.25, 0, 1) * 255);
      data[idx + 1] = byte(clamp(0.22 + heat * 0.72, 0, 1) * 255);
      data[idx + 2] = byte(clamp(0.06 + heat * heat * 0.58, 0, 1) * 255);
      data[idx + 3] = byte(edge * 255);
    }
  }
  return { width: size, height: size, data };
}
