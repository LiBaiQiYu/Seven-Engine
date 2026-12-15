import { type EngineContext, type EngineModule, EngineError } from '@ure/core';
import { type AABB, type Frustum, type Ray, type Vec3Like, Vector3 } from '@ure/math';
import {
  type ITerrain,
  type ITerrainChunkStreamer,
  TERRAIN_TOKEN,
  type TerrainUpdateStats,
} from './contracts';
import type { Heightmap } from './heightmap';
import { type TerrainHit, raycastHeightmap } from './raycast';
import { TerrainChunk } from './terrain-chunk';
import { STITCH_EAST, STITCH_NONE, STITCH_NORTH, STITCH_SOUTH, STITCH_WEST } from './terrain-mesh';

export interface TerrainOptions {
  readonly id?: string | undefined;
  readonly heightmap: Heightmap;
  /** Cells per chunk along X and Z (power of 2 recommended, default `16`). */
  readonly chunkCells?: number | undefined;
  /** Maximum LOD level (`0..3`, default auto-derived up to `2`). */
  readonly maxLod?: number | undefined;
  /** Camera XZ distance thresholds switching from LOD `i` to `i + 1`. */
  readonly lodDistances?: readonly number[] | undefined;
  /** Distance hysteresis preventing rapid LOD oscillation. Default `1.5`. */
  readonly lodHysteresis?: number | undefined;
  /** Optional custom chunk streaming policy. */
  readonly streamer?: ITerrainChunkStreamer | undefined;
}

/**
 * Chunked LOD Terrain with restricted neighbor LOD clamping, zero-crack 16-mask boundary stitching,
 * frustum culling, exact height/normal queries, and 2D DDA triangle raycasting (ADR-0008).
 */
export class Terrain implements ITerrain {
  public readonly id: string;
  public readonly heightmap: Heightmap;
  public readonly chunkCells: number;
  public readonly chunksX: number;
  public readonly chunksZ: number;
  public readonly maxLod: number;
  public readonly lodDistances: readonly number[];
  public readonly lodHysteresis: number;
  public readonly chunks: readonly TerrainChunk[];

  private readonly streamer: ITerrainChunkStreamer | undefined;
  private readonly visibleList: TerrainChunk[] = [];
  private readonly desiredLods: Int32Array;
  private readonly stats: TerrainUpdateStats = {
    totalChunks: 0,
    loadedChunks: 0,
    visibleChunks: 0,
    culledChunks: 0,
    rebuiltMeshes: 0,
    lodDistribution: [0, 0, 0, 0],
  };

  public constructor(options: TerrainOptions) {
    this.id = options.id ?? 'terrain';
    this.heightmap = options.heightmap;
    this.chunkCells = Math.max(4, options.chunkCells ?? 16);
    if (this.heightmap.cellsX < 2 || this.heightmap.cellsZ < 2) {
      throw new EngineError('Terrain heightmap is too small.', {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'terrain',
      });
    }

    this.chunksX = Math.ceil(this.heightmap.cellsX / this.chunkCells);
    this.chunksZ = Math.ceil(this.heightmap.cellsZ / this.chunkCells);

    // Derive max valid LOD where chunkCells remains divisible by 2^(lod) * 2 (or >= 2 cells)
    let autoMaxLod = 0;
    while (
      autoMaxLod < 3 &&
      this.chunkCells % (1 << (autoMaxLod + 1)) === 0 &&
      this.chunkCells / (1 << (autoMaxLod + 1)) >= 2
    ) {
      autoMaxLod++;
    }
    this.maxLod = Math.min(options.maxLod ?? Math.min(2, autoMaxLod), autoMaxLod);
    this.lodDistances = options.lodDistances ?? [14, 28, 48];
    this.lodHysteresis = Math.max(0, options.lodHysteresis ?? 1.5);
    this.streamer = options.streamer;

    const list: TerrainChunk[] = [];
    for (let cz = 0; cz < this.chunksZ; cz++) {
      const startZ = cz * this.chunkCells;
      const lenZ = Math.min(this.chunkCells, this.heightmap.cellsZ - startZ);
      for (let cx = 0; cx < this.chunksX; cx++) {
        const startX = cx * this.chunkCells;
        const lenX = Math.min(this.chunkCells, this.heightmap.cellsX - startX);
        list.push(new TerrainChunk(this.id, cx, cz, startX, startZ, lenX, lenZ, this.heightmap));
      }
    }
    this.chunks = Object.freeze(list);
    this.desiredLods = new Int32Array(this.chunks.length);
    this.stats.totalChunks = this.chunks.length;
  }

