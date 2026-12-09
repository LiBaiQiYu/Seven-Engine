import { Vector3, clamp, smoothstep } from '@ure/math';
import type { Heightmap } from './heightmap';

/**
 * 4-layer biome Splat Map (`[sand, grass, rock, snow]`) and procedural PBR surface map synthesizer
 * (`albedo`, `normal`, `metallicRoughness`, `occlusion`) backed purely by CPU `Uint8Array` buffers.
 */

export interface TerrainSplatOptions {
  /** Resolution of generated splat/surface textures (square). Default `256`. */
  readonly resolution?: number | undefined;
  /** Normalized elevation `[0..1]` where lowland sand transitions to grass. Default `0.18`. */
  readonly sandMaxElevation?: number | undefined;
  /** Normalized elevation `[0..1]` where alpine snow begins. Default `0.70`. */
  readonly snowMinElevation?: number | undefined;
  /** Surface slope `1 - normal.y` threshold where cliff rock dominates. Default `0.14`. */
  readonly rockSlopeStart?: number | undefined;
  readonly seed?: number | undefined;
}

export interface TerrainSurfaceMaps {
  readonly width: number;
  readonly height: number;
  readonly splatRgba: Uint8Array;
  readonly albedoRgba: Uint8Array;
  readonly normalRgba: Uint8Array;
  readonly metallicRoughnessRgba: Uint8Array;
  readonly occlusionRgba: Uint8Array;
}

