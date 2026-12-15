import { EngineError } from '@ure/core';
import { AABB, SeededRandom, Vector3, clamp, smoothstep } from '@ure/math';
import { HeightRange } from './height-range';

export interface HeightmapOptions {
  readonly widthSamples: number;
  readonly depthSamples: number;
  readonly worldWidth: number;
  readonly worldDepth: number;
  readonly heights: Float32Array;
  /** World X coordinate of sample column 0 (default `-worldWidth / 2`). */
  readonly originX?: number | undefined;
  /** World Z coordinate of sample row 0 (default `-worldDepth / 2`). */
  readonly originZ?: number | undefined;
}

export interface ProceduralHeightmapOptions {
  /** Number of grid cells along X/Z (samples = cells + 1). Default `64` (65 samples). */
  readonly cellsX?: number | undefined;
  readonly cellsZ?: number | undefined;
  readonly worldWidth?: number | undefined;
  readonly worldDepth?: number | undefined;
  readonly maxHeight?: number | undefined;
  readonly minHeight?: number | undefined;
  readonly seed?: number | undefined;
  readonly frequency?: number | undefined;
  readonly octaves?: number | undefined;
  /** Optional smooth flat plateau around `(0, 0)` for placing showcase/base objects at `y = plateauHeight`. */
  readonly flatCenterRadius?: number | undefined;
  readonly flatCenterBlend?: number | undefined;
  readonly plateauHeight?: number | undefined;
}

function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * Deterministic Terrain Heightmap with exact triangle-barycentric height queries
 * matching `TerrainMeshBuilder`'s `(0,0)-(0,1)-(1,1)` / `(0,0)-(1,1)-(1,0)` diagonal split
 * (URE-TD-001 §11.2, ADR-0008).
 */
export class Heightmap {
  public readonly widthSamples: number;
  public readonly depthSamples: number;
  public readonly cellsX: number;
  public readonly cellsZ: number;
  public readonly worldWidth: number;
  public readonly worldDepth: number;
  public readonly cellSizeX: number;
  public readonly cellSizeZ: number;
  public readonly originX: number;
  public readonly originZ: number;
  public readonly heights: Float32Array;
  public readonly bounds: AABB;
  public minHeight: number;
  public maxHeight: number;

  private readonly range: HeightRange;
  private editRevision = 0;
  private fullRevision = 0;
  private readonly editedRows = new Map<number, Float64Array>();

  public get revision(): number {
    return this.editRevision;
  }

  /** Closed sample rectangle plus the four one-cell normal sampling strips. */
  public hasEditsSince(revision: number, x0: number, z0: number, x1: number, z1: number): boolean {
    if (revision < this.fullRevision) return true;
    for (let z = Math.max(0, z0 - 1); z <= Math.min(z1 + 1, this.cellsZ); z++) {
      const row = this.editedRows.get(z);
      if (!row || (row[this.widthSamples] ?? 0) <= revision) continue;
      const padding = z >= z0 && z <= z1 ? 1 : 0;
      const end = Math.min(this.cellsX, x1 + padding);
      for (let x = Math.max(0, x0 - padding); x <= end; x++) {
        if ((row[x] ?? 0) > revision) return true;
      }
    }
    return false;
  }

  public constructor(options: HeightmapOptions) {
    if (options.widthSamples < 2 || options.depthSamples < 2) {
      throw new EngineError('Heightmap requires at least 2x2 samples.', {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'terrain',
      });
    }
    const expected = options.widthSamples * options.depthSamples;
    if (options.heights.length < expected) {
      throw new EngineError(
        `Heightmap heights length (${options.heights.length}) is smaller than ${expected}.`,
        { code: 'CONFIGURATION_INVALID', moduleName: 'terrain' },
      );
    }

    this.widthSamples = options.widthSamples;
    this.depthSamples = options.depthSamples;
    this.cellsX = options.widthSamples - 1;
    this.cellsZ = options.depthSamples - 1;
    this.worldWidth = Math.max(1e-3, options.worldWidth);
    this.worldDepth = Math.max(1e-3, options.worldDepth);
    this.cellSizeX = this.worldWidth / this.cellsX;
    this.cellSizeZ = this.worldDepth / this.cellsZ;
    this.originX = options.originX ?? -this.worldWidth * 0.5;
    this.originZ = options.originZ ?? -this.worldDepth * 0.5;
    this.heights = options.heights;
    this.minHeight = Infinity;
    this.maxHeight = -Infinity;
    this.range = new HeightRange(this.heights, this.widthSamples, this.depthSamples);
    this.bounds = new AABB();
    this.scanBounds();
  }