  public get bounds(): AABB {
    return this.heightmap.bounds;
  }

  public getChunk(cx: number, cz: number): TerrainChunk | undefined {
    if (cx < 0 || cx >= this.chunksX || cz < 0 || cz >= this.chunksZ) return undefined;
    return this.chunks[cz * this.chunksX + cx];
  }

  public getVisibleChunks(): readonly TerrainChunk[] {
    return this.visibleList;
  }

  public getHeightAt(x: number, z: number): number {
    return this.heightmap.getHeightAt(x, z);
  }

  public getNormalAt(x: number, z: number, out: Vector3 = new Vector3()): Vector3 {
    return this.heightmap.getNormalAt(x, z, out);
  }

  public raycast(ray: Ray, maxDistance: number = 1000): TerrainHit | null {
    return raycastHeightmap(this.heightmap, ray, maxDistance);
  }

  public update(cameraPosition: Vec3Like, frustum?: Frustum): Readonly<TerrainUpdateStats> {
    this.visibleList.length = 0;
    this.stats.loadedChunks = 0;
    this.stats.visibleChunks = 0;
    this.stats.culledChunks = 0;
    this.stats.rebuiltMeshes = 0;
    this.stats.lodDistribution[0] = 0;
    this.stats.lodDistribution[1] = 0;
    this.stats.lodDistribution[2] = 0;
    this.stats.lodDistribution[3] = 0;

    // 1. Streaming load/unload + desired LOD selection with hysteresis
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      if (!chunk) continue;

      chunk.syncHeightmap(this.heightmap);
      const shouldLoad = this.streamer
        ? this.streamer.shouldLoadChunk(chunk, cameraPosition)
        : true;
      if (!shouldLoad) {
        if (chunk.loaded) {
          chunk.unload();
          this.streamer?.onChunkUnloaded?.(chunk);
        }
        this.desiredLods[i] = this.maxLod;
        continue;
      }

      const wasLoaded = chunk.loaded;
      chunk.loaded = true;
      this.stats.loadedChunks++;

      const dist = this.distanceToChunkXZ(chunk, cameraPosition);
      let lod = 0;
      for (let l = 0; l < this.maxLod; l++) {
        const threshold = this.lodDistances[l] ?? (l + 1) * 16;
        const biased = wasLoaded
          ? chunk.lod > l
            ? threshold - this.lodHysteresis
            : threshold + this.lodHysteresis
          : threshold;
        if (dist > biased) {
          lod = l + 1;
        } else {
          break;
        }
      }
      this.desiredLods[i] = lod;
      if (!wasLoaded) {
        this.streamer?.onChunkLoaded?.(chunk);
      }
    }

