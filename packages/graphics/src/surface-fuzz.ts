import {
  MeshSurfaceSampler,
  type Mesh,
  type SurfacePixelBuffer,
  type SurfaceSample,
  createSurfaceSample,
  samplePixelBuffer,
} from '@ure/geometry';
import { Vector3, type ColorLike, type Vec3Like } from '@ure/math';
import {
  type MaterialShaderExtension,
  SURFACE_STRAND_FLOATS,
  type SurfaceStrandBatch,
  packSurfaceStrand,
} from '@ure/renderer-core/material';

/** Per-sample strand customization output written into a reusable scratch object. */
export interface SurfaceFuzzStrandParams {
  length: number;
  halfWidth: number;
  /** Offset along the surface normal before emitting the root (e.g. `-0.0008` to embed roots). */
  rootEmbed: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  r: number;
  g: number;
  b: number;
  tipBoost: number;
}

export interface CreateSurfaceFuzzOptions {
  readonly id: string;
  readonly mesh: Mesh;
  readonly primitiveIndex?: number | undefined;
  /** Target number of emitted strands / micro-cards. */
  readonly count: number;
  /** Deterministic PRNG seed (default `31`). */
  readonly seed?: number | undefined;
  /** Maximum sampling attempts factor before stopping early (default `4`). */
  readonly maxAttemptsMultiplier?: number | undefined;
  /** Optional decoded RGBA8 base color buffer for UV-driven tinting or moss masking. */
  readonly colorMap?: SurfacePixelBuffer | null | undefined;
  /** Optional per-triangle area weight multiplier (return `<= 0` to skip a triangle). */
  readonly triangleWeight?:
    ((triangleIndex: number, area: number, centroid: Vec3Like) => number) | undefined;
  /**
   * Optional per-sample acceptance & styling callback. Return `false` to reject the sample.
   * When omitted, emits uniform short velvet strands using `colorMap` (or neutral olive).
   */
  readonly configureStrand?:
    | ((
        sample: Readonly<SurfaceSample>,
        sampledColor: Readonly<ColorLike> | null,
        rng: () => number,
        emittedIndex: number,
        out: SurfaceFuzzStrandParams,
      ) => boolean)
    | undefined;
  readonly lodNear?: number | undefined;
  readonly lodFar?: number | undefined;
  readonly minDensity?: number | undefined;
  readonly minPixelWidth?: number | undefined;
  readonly rootOcclusion?: number | undefined;
  readonly tipBrightness?: number | undefined;
  readonly backlitStrength?: number | undefined;
  readonly backlitColor?: ColorLike | undefined;
  readonly roughness?: number | undefined;
  readonly receiveShadow?: boolean | undefined;
  readonly shaderExtension?: MaterialShaderExtension | null | undefined;
  readonly version?: number | undefined;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a compact GPU-instanced `SurfaceStrandBatch` by area-weighted sampling of a `@ure/geometry`
 * `Mesh` (optionally guided by a decoded RGBA8 `colorMap` buffer, `ADR-0133`).
 */
export function createSurfaceFuzz(options: CreateSurfaceFuzzOptions): SurfaceStrandBatch | null {
  const targetCount = Math.max(0, Math.floor(options.count));
  if (targetCount <= 0) return null;
  const sampler = MeshSurfaceSampler.fromMesh(options.mesh, options.primitiveIndex ?? 0, {
    seed: options.seed ?? 31,
    triangleWeight: options.triangleWeight,
  });
  if (!sampler) return null;

  const rng = createMulberry32(options.seed ?? 31);
  const sample = createSurfaceSample();
  const texColor: ColorLike = { r: 1, g: 1, b: 1, a: 1 };
  const colorMap = options.colorMap && sampler.hasUv ? options.colorMap : null;
  const maxAttempts = targetCount * Math.max(1, Math.floor(options.maxAttemptsMultiplier ?? 4));
  const buffer = new Float32Array(targetCount * SURFACE_STRAND_FLOATS);
  const params: SurfaceFuzzStrandParams = {
    length: 0.008,
    halfWidth: 0.0008,
    rootEmbed: -0.0006,
    dirX: 0,
    dirY: 1,
    dirZ: 0,
    r: 0.12,
    g: 0.16,
    b: 0.05,
    tipBoost: 1.25,
  };

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let emitted = 0;

  for (let attempt = 0; emitted < targetCount && attempt < maxAttempts; attempt++) {
    sampler.sample(sample, rng);
    const sampledCol = colorMap
      ? samplePixelBuffer(colorMap, sample.uv.x, sample.uv.y, texColor)
      : null;

    params.length = 0.005 + rng() * 0.008;
    params.halfWidth = 0.0006 + rng() * 0.0006;
    params.rootEmbed = -0.0006;
    params.dirX = sample.normal.x;
    params.dirY = sample.normal.y;
    params.dirZ = sample.normal.z;
    if (sampledCol) {
      params.r = sampledCol.r;
      params.g = sampledCol.g;
      params.b = sampledCol.b;
    } else {
      params.r = 0.08 + 0.12 * rng();
      params.g = 0.12 + 0.18 * rng();
      params.b = 0.03 + 0.04 * rng();
    }
    params.tipBoost = 1.25;

    if (options.configureStrand) {
      if (!options.configureStrand(sample, sampledCol, rng, emitted, params)) continue;
    }
    const lenSq = params.dirX * params.dirX + params.dirY * params.dirY + params.dirZ * params.dirZ;
    if (lenSq < 1e-10 || params.length <= 0) continue;
    const invLen = 1 / Math.sqrt(lenSq);
    const px = sample.position.x + sample.normal.x * params.rootEmbed;
    const py = sample.position.y + sample.normal.y * params.rootEmbed;
    const pz = sample.position.z + sample.normal.z * params.rootEmbed;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (pz < minZ) minZ = pz;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (pz > maxZ) maxZ = pz;

    packSurfaceStrand(
      buffer,
      emitted,
      px,
      py,
      pz,
      params.length,
      params.dirX * invLen,
      params.dirY * invLen,
      params.dirZ * invLen,
      params.halfWidth,
      params.r,
      params.g,
      params.b,
      params.tipBoost,
    );
    emitted++;
  }

  if (emitted === 0) return null;
  const instanceData =
    emitted === targetCount ? buffer : buffer.subarray(0, emitted * SURFACE_STRAND_FLOATS);
  const lodCenter = new Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);

  return {
    id: options.id,
    instanceData,
    instanceCount: emitted,
    lodCenter,
    lodNear: options.lodNear,
    lodFar: options.lodFar,
    minDensity: options.minDensity,
    minPixelWidth: options.minPixelWidth,
    rootOcclusion: options.rootOcclusion,
    tipBrightness: options.tipBrightness,
    backlitStrength: options.backlitStrength,
    backlitColor: options.backlitColor,
    roughness: options.roughness,
    receiveShadow: options.receiveShadow,
    shaderExtension: options.shaderExtension ?? null,
    version: options.version ?? 1,
  };
}
