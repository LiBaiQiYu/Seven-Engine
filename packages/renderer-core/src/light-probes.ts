import { type ColorLike, type Vec3Like, clamp } from '@ure/math';

/**
 * 3D Irradiance Light Probe Volume & L2 Spherical Harmonics (9 RGB bands + sky visibility)
 * for real-time Global Illumination color bleeding and indoor specular occlusion (ADR-0021).
 */

/** Floats per probe: 9 SH bands × 3 RGB channels (27) + 1 sky-visibility scalar = 28 floats. */
export const SH_FLOATS_PER_PROBE = 28;
/** Compact GPU atlas packing: 4 RGBA8 texels per probe (`L0 + L1x + L1y + L1z + L2_0 + skyVis`). */
export const PROBE_ATLAS_TEXELS_PER_PROBE = 4;
/** Maximum HDR radiance representable in compact RGBA8 perceptual probe encoding. */
export const PROBE_MAX_HDR_RADIANCE = 6.0;

// Real spherical harmonics basis normalization constants (Ramamoorthi & Hanrahan 2001)
const SH_C0 = 0.28209479;
const SH_C1 = 0.48860251;
const SH_C2_0 = 1.09254843;
const SH_C2_1 = 0.31539157;
const SH_C2_2 = 0.54627422;

// Cosine irradiance lobe convolution factors (A0 = pi, A1 = 2pi/3, A2 = pi/4, normalized by 1/pi)
const IRR_A0 = 1.0;
const IRR_A1 = 2.0 / 3.0;
const IRR_A2 = 0.25;

export interface IrradianceVolumeDesc {
  readonly id?: string | undefined;
  readonly boundsMin: Vec3Like;
  readonly boundsMax: Vec3Like;
  readonly gridX: number;
  readonly gridY: number;
  readonly gridZ: number;
}

export interface IrradianceVolume {
  readonly id: string;
  readonly boundsMin: { x: number; y: number; z: number };
  readonly boundsMax: { x: number; y: number; z: number };
  readonly gridX: number;
  readonly gridY: number;
  readonly gridZ: number;
  /** Contiguous `gridX * gridY * gridZ * 28` float buffer (`9×3 SH + skyVis`). */
  readonly probes: Float32Array;
  /** Packed RGBA8 atlas (`width = gridX * 4`, `height = gridY * gridZ`) ready for GPU upload. */
  readonly atlasData: Uint8Array;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  /** Monotonic version counter bumped whenever probes are baked/edited to trigger lazy GPU re-upload. */
  version: number;
}

export interface LightProbeGiConfig {
  /** Master switch (default `false` so scenes without a probe volume pay zero overhead). */
  enabled: boolean;
  /** Diffuse indirect GI bounce multiplier (`0..2.5`, default `1.0`). */
  intensity: number;
  /** How strongly indoor `skyVisibility` attenuates outdoor sky specular IBL (`0..1`, default `0.75`). */
  specularOcclusion: number;
  /** Active 3D irradiance probe volume, or `null` when disabled. */
  volume: IrradianceVolume | null;
}

export function createDefaultLightProbeGiConfig(): LightProbeGiConfig {
  return {
    enabled: false,
    intensity: 1.0,
    specularOcclusion: 0.75,
    volume: null,
  };
}

export function createIrradianceVolume(desc: IrradianceVolumeDesc): IrradianceVolume {
  const gx = Math.max(2, Math.min(32, Math.floor(desc.gridX)));
  const gy = Math.max(2, Math.min(16, Math.floor(desc.gridY)));
  const gz = Math.max(2, Math.min(32, Math.floor(desc.gridZ)));
  const count = gx * gy * gz;
  const atlasWidth = gx * PROBE_ATLAS_TEXELS_PER_PROBE;
  const atlasHeight = gy * gz;

  return {
    id: desc.id ?? 'ure-irradiance-volume',
    boundsMin: { x: desc.boundsMin.x, y: desc.boundsMin.y, z: desc.boundsMin.z },
    boundsMax: {
      x: Math.max(desc.boundsMin.x + 0.5, desc.boundsMax.x),
      y: Math.max(desc.boundsMin.y + 0.5, desc.boundsMax.y),
      z: Math.max(desc.boundsMin.z + 0.5, desc.boundsMax.z),
    },
    gridX: gx,
    gridY: gy,
    gridZ: gz,
    probes: new Float32Array(count * SH_FLOATS_PER_PROBE),
    atlasData: new Uint8Array(atlasWidth * atlasHeight * 4),
    atlasWidth,
    atlasHeight,
    version: 0,
  };
}

