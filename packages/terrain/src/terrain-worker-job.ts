import {
  type IndexArray,
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  type VertexBufferData,
} from '@ure/geometry';
import { Heightmap } from './heightmap';
import { type TerrainChunkMeshOptions, buildTerrainChunkMesh } from './terrain-mesh';

/**
 * Pure structured-data / Transferable off-thread Worker job for terrain chunk generation
 * (URE-TD-001 §20.2, ADR-0011). Produces bit-identical geometry to main-thread `buildTerrainChunkMesh`.
 */

export const TERRAIN_CHUNK_JOB_TYPE = 'ure.terrain.build-chunk';

export interface TerrainChunkJobInput {
  readonly heights: Float32Array;
  readonly widthSamples: number;
  readonly depthSamples: number;
  readonly worldWidth: number;
  readonly worldDepth: number;
  readonly chunkOptions: TerrainChunkMeshOptions;
}

export interface TerrainChunkJobOutput {
  readonly id: string;
  readonly vertexData: Float32Array;
  readonly indices: IndexArray;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

/** Pure Worker-executable task returning contiguous Transferable vertex & index typed arrays. */
export function runTerrainChunkWorkerJob(input: TerrainChunkJobInput): TerrainChunkJobOutput {
  const heightmap = new Heightmap({
    widthSamples: input.widthSamples,
    depthSamples: input.depthSamples,
    worldWidth: input.worldWidth,
    worldDepth: input.worldDepth,
    heights: input.heights,
  });
  const mesh = buildTerrainChunkMesh(heightmap, input.chunkOptions);
  const prim = mesh.primitives[0];
  if (!prim || !prim.indices) {
    throw new Error(
      `Terrain worker job failed to produce primitive for chunk "${input.chunkOptions.id}".`,
    );
  }
  return {
    id: input.chunkOptions.id,
    vertexData: prim.vertices.data,
    indices: prim.indices,
    vertexCount: prim.vertexCount,
    triangleCount: prim.triangleCount,
  };
}

/** Zero-copy main-thread reconstruction of a `@ure/geometry` `Mesh` from a Worker output buffer. */
export function rehydrateTerrainChunkMesh(output: TerrainChunkJobOutput): Mesh {
  const strideBytes = 8 * 4; // pos3 + norm3 + uv2
  const vb: VertexBufferData = {
    data: output.vertexData,
    vertexCount: output.vertexCount,
    strideBytes,
    attributes: [
      {
        semantic: 'POSITION',
        location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
        components: 3,
        type: 'float32',
        strideBytes,
        offsetBytes: 0,
      },
      {
        semantic: 'NORMAL',
        location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
        components: 3,
        type: 'float32',
        strideBytes,
        offsetBytes: 12,
      },
      {
        semantic: 'TEXCOORD_0',
        location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
        components: 2,
        type: 'float32',
        strideBytes,
        offsetBytes: 24,
      },
    ],
  };

  return new Mesh(output.id, output.id, [
    new MeshPrimitive({
      id: `${output.id}:prim0`,
      vertices: vb,
      indices: output.indices,
    }),
  ]);
}
