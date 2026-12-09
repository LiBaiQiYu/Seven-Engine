import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';
import type { Heightmap } from './heightmap';

/** Bitmask flags indicating which cardinal neighbors have a coarser LOD (`neighborLod > selfLod`). */
export const STITCH_NONE = 0;
export const STITCH_NORTH = 1 << 0; // -Z border (row = 0)
export const STITCH_EAST = 1 << 1; // +X border (col = gridCols)
export const STITCH_SOUTH = 1 << 2; // +Z border (row = gridRows)
export const STITCH_WEST = 1 << 3; // -X border (col = 0)

export interface TerrainChunkMeshOptions {
  readonly id: string;
  readonly startCellX: number;
  readonly startCellZ: number;
  readonly cellsX: number;
  readonly cellsZ: number;
  readonly lod: number;
  readonly stitchMask: number;
}

/**
 * Emit one watertight 2x2 border block around center vertex `(c+1, r+1)` with exact CCW `+Y` winding.
 * Any outer side flagged in `stitchMask` collapses into 1 spanning triangle matching the coarser neighbor.
 */
function emitPerimeterBlock(
  indices: number[],
  vIdx: (c: number, r: number) => number,
  c: number,
  r: number,
  gridCols: number,
  gridRows: number,
  stitchMask: number,
): void {
  const tl = vIdx(c, r);
  const tc = vIdx(c + 1, r);
  const tr = vIdx(c + 2, r);
  const ml = vIdx(c, r + 1);
  const mid = vIdx(c + 1, r + 1);
  const mr = vIdx(c + 2, r + 1);
  const bl = vIdx(c, r + 2);
  const bc = vIdx(c + 1, r + 2);
  const br = vIdx(c + 2, r + 2);

  const stitchN = r === 0 && (stitchMask & STITCH_NORTH) !== 0;
  const stitchS = r + 2 === gridRows && (stitchMask & STITCH_SOUTH) !== 0;
  const stitchW = c === 0 && (stitchMask & STITCH_WEST) !== 0;
  const stitchE = c + 2 === gridCols && (stitchMask & STITCH_EAST) !== 0;

  // North side (top)
  if (stitchN) {
    indices.push(tr, tl, mid);
  } else {
    indices.push(tr, tc, mid, tc, tl, mid);
  }

  // West side (left)
  if (stitchW) {
    indices.push(tl, bl, mid);
  } else {
    indices.push(tl, ml, mid, ml, bl, mid);
  }

  // South side (bottom)
  if (stitchS) {
    indices.push(bl, br, mid);
  } else {
    indices.push(bl, bc, mid, bc, br, mid);
  }

  // East side (right)
  if (stitchE) {
    indices.push(br, tr, mid);
  } else {
    indices.push(br, mr, mid, mr, tr, mid);
  }
}

/**
 * Build a backend-agnostic `@ure/geometry` `Mesh` for one `TerrainChunk` at the given `lod` and
 * 4-neighbor `stitchMask` (guaranteed zero T-junction cracks across all 16 combinations, ADR-0008).
 */
export function buildTerrainChunkMesh(
  heightmap: Heightmap,
  options: TerrainChunkMeshOptions,
): Mesh {
  const step = Math.max(1, 1 << Math.max(0, options.lod));
  const gridCols = Math.max(1, Math.floor(options.cellsX / step));
  const gridRows = Math.max(1, Math.floor(options.cellsZ / step));
  const vertsX = gridCols + 1;
  const vertsZ = gridRows + 1;
  const vertexCount = vertsX * vertsZ;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const scratchNormal = new Vector3();

  const invTotalX = 1 / heightmap.cellsX;
  const invTotalZ = 1 / heightmap.cellsZ;

  for (let r = 0; r < vertsZ; r++) {
    const gz = Math.min(options.startCellZ + r * step, heightmap.cellsZ);
    const wz = heightmap.gridToWorldZ(gz);
    const vCoord = gz * invTotalZ;
    for (let c = 0; c < vertsX; c++) {
      const gx = Math.min(options.startCellX + c * step, heightmap.cellsX);
      const wx = heightmap.gridToWorldX(gx);
      const wy = heightmap.getSample(gx, gz);
      const uCoord = gx * invTotalX;

      const vi = r * vertsX + c;
      positions[vi * 3] = wx;
      positions[vi * 3 + 1] = wy;
      positions[vi * 3 + 2] = wz;

      heightmap.getNormalAt(wx, wz, scratchNormal);
      normals[vi * 3] = scratchNormal.x;
      normals[vi * 3 + 1] = scratchNormal.y;
      normals[vi * 3 + 2] = scratchNormal.z;

      uvs[vi * 2] = uCoord;
      uvs[vi * 2 + 1] = vCoord;
    }
  }

  const vIdx = (c: number, r: number): number => r * vertsX + c;
  const indices: number[] = [];
  const canStitch =
    options.stitchMask !== STITCH_NONE &&
    gridCols >= 2 &&
    gridRows >= 2 &&
    gridCols % 2 === 0 &&
    gridRows % 2 === 0;

  if (!canStitch) {
    // Fast path: standard diagonal `(0,0)-(1,1)` matching `Heightmap.getHeightAt` exactly
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        const i00 = vIdx(c, r);
        const i10 = vIdx(c + 1, r);
        const i01 = vIdx(c, r + 1);
        const i11 = vIdx(c + 1, r + 1);
        indices.push(i00, i01, i11, i00, i11, i10);
      }
    }
  } else {
    // Perimeter 2x2 blocks handle all 16 N/E/S/W stitch combinations including corners seamlessly
    for (let r = 0; r < gridRows; r += 2) {
      for (let c = 0; c < gridCols; c += 2) {
        const isPerimeter = r === 0 || r + 2 === gridRows || c === 0 || c + 2 === gridCols;
        if (isPerimeter) {
          emitPerimeterBlock(indices, vIdx, c, r, gridCols, gridRows, options.stitchMask);
        } else {
          for (let dr = 0; dr < 2; dr++) {
            for (let dc = 0; dc < 2; dc++) {
              const i00 = vIdx(c + dc, r + dr);
              const i10 = vIdx(c + dc + 1, r + dr);
              const i01 = vIdx(c + dc, r + dr + 1);
              const i11 = vIdx(c + dc + 1, r + dr + 1);
              indices.push(i00, i01, i11, i00, i11, i10);
            }
          }
        }
      }
    }
  }

  const prim = new MeshPrimitive({
    id: `${options.id}:prim0`,
    vertices: createInterleavedVertexBuffer(positions, normals, uvs),
    indices: createIndexArray(indices, vertexCount),
  });

  return new Mesh(options.id, options.id, [prim]);
}