    // 2. Enforce restricted max 1-level LOD step between cardinal neighbors for watertight 2:1 stitching
    for (let pass = 0; pass < this.maxLod; pass++) {
      let changed = false;
      for (let cz = 0; cz < this.chunksZ; cz++) {
        for (let cx = 0; cx < this.chunksX; cx++) {
          const idx = cz * this.chunksX + cx;
          const chunk = this.chunks[idx];
          if (!chunk || !chunk.loaded) continue;
          let curLod = this.desiredLods[idx] ?? 0;
          // Visit north, east, south, west without allocating tuples per chunk and pass.
          for (let direction = 0; direction < 4; direction++) {
            const nx = cx + (direction === 1 ? 1 : direction === 3 ? -1 : 0);
            const nz = cz + (direction === 2 ? 1 : direction === 0 ? -1 : 0);
            if (nx < 0 || nx >= this.chunksX || nz < 0 || nz >= this.chunksZ) continue;
            const nIdx = nz * this.chunksX + nx;
            if (!this.chunks[nIdx]?.loaded) continue;
            const nLod = this.desiredLods[nIdx] ?? 0;
            if (curLod > nLod + 1) {
              curLod = nLod + 1;
              changed = true;
            }
          }
          this.desiredLods[idx] = curLod;
        }
      }
      if (!changed) break;
    }

    // 3. Compute 4-neighbor stitchMask, ensure cached mesh, and perform frustum culling
    for (let cz = 0; cz < this.chunksZ; cz++) {
      for (let cx = 0; cx < this.chunksX; cx++) {
        const idx = cz * this.chunksX + cx;
        const chunk = this.chunks[idx];
        if (!chunk || !chunk.loaded) continue;

        const lod = this.desiredLods[idx] ?? 0;
        let mask = STITCH_NONE;
        const nNorth = this.getChunk(cx, cz - 1);
        const nEast = this.getChunk(cx + 1, cz);
        const nSouth = this.getChunk(cx, cz + 1);
        const nWest = this.getChunk(cx - 1, cz);

        if (nNorth?.loaded && (this.desiredLods[(cz - 1) * this.chunksX + cx] ?? 0) > lod) {
          mask |= STITCH_NORTH;
        }
        if (nEast?.loaded && (this.desiredLods[cz * this.chunksX + (cx + 1)] ?? 0) > lod) {
          mask |= STITCH_EAST;
        }
        if (nSouth?.loaded && (this.desiredLods[(cz + 1) * this.chunksX + cx] ?? 0) > lod) {
          mask |= STITCH_SOUTH;
        }
        if (nWest?.loaded && (this.desiredLods[cz * this.chunksX + (cx - 1)] ?? 0) > lod) {
          mask |= STITCH_WEST;
        }

        if (chunk.ensureMesh(this.heightmap, lod, mask)) {
          this.stats.rebuiltMeshes++;
        }

        const isVisible = frustum ? frustum.intersectsAABB(chunk.bounds) : true;
        chunk.visible = isVisible;
        if (isVisible) {
          this.visibleList.push(chunk);
          this.stats.visibleChunks++;
          const bucket = Math.min(3, lod) as 0 | 1 | 2 | 3;
          this.stats.lodDistribution[bucket]++;
        } else {
          this.stats.culledChunks++;
        }
      }
    }

    return this.stats;
  }

  public getStats(): Readonly<TerrainUpdateStats> {
    return this.stats;
  }

  public dispose(): void {
    for (const chunk of this.chunks) {
      chunk.unload();
    }
    this.visibleList.length = 0;
    this.stats.loadedChunks = 0;
    this.stats.visibleChunks = 0;
  }

  private distanceToChunkXZ(chunk: TerrainChunk, cam: Vec3Like): number {
    const cx = Math.max(chunk.bounds.min.x, Math.min(cam.x, chunk.bounds.max.x));
    const cz = Math.max(chunk.bounds.min.z, Math.min(cam.z, chunk.bounds.max.z));
    return Math.hypot(cam.x - cx, cam.z - cz);
  }
}

/**
 * Engine lifecycle module providing `TERRAIN_TOKEN` (URE-TD-001 §11).
 */
export class TerrainModule implements EngineModule {
  public readonly name = 'terrain';
  public readonly provides = [TERRAIN_TOKEN] as const;

  private terrain: Terrain;

  public constructor(terrain: Terrain) {
    this.terrain = terrain;
  }

  public initialize(context: EngineContext): void {
    context.registerService(TERRAIN_TOKEN, this.terrain);
  }

  public dispose(): void {
    this.terrain.dispose();
  }
}
