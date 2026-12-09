import { createModuleToken } from '@ure/core';
import type { AABB, Frustum, Ray, Vec3Like, Vector3 } from '@ure/math';
import type { Heightmap } from './heightmap';
import type { TerrainHit } from './raycast';

/**
 * Backend-agnostic Terrain contracts and chunk-streaming interface (URE-TD-001 §11, ADR-0008).
 */

export interface TerrainChunkView {
  readonly id: string;
  readonly cx: number;
  readonly cz: number;
  readonly bounds: AABB;
  readonly lod: number;
  readonly stitchMask: number;
  readonly loaded: boolean;
  readonly visible: boolean;
  readonly meshRevision: number;
}

export interface ITerrainChunkStreamer {
  shouldLoadChunk(chunk: TerrainChunkView, cameraPosition: Vec3Like): boolean;
  onChunkLoaded?(chunk: TerrainChunkView): void;
  onChunkUnloaded?(chunk: TerrainChunkView): void;
}

export interface TerrainUpdateStats {
  totalChunks: number;
  loadedChunks: number;
  visibleChunks: number;
  culledChunks: number;
  rebuiltMeshes: number;
  lodDistribution: [number, number, number, number];
}

export interface ITerrain {
  readonly id: string;
  readonly heightmap: Heightmap;
  readonly bounds: AABB;

  getHeightAt(x: number, z: number): number;
  getNormalAt(x: number, z: number, out?: Vector3): Vector3;
  raycast(ray: Ray, maxDistance?: number): TerrainHit | null;
  update(cameraPosition: Vec3Like, frustum?: Frustum): Readonly<TerrainUpdateStats>;
  getStats(): Readonly<TerrainUpdateStats>;
  dispose(): void;
}

export const TERRAIN_TOKEN = createModuleToken<ITerrain>(
  'ure.terrain.active',
  'Active chunked LOD terrain system',
);