/** Return world-space center of probe `(ix, iy, iz)` inside `volume`. */
export function getProbeWorldPosition(
  volume: IrradianceVolume,
  ix: number,
  iy: number,
  iz: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const fx = volume.gridX > 1 ? ix / (volume.gridX - 1) : 0.5;
  const fy = volume.gridY > 1 ? iy / (volume.gridY - 1) : 0.5;
  const fz = volume.gridZ > 1 ? iz / (volume.gridZ - 1) : 0.5;
  out.x = volume.boundsMin.x + (volume.boundsMax.x - volume.boundsMin.x) * fx;
  out.y = volume.boundsMin.y + (volume.boundsMax.y - volume.boundsMin.y) * fy;
  out.z = volume.boundsMin.z + (volume.boundsMax.z - volume.boundsMin.z) * fz;
  return out;
}

/** Clear one probe's 28-float slot at `offset` in `probes`. */
export function shClear(probes: Float32Array, offset: number): void {
  for (let i = 0; i < SH_FLOATS_PER_PROBE; i++) probes[offset + i] = 0;
}

/** Project a directional radiance sample `(dx, dy, dz)` (unit vector toward source) into L2 SH. */
export function shAddDirectionalSample(
  probes: Float32Array,
  offset: number,
  dx: number,
  dy: number,
  dz: number,
  r: number,
  g: number,
  b: number,
  weight: number = 1.0,
): void {
  const b0 = SH_C0 * weight;
  const b1 = SH_C1 * dy * weight;
  const b2 = SH_C1 * dz * weight;
  const b3 = SH_C1 * dx * weight;
  const b4 = SH_C2_0 * dx * dy * weight;
  const b5 = SH_C2_0 * dy * dz * weight;
  const b6 = SH_C2_1 * (3 * dy * dy - 1) * weight;
  const b7 = SH_C2_0 * dx * dz * weight;
  const b8 = SH_C2_2 * (dx * dx - dz * dz) * weight;

  const basis = [b0, b1, b2, b3, b4, b5, b6, b7, b8];
  for (let band = 0; band < 9; band++) {
    const k = basis[band] ?? 0;
    const i = offset + band * 3;
    probes[i] = (probes[i] ?? 0) + r * k;
    probes[i + 1] = (probes[i + 1] ?? 0) + g * k;
    probes[i + 2] = (probes[i + 2] ?? 0) + b * k;
  }
}

/** Add an analytical upper-sky / lower-ground hemisphere irradiance directly into L2 SH. */
export function shAddHemisphere(
  probes: Float32Array,
  offset: number,
  skyColor: ColorLike,
  groundColor: ColorLike,
  intensity: number,
): void {
  // Analytical projection of hemi(y) = mix(ground, sky, 0.5 + 0.5*y) onto normalized SH
  const avgR = (skyColor.r + groundColor.r) * 0.5 * intensity;
  const avgG = (skyColor.g + groundColor.g) * 0.5 * intensity;
  const avgB = (skyColor.b + groundColor.b) * 0.5 * intensity;
  const diffR = (skyColor.r - groundColor.r) * 0.5 * intensity;
  const diffG = (skyColor.g - groundColor.g) * 0.5 * intensity;
  const diffB = (skyColor.b - groundColor.b) * 0.5 * intensity;

  const c0 = 1 / SH_C0;
  const c1 = 1 / (SH_C1 * 2);
  probes[offset] = (probes[offset] ?? 0) + avgR * c0;
  probes[offset + 1] = (probes[offset + 1] ?? 0) + avgG * c0;
  probes[offset + 2] = (probes[offset + 2] ?? 0) + avgB * c0;
  // Band 1 is Y dipole
  probes[offset + 3] = (probes[offset + 3] ?? 0) + diffR * c1;
  probes[offset + 4] = (probes[offset + 4] ?? 0) + diffG * c1;
  probes[offset + 5] = (probes[offset + 5] ?? 0) + diffB * c1;
}