  /** Publish bulk edits made directly to heights, invalidating all chunk variants. */
  public recomputeBounds(): void {
    this.scanBounds();
    this.fullRevision = ++this.editRevision;
    this.editedRows.clear();
  }

  private scanBounds(): void {
    this.range.rebuild();
    this.minHeight = this.range.min;
    this.maxHeight = this.range.max;
    this.bounds.min.set(this.originX, this.minHeight, this.originZ);
    this.bounds.max.set(
      this.originX + this.worldWidth,
      this.maxHeight,
      this.originZ + this.worldDepth,
    );
  }

  public getSample(gx: number, gz: number): number {
    const cx = clamp(gx, 0, this.widthSamples - 1);
    const cz = clamp(gz, 0, this.depthSamples - 1);
    return this.heights[cz * this.widthSamples + cx] ?? 0;
  }

  public setSample(gx: number, gz: number, height: number): void {
    if (
      !Number.isInteger(gx) ||
      !Number.isInteger(gz) ||
      gx < 0 ||
      gx > this.cellsX ||
      gz < 0 ||
      gz > this.cellsZ
    )
      return;
    const index = gz * this.widthSamples + gx;
    const previous = this.heights[index];
    const value = Math.fround(height);
    if (previous === undefined || !Number.isFinite(value) || value === previous) return;
    this.heights[index] = value;
    let row = this.editedRows.get(gz);
    if (!row) {
      row = new Float64Array(this.widthSamples + 1);
      this.editedRows.set(gz, row);
    }
    row[gx] = row[this.widthSamples] = ++this.editRevision;
    this.range.update(gz, previous, value);
    this.bounds.min.y = this.minHeight = this.range.min;
    this.bounds.max.y = this.maxHeight = this.range.max;
  }

  public gridToWorldX(gx: number): number {
    return this.originX + gx * this.cellSizeX;
  }

  public gridToWorldZ(gz: number): number {
    return this.originZ + gz * this.cellSizeZ;
  }

  public containsWorldXZ(x: number, z: number): boolean {
    return (
      x >= this.originX &&
      x <= this.originX + this.worldWidth &&
      z >= this.originZ &&
      z <= this.originZ + this.worldDepth
    );
  }

  /**
   * Exact height query matching the rendered LOD-0 triangle diagonal `(0,0)-(1,1)` (URE-TD-001 §11.2).
   */
  public getHeightAt(worldX: number, worldZ: number): number {
    const gxFloat = clamp((worldX - this.originX) / this.cellSizeX, 0, this.cellsX);
    const gzFloat = clamp((worldZ - this.originZ) / this.cellSizeZ, 0, this.cellsZ);
    const gx = Math.min(Math.floor(gxFloat), this.cellsX - 1);
    const gz = Math.min(Math.floor(gzFloat), this.cellsZ - 1);
    const fx = gxFloat - gx;
    const fz = gzFloat - gz;

    const h00 = this.getSample(gx, gz);
    const h10 = this.getSample(gx + 1, gz);
    const h01 = this.getSample(gx, gz + 1);
    const h11 = this.getSample(gx + 1, gz + 1);

    if (fx <= fz) {
      // Lower-left triangle: (0,0) - (0,1) - (1,1)
      return h00 + fx * (h11 - h01) + fz * (h01 - h00);
    }
    // Upper-right triangle: (0,0) - (1,1) - (1,0)
    return h00 + fx * (h10 - h00) + fz * (h11 - h10);
  }

  /** Smooth central-difference unit surface normal at `(worldX, worldZ)` (always `+Y` hemisphere). */
  public getNormalAt(worldX: number, worldZ: number, out: Vector3 = new Vector3()): Vector3 {
    const epsX = this.cellSizeX * 0.5;
    const epsZ = this.cellSizeZ * 0.5;
    const hL = this.getHeightAt(worldX - epsX, worldZ);
    const hR = this.getHeightAt(worldX + epsX, worldZ);
    const hD = this.getHeightAt(worldX, worldZ - epsZ);
    const hU = this.getHeightAt(worldX, worldZ + epsZ);
    return out.set(-(hR - hL) / (2 * epsX), 1, -(hU - hD) / (2 * epsZ)).normalize();
  }