function fastHash(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 1973) + Math.imul(y, 9277) + Math.imul(seed, 26699);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function microNoise(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = fastHash(ix, iy, seed);
  const b = fastHash(ix + 1, iy, seed);
  const c = fastHash(ix, iy + 1, seed);
  const d = fastHash(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export class TerrainSplatMap {
  public readonly width: number;
  public readonly height: number;
  public readonly weights: Float32Array;
  private readonly heightmap: Heightmap;

  public constructor(heightmap: Heightmap, options: TerrainSplatOptions = {}) {
    this.heightmap = heightmap;
    this.width = Math.max(16, options.resolution ?? 256);
    this.height = this.width;
    this.weights = new Float32Array(this.width * this.height * 4);

    const sandMax = options.sandMaxElevation ?? 0.18;
    const snowMin = options.snowMinElevation ?? 0.7;
    const rockSlope = options.rockSlopeStart ?? 0.14;
    const seed = options.seed ?? 101;
    const hSpan = Math.max(1e-4, heightmap.maxHeight - heightmap.minHeight);
    const tmpNorm = new Vector3();

    for (let y = 0; y < this.height; y++) {
      const v = y / (this.height - 1);
      const wz = heightmap.originZ + v * heightmap.worldDepth;
      for (let x = 0; x < this.width; x++) {
        const u = x / (this.width - 1);
        const wx = heightmap.originX + u * heightmap.worldWidth;

        const h = heightmap.getHeightAt(wx, wz);
        heightmap.getNormalAt(wx, wz, tmpNorm);
        const nJitter = (microNoise(u, v, 14, seed) - 0.5) * 0.08;
        const elev = clamp((h - heightmap.minHeight) / hSpan + nJitter, 0, 1);
        const slope = 1 - clamp(tmpNorm.y, 0, 1);

        const rockW = smoothstep(rockSlope, rockSlope + 0.18, slope);
        const snowW = smoothstep(snowMin, snowMin + 0.16, elev) * (1 - rockW * 0.65);
        const sandW = (1 - smoothstep(sandMax - 0.08, sandMax + 0.08, elev)) * (1 - rockW);
        const grassW = Math.max(0.001, (1 - rockW) * (1 - snowW) * (1 - sandW));

        const total = sandW + grassW + rockW + snowW;
        const inv = total > 1e-6 ? 1 / total : 1;
        const off = (y * this.width + x) * 4;
        this.weights[off] = sandW * inv;
        this.weights[off + 1] = grassW * inv;
        this.weights[off + 2] = rockW * inv;
        this.weights[off + 3] = snowW * inv;
      }
    }
  }

  /** Query normalized `[sand, grass, rock, snow]` biome weights at world `(x, z)`. */
  public getWeightsAt(worldX: number, worldZ: number): [number, number, number, number] {
    const u = clamp((worldX - this.heightmap.originX) / this.heightmap.worldWidth, 0, 1);
    const v = clamp((worldZ - this.heightmap.originZ) / this.heightmap.worldDepth, 0, 1);
    const px = Math.min(this.width - 1, Math.round(u * (this.width - 1)));
    const py = Math.min(this.height - 1, Math.round(v * (this.height - 1)));
    const off = (py * this.width + px) * 4;
    return [
      this.weights[off] ?? 0,
      this.weights[off + 1] ?? 1,
      this.weights[off + 2] ?? 0,
      this.weights[off + 3] ?? 0,
    ];
  }

  /** Synthesize RGBA8 splat, sRGB albedo, micro-detail normal, glTF metallic-roughness, and valley AO maps. */
  public buildSurfaceMaps(seed: number = 307): TerrainSurfaceMaps {
    const count = this.width * this.height;
    const splatRgba = new Uint8Array(count * 4);
    const albedoRgba = new Uint8Array(count * 4);
    const normalRgba = new Uint8Array(count * 4);
    const metallicRoughnessRgba = new Uint8Array(count * 4);
    const occlusionRgba = new Uint8Array(count * 4);

    // Biome sRGB base palettes: warm sandstone, alpine meadow grass, slate cliff rock, crisp snow
    const sandRgb = [194, 174, 134] as const;
    const grassRgb = [88, 146, 82] as const;
    const rockRgb = [118, 122, 130] as const;
    const snowRgb = [232, 240, 248] as const;

    const dxStep = this.heightmap.worldWidth / this.width;
    const dzStep = this.heightmap.worldDepth / this.height;

    for (let y = 0; y < this.height; y++) {
      const v = y / (this.height - 1);
      const wz = this.heightmap.originZ + v * this.heightmap.worldDepth;
      for (let x = 0; x < this.width; x++) {
        const u = x / (this.width - 1);
        const wx = this.heightmap.originX + u * this.heightmap.worldWidth;
        const off = (y * this.width + x) * 4;

        const wSand = this.weights[off] ?? 0;
        const wGrass = this.weights[off + 1] ?? 0;
        const wRock = this.weights[off + 2] ?? 0;
        const wSnow = this.weights[off + 3] ?? 0;

        splatRgba[off] = Math.round(wSand * 255);
        splatRgba[off + 1] = Math.round(wGrass * 255);
        splatRgba[off + 2] = Math.round(wRock * 255);
        splatRgba[off + 3] = Math.round(wSnow * 255);

        const detailFine = microNoise(u, v, 48, seed) - 0.5;
        const detailMed = microNoise(u, v, 18, seed + 17) - 0.5;
        const grain = 1 + detailFine * 0.2 + detailMed * 0.18;

        const r =
          (sandRgb[0] * wSand + grassRgb[0] * wGrass + rockRgb[0] * wRock + snowRgb[0] * wSnow) *
          grain;
        const g =
          (sandRgb[1] * wSand + grassRgb[1] * wGrass + rockRgb[1] * wRock + snowRgb[1] * wSnow) *
          grain;
        const b =
          (sandRgb[2] * wSand + grassRgb[2] * wGrass + rockRgb[2] * wRock + snowRgb[2] * wSnow) *
          grain;
        albedoRgba[off] = Math.round(clamp(r, 0, 255));
        albedoRgba[off + 1] = Math.round(clamp(g, 0, 255));
        albedoRgba[off + 2] = Math.round(clamp(b, 0, 255));
        albedoRgba[off + 3] = 255;

        // Tangent-space micro-bump normal map (stronger relief on rock/sand, softer on snow)
        const bumpAmp = 0.65 * wRock + 0.32 * wGrass + 0.28 * wSand + 0.12 * wSnow;
        const eps = 1 / this.width;
        const nx =
          (microNoise(u + eps, v, 48, seed) - microNoise(u - eps, v, 48, seed)) * bumpAmp * 2.2;
        const ny =
          (microNoise(u, v + eps, 48, seed) - microNoise(u, v - eps, 48, seed)) * bumpAmp * 2.2;
        const len = Math.hypot(nx, ny, 1);
        normalRgba[off] = Math.round(((-nx / len) * 0.5 + 0.5) * 255);
        normalRgba[off + 1] = Math.round(((-ny / len) * 0.5 + 0.5) * 255);
        normalRgba[off + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
        normalRgba[off + 3] = 255;

        // glTF 2.0 MetallicRoughness: G = roughness, B = metallic
        const rough = clamp(0.76 * wSand + 0.82 * wGrass + 0.88 * wRock + 0.42 * wSnow, 0.25, 0.96);
        metallicRoughnessRgba[off] = 255;
        metallicRoughnessRgba[off + 1] = Math.round(rough * 255);
        metallicRoughnessRgba[off + 2] = 0; // non-metallic terrain
        metallicRoughnessRgba[off + 3] = 255;

        // Valley/cavity ambient occlusion from local Laplacian curvature (R channel)
        const hC = this.heightmap.getHeightAt(wx, wz);
        const hAvg =
          0.25 *
          (this.heightmap.getHeightAt(wx - dxStep * 2, wz) +
            this.heightmap.getHeightAt(wx + dxStep * 2, wz) +
            this.heightmap.getHeightAt(wx, wz - dzStep * 2) +
            this.heightmap.getHeightAt(wx, wz + dzStep * 2));
        const cavity = clamp(1 - Math.max(0, hAvg - hC) * 0.45, 0.55, 1);
        const aoByte = Math.round(cavity * 255);
        occlusionRgba[off] = aoByte;
        occlusionRgba[off + 1] = aoByte;
        occlusionRgba[off + 2] = aoByte;
        occlusionRgba[off + 3] = 255;
      }
    }

    return {
      width: this.width,
      height: this.height,
      splatRgba,
      albedoRgba,
      normalRgba,
      metallicRoughnessRgba,
      occlusionRgba,
    };
  }
}