/** Evaluate full 9-band L2 SH diffuse irradiance at surface normal `N` (unit vector). */
export function shEvaluateIrradiance(
  probes: Float32Array,
  offset: number,
  nx: number,
  ny: number,
  nz: number,
  out: { r: number; g: number; b: number },
): { r: number; g: number; b: number } {
  const y0 = SH_C0 * IRR_A0;
  const y1 = SH_C1 * IRR_A1 * ny;
  const y2 = SH_C1 * IRR_A1 * nz;
  const y3 = SH_C1 * IRR_A1 * nx;
  const y4 = SH_C2_0 * IRR_A2 * nx * ny;
  const y5 = SH_C2_0 * IRR_A2 * ny * nz;
  const y6 = SH_C2_1 * IRR_A2 * (3 * ny * ny - 1);
  const y7 = SH_C2_0 * IRR_A2 * nx * nz;
  const y8 = SH_C2_2 * IRR_A2 * (nx * nx - nz * nz);

  const w = [y0, y1, y2, y3, y4, y5, y6, y7, y8];
  let r = 0;
  let g = 0;
  let b = 0;
  for (let band = 0; band < 9; band++) {
    const k = w[band] ?? 0;
    const i = offset + band * 3;
    r += (probes[i] ?? 0) * k;
    g += (probes[i + 1] ?? 0) * k;
    b += (probes[i + 2] ?? 0) * k;
  }
  out.r = Math.max(0, r);
  out.g = Math.max(0, g);
  out.b = Math.max(0, b);
  return out;
}

function encodePerceptualHdr(val: number): number {
  const norm = clamp(Math.max(0, val) / PROBE_MAX_HDR_RADIANCE, 0, 1);
  return Math.round(Math.sqrt(norm) * 255);
}

function encodeSignedSh(val: number): number {
  const norm = clamp(val / (PROBE_MAX_HDR_RADIANCE * 2) + 0.5, 0, 1);
  return Math.round(norm * 255);
}

/**
 * Pack `volume.probes` into `volume.atlasData` (4 RGBA8 texels per probe: L0, L1x/y/z, L2_0, skyVis)
 * and bump `volume.version` so GPU backends upload the refreshed atlas lazily.
 */
export function packIrradianceVolumeAtlas(volume: IrradianceVolume): void {
  const { gridX, gridY, gridZ, probes, atlasData, atlasWidth } = volume;

  for (let iz = 0; iz < gridZ; iz++) {
    for (let iy = 0; iy < gridY; iy++) {
      const row = iy + iz * gridY;
      for (let ix = 0; ix < gridX; ix++) {
        const probeIdx = ix + (iy + iz * gridY) * gridX;
        const pOff = probeIdx * SH_FLOATS_PER_PROBE;

        // Pre-convolved directional irradiance terms (A0*C0, A1*C1, A2*C2_1)
        const l0r = (probes[pOff] ?? 0) * SH_C0 * IRR_A0;
        const l0g = (probes[pOff + 1] ?? 0) * SH_C0 * IRR_A0;
        const l0b = (probes[pOff + 2] ?? 0) * SH_C0 * IRR_A0;

        const l1yr = (probes[pOff + 3] ?? 0) * SH_C1 * IRR_A1;
        const l1yg = (probes[pOff + 4] ?? 0) * SH_C1 * IRR_A1;
        const l1yb = (probes[pOff + 5] ?? 0) * SH_C1 * IRR_A1;

        const l1zr = (probes[pOff + 6] ?? 0) * SH_C1 * IRR_A1;
        const l1zg = (probes[pOff + 7] ?? 0) * SH_C1 * IRR_A1;
        const l1zb = (probes[pOff + 8] ?? 0) * SH_C1 * IRR_A1;

        const l1xr = (probes[pOff + 9] ?? 0) * SH_C1 * IRR_A1;
        const l1xg = (probes[pOff + 10] ?? 0) * SH_C1 * IRR_A1;
        const l1xb = (probes[pOff + 11] ?? 0) * SH_C1 * IRR_A1;

        // Band 6: vertical zonal harmonic (3*N.y^2 - 1)
        const l2r = (probes[pOff + 18] ?? 0) * SH_C2_1 * IRR_A2;
        const l2g = (probes[pOff + 19] ?? 0) * SH_C2_1 * IRR_A2;
        const l2b = (probes[pOff + 20] ?? 0) * SH_C2_1 * IRR_A2;
        const skyVis = clamp(probes[pOff + 27] ?? 1, 0, 1);

        const basePx = (row * atlasWidth + ix * PROBE_ATLAS_TEXELS_PER_PROBE) * 4;
        // Texel 0: L0.rgb (perceptual sqrt HDR) + L1x.r (signed)
        atlasData[basePx] = encodePerceptualHdr(l0r);
        atlasData[basePx + 1] = encodePerceptualHdr(l0g);
        atlasData[basePx + 2] = encodePerceptualHdr(l0b);
        atlasData[basePx + 3] = encodeSignedSh(l1xr);
        // Texel 1: L1x.gb + L1y.rg
        atlasData[basePx + 4] = encodeSignedSh(l1xg);
        atlasData[basePx + 5] = encodeSignedSh(l1xb);
        atlasData[basePx + 6] = encodeSignedSh(l1yr);
        atlasData[basePx + 7] = encodeSignedSh(l1yg);
        // Texel 2: L1y.b + L1z.rgb
        atlasData[basePx + 8] = encodeSignedSh(l1yb);
        atlasData[basePx + 9] = encodeSignedSh(l1zr);
        atlasData[basePx + 10] = encodeSignedSh(l1zg);
        atlasData[basePx + 11] = encodeSignedSh(l1zb);
        // Texel 3: L2_0.rgb + skyVisibility
        atlasData[basePx + 12] = encodeSignedSh(l2r);
        atlasData[basePx + 13] = encodeSignedSh(l2g);
        atlasData[basePx + 14] = encodeSignedSh(l2b);
        atlasData[basePx + 15] = Math.round(skyVis * 255);
      }
    }
  }

  volume.version++;
}