  /** Construct a Heightmap from 8-bit grayscale or RGBA pixel bytes (reads R channel). */
  public static fromPixels(
    pixels: Uint8Array,
    widthSamples: number,
    depthSamples: number,
    worldWidth: number,
    worldDepth: number,
    minHeight: number = 0,
    maxHeight: number = 10,
    channels: 1 | 3 | 4 = 1,
  ): Heightmap {
    const total = widthSamples * depthSamples;
    const heights = new Float32Array(total);
    const range = maxHeight - minHeight;
    for (let i = 0; i < total; i++) {
      const byteVal = pixels[i * channels] ?? 0;
      heights[i] = minHeight + (byteVal / 255) * range;
    }
    return new Heightmap({ widthSamples, depthSamples, worldWidth, worldDepth, heights });
  }
}

/** Generate a deterministic multi-octave fBm alpine terrain heightmap (optional central plateau). */
export function generateProceduralHeightmap(options: ProceduralHeightmapOptions = {}): Heightmap {
  const cellsX = Math.max(4, options.cellsX ?? 64);
  const cellsZ = Math.max(4, options.cellsZ ?? 64);
  const widthSamples = cellsX + 1;
  const depthSamples = cellsZ + 1;
  const worldWidth = options.worldWidth ?? 48;
  const worldDepth = options.worldDepth ?? 48;
  const minHeight = options.minHeight ?? -0.8;
  const maxHeight = options.maxHeight ?? 6.5;
  const seed = options.seed ?? 42;
  const baseFreq = options.frequency ?? 0.085;
  const octaves = Math.max(1, Math.min(8, options.octaves ?? 5));
  const flatRadius = options.flatCenterRadius ?? 0;
  const flatBlend = Math.max(0.5, options.flatCenterBlend ?? 4.5);
  const plateauHeight = options.plateauHeight ?? 0;

  const rng = new SeededRandom(seed);
  const offsetX = rng.nextRange(-500, 500);
  const offsetZ = rng.nextRange(-500, 500);

  const heights = new Float32Array(widthSamples * depthSamples);
  const originX = -worldWidth * 0.5;
  const originZ = -worldDepth * 0.5;
  const stepX = worldWidth / cellsX;
  const stepZ = worldDepth / cellsZ;

  for (let gz = 0; gz < depthSamples; gz++) {
    const wz = originZ + gz * stepZ;
    for (let gx = 0; gx < widthSamples; gx++) {
      const wx = originX + gx * stepX;

      let amp = 1;
      let freq = baseFreq;
      let sum = 0;
      let norm = 0;
      for (let o = 0; o < octaves; o++) {
        const n = valueNoise2D((wx + offsetX) * freq, (wz + offsetZ) * freq, seed + o * 97);
        // Ridged alpine character on higher octaves
        const shaped = o >= 1 ? 1 - Math.abs(n * 2 - 1) : n;
        sum += shaped * amp;
        norm += amp;
        amp *= 0.48;
        freq *= 2.05;
      }

      const t = Math.pow(clamp(sum / norm, 0, 1), 1.35);
      // Gentle bowl rise toward perimeter for dramatic scenic vista
      const edgeDist = Math.hypot(wx / (worldWidth * 0.5), wz / (worldDepth * 0.5));
      const rimBoost = smoothstep(0.45, 1.15, edgeDist) * 0.55;
      let h = minHeight + clamp(t + rimBoost, 0, 1.15) * (maxHeight - minHeight);

      if (flatRadius > 0) {
        const dist = Math.hypot(wx, wz);
        const mask = smoothstep(flatRadius, flatRadius + flatBlend, dist);
        h = plateauHeight + (h - plateauHeight) * mask;
      }

      heights[gz * widthSamples + gx] = h;
    }
  }

  return new Heightmap({
    widthSamples,
    depthSamples,
    worldWidth,
    worldDepth,
    heights,
    originX,
    originZ,
  });
}
