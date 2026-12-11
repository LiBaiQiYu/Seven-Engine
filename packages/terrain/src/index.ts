export {
  type ITerrain,
  type ITerrainChunkStreamer,
  TERRAIN_TOKEN,
  type TerrainChunkView,
  type TerrainUpdateStats,
} from './contracts';
export {
  Heightmap,
  type HeightmapOptions,
  type ProceduralHeightmapOptions,
  generateProceduralHeightmap,
} from './heightmap';
export { type TerrainHit, raycastHeightmap } from './raycast';
export { TerrainSplatMap, type TerrainSplatOptions, type TerrainSurfaceMaps } from './splat-map';
export { Terrain, TerrainModule, type TerrainOptions } from './terrain';
export { TerrainChunk } from './terrain-chunk';
export {
  STITCH_EAST,
  STITCH_NONE,
  STITCH_NORTH,
  STITCH_SOUTH,
  STITCH_WEST,
  type TerrainChunkMeshOptions,
  buildTerrainChunkMesh,
} from './terrain-mesh';
export {
  TERRAIN_CHUNK_JOB_TYPE,
  type TerrainChunkJobInput,
  type TerrainChunkJobOutput,
  rehydrateTerrainChunkMesh,
  runTerrainChunkWorkerJob,
} from './terrain-worker-job';
export {
  type ExtraHeightSampler,
  type HeightmapLosOptions,
  type HeightmapLosResult,
  type HeightmapViewshedOptions,
  HeightmapViewshedSolver,
  type ViewshedObserver,
  type ViewshedOccluder,
  checkHeightmapLineOfSight,
} from './visibility';
