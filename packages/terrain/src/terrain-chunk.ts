import type { Mesh } from '@ure/geometry';
import { AABB } from '@ure/math';
import type { TerrainChunkView } from './contracts';
import type { Heightmap } from './heightmap';
import { STITCH_NONE, buildTerrainChunkMesh } from './terrain-mesh';

/**
 * Single terrain chunk owning its spatial bounds, LOD/stitch state, and `(lod, stitchMask)` mesh cache.
 */
export class TerrainChunk implements TerrainChunkView {
  public readonly id: string;
  public readonly cx: number;
  public readonly cz: number;
  public readonly startCellX: number;
  public readonly startCellZ: number;
  public readonly cellsX: number;
  public readonly cellsZ: number;
  public readonly bounds: AABB;

  public lod = 0;
  public stitchMask = STITCH_NONE;
  public loaded = false;
  public visible = false;
  public mesh: Mesh | null = null;
  public meshRevision = 0;

  private readonly meshCache = new Map<number, Mesh>();
  private activeKey = -1;

  public constructor(
    terrainId: string,
    cx: number,
    cz: number,
    startCellX: number,
    startCellZ: number,
    cellsX: number,
    cellsZ: number,
    heightmap: Heightmap,
  ) {
    this.id = `${terrainId}:chunk:${cx}_${cz}`;
    this.cx = cx;
    this.cz = cz;
    this.startCellX = startCellX;
    this.startCellZ = startCellZ;
    this.cellsX = cellsX;
    this.cellsZ = cellsZ;
    this.bounds = new AABB();
    this.recomputeBounds(heightmap);
  }

  public recomputeBounds(heightmap: Heightmap): void {
    let minY = Infinity;
    let maxY = -Infinity;
    const endX = Math.min(this.startCellX + this.cellsX, heightmap.cellsX);
    const endZ = Math.min(this.startCellZ + this.cellsZ, heightmap.cellsZ);
    for (let gz = this.startCellZ; gz <= endZ; gz++) {
      for (let gx = this.startCellX; gx <= endX; gx++) {
        const h = heightmap.getSample(gx, gz);
        if (h < minY) minY = h;
        if (h > maxY) maxY = h;
      }
    }
    this.bounds.min.set(
      heightmap.gridToWorldX(this.startCellX),
      minY,
      heightmap.gridToWorldZ(this.startCellZ),
    );
    this.bounds.max.set(heightmap.gridToWorldX(endX), maxY, heightmap.gridToWorldZ(endZ));
  }

  /** Activate or build cached mesh for `(lod, stitchMask)`. Returns `true` when active mesh changed. */
  public ensureMesh(heightmap: Heightmap, lod: number, stitchMask: number): boolean {
    const key = (lod << 4) | (stitchMask & 0xf);
    if (this.activeKey === key && this.mesh !== null) {
      return false;
    }
    let cached = this.meshCache.get(key);
    if (!cached) {
      cached = buildTerrainChunkMesh(heightmap, {
        id: `${this.id}:l${lod}_s${stitchMask}`,
        startCellX: this.startCellX,
        startCellZ: this.startCellZ,
        cellsX: this.cellsX,
        cellsZ: this.cellsZ,
        lod,
        stitchMask,
      });
      this.meshCache.set(key, cached);
    }
    this.lod = lod;
    this.stitchMask = stitchMask;
    this.mesh = cached;
    this.activeKey = key;
    this.meshRevision++;
    return true;
  }

  public unload(): void {
    this.loaded = false;
    this.visible = false;
    this.mesh = null;
    this.activeKey = -1;
    this.meshCache.clear();
  }
}