/** CPU trilinear irradiance query at arbitrary `worldPos` and `normal` (matches GPU shader). */
export function sampleIrradianceVolume(
  volume: IrradianceVolume,
  worldPos: Vec3Like,
  normal: Vec3Like,
  out: { r: number; g: number; b: number; skyVisibility: number },
): { r: number; g: number; b: number; skyVisibility: number } {
  const { boundsMin, boundsMax, gridX, gridY, gridZ, probes } = volume;
  const fx = clamp((worldPos.x - boundsMin.x) / Math.max(1e-4, boundsMax.x - boundsMin.x), 0, 1);
  const fy = clamp((worldPos.y - boundsMin.y) / Math.max(1e-4, boundsMax.y - boundsMin.y), 0, 1);
  const fz = clamp((worldPos.z - boundsMin.z) / Math.max(1e-4, boundsMax.z - boundsMin.z), 0, 1);

  const gx = fx * (gridX - 1);
  const gy = fy * (gridY - 1);
  const gz = fz * (gridZ - 1);
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const z0 = Math.floor(gz);
  const x1 = Math.min(gridX - 1, x0 + 1);
  const y1 = Math.min(gridY - 1, y0 + 1);
  const z1 = Math.min(gridZ - 1, z0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;
  const tz = gz - z0;

  let r = 0;
  let g = 0;
  let b = 0;
  let skyVis = 0;
  const tmp = { r: 0, g: 0, b: 0 };

  for (let dz = 0; dz <= 1; dz++) {
    const wz = dz === 0 ? 1 - tz : tz;
    const iz = dz === 0 ? z0 : z1;
    for (let dy = 0; dy <= 1; dy++) {
      const wy = dy === 0 ? 1 - ty : ty;
      const iy = dy === 0 ? y0 : y1;
      for (let dx = 0; dx <= 1; dx++) {
        const w = (dx === 0 ? 1 - tx : tx) * wy * wz;
        const ix = dx === 0 ? x0 : x1;
        const off = (ix + (iy + iz * gridY) * gridX) * SH_FLOATS_PER_PROBE;
        shEvaluateIrradiance(probes, off, normal.x, normal.y, normal.z, tmp);
        r += tmp.r * w;
        g += tmp.g * w;
        b += tmp.b * w;
        skyVis += (probes[off + 27] ?? 1) * w;
      }
    }
  }

  out.r = r;
  out.g = g;
  out.b = b;
  out.skyVisibility = skyVis;
  return out;
}
