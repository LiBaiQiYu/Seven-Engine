import { expect, it } from 'vitest';
import { Ray, Vector3 } from '@ure/math';
import { Heightmap, Terrain, TerrainChunk, STITCH_EAST } from '@ure/terrain';

function flat(width = 5, depth = 5) {
  return new Heightmap({
    widthSamples: width,
    depthSamples: depth,
    worldWidth: width - 1,
    worldDepth: depth - 1,
    originX: 0,
    originZ: 0,
    heights: new Float32Array(width * depth),
  });
}
const near = new Vector3(2, 10, 2);
const far = new Vector3(50, 10, 50);
function vertex(chunk: TerrainChunk | undefined, column: number, row: number) {
  const buffer = chunk?.mesh?.primitives[0]?.vertices;
  if (!buffer || !chunk) throw new Error('Missing terrain mesh');
  const cols = (chunk.cellsX >> chunk.lod) + 1;
  const offset = (column + row * cols) * (buffer.strideBytes / 4);
  return buffer.data.subarray(offset, offset + 6);
}

it('refreshes the active mesh, ray and bounds at fixed LOD, including shrinking extrema', () => {
  const heightmap = flat();
  const terrain = new Terrain({ heightmap, chunkCells: 4 });
  terrain.update(near);
  const chunk = terrain.getChunk(0, 0);
  const id = chunk?.mesh?.id;
  const ray = new Ray(near, new Vector3(0, -1, 0));
  for (const h of [5, 0, -3, 0]) {
    heightmap.setSample(2, 2, h);
    expect(terrain.getHeightAt(2, 2)).toBe(h);
    expect(terrain.raycast(ray)?.point.y).toBeCloseTo(h);
    const stats = terrain.update(near);
    expect(vertex(chunk, 2, 2)[1]).toBe(h);
    expect(chunk?.mesh?.id).toBe(id);
    expect(stats.rebuiltMeshes).toBe(1);
    for (const bounds of [terrain.bounds, chunk?.bounds]) {
      expect(bounds?.min.y).toBe(Math.min(0, h));
      expect(bounds?.max.y).toBe(Math.max(0, h));
    }
    heightmap.setSample(2, 2, h);
    expect(terrain.update(near).rebuiltMeshes).toBe(0);
  }
});

it('refreshes shared heights and cardinal normal neighbors without touching distant or diagonal chunks', () => {
  const heightmap = flat(13, 9);
  const terrain = new Terrain({ heightmap, chunkCells: 4, maxLod: 0 });
  terrain.update(near);
  const original = terrain.chunks.map((c) => c.mesh);
  // Half a cell from the peak the height is 2, giving slope magnitude 2.
  heightmap.setSample(3, 3, 4);
  expect(terrain.update(near).rebuiltMeshes).toBe(3);
  expect(vertex(terrain.getChunk(1, 0), 0, 3)[3]).toBeCloseTo(2 / Math.sqrt(5));
  expect(vertex(terrain.getChunk(0, 1), 3, 0)[5]).toBeCloseTo(2 / Math.sqrt(5));
  expect(terrain.getChunk(1, 1)?.mesh).toBe(original[4]);
  heightmap.setSample(4, 4, 7);
  expect(terrain.update(near).rebuiltMeshes).toBe(4);
  for (const chunk of terrain.chunks) {
    if (chunk.cx === 2) expect(chunk.mesh).toBe(original[chunk.cz * 3 + 2]);
    else {
      expect(chunk.bounds.max.y).toBe(7);
      expect(vertex(chunk, 4 - chunk.cx * 4, 4 - chunk.cz * 4)[1]).toBe(7);
    }
  }
});

it('invalidates inactive LOD and stitch variants and keeps the cache bounded', () => {
  const hm = flat();
  const chunk = new TerrainChunk('probe', 0, 0, 0, 0, 4, 4, hm);
  for (let i = 1; i <= 20; i++) {
    chunk.ensureMesh(hm, 0, STITCH_EAST);
    chunk.ensureMesh(hm, 1, 0);
    hm.setSample(2, 2, i);
    expect(chunk.ensureMesh(hm, 1, 0)).toBe(true);
    expect(vertex(chunk, 1, 1)[1]).toBe(i);
    chunk.ensureMesh(hm, 0, STITCH_EAST);
    expect(vertex(chunk, 2, 2)[1]).toBe(i);
    expect(chunk.cachedMeshCount).toBe(2);
    expect(chunk.meshRevision).toBe(i * 3 + 1);
  }
});

it('synchronizes bounds before streaming and preserves edits for delayed consumers', () => {
  const heightmap = flat(13);
  let load = true;
  let observed = 0;
  const a = new Terrain({
    heightmap,
    chunkCells: 4,
    streamer: {
      shouldLoadChunk(chunk) {
        if (chunk.cx === 0) observed = chunk.bounds.max.y;
        return load;
      },
    },
  });
  const b = new Terrain({ heightmap, chunkCells: 4, maxLod: 0 });
  a.update(near);
  b.update(near);
  load = false;
  a.update(far);
  for (let i = 1; i <= 100; i++) heightmap.setSample(2, 2, i);
  a.update(near);
  expect(observed).toBe(100);
  expect(a.getChunk(0, 0)?.mesh).toBeNull();
  heightmap.setSample(10, 2, 5);
  load = true;
  a.update(far);
  expect(vertex(a.getChunk(0, 0), 1, 1)[1]).toBe(100);
  a.update(near);
  expect(vertex(a.getChunk(0, 0), 2, 2)[1]).toBe(100);
  expect(b.update(near).rebuiltMeshes).toBe(2);
  expect(vertex(b.getChunk(2, 0), 2, 2)[1]).toBe(5);
});

it('ignores rejected and Float32-equivalent edits and can force a full rebuild', () => {
  const heightmap = flat(9);
  const terrain = new Terrain({ heightmap, chunkCells: 4, maxLod: 0 });
  heightmap.setSample(2, 2, 0.1);
  terrain.update(near);
  const version = heightmap.revision;
  heightmap.setSample(2, 2, 0.1);
  heightmap.setSample(0.5, 2, 99);
  heightmap.setSample(-1, 0, 99);
  heightmap.setSample(9, 0, 99);
  heightmap.setSample(2, 2, NaN);
  heightmap.setSample(2, 2, Number.MAX_VALUE);
  expect(heightmap.revision).toBe(version);
  expect(terrain.update(near).rebuiltMeshes).toBe(0);
  expect(heightmap.maxHeight).toBe(Math.fround(0.1));
  heightmap.heights.fill(-2);
  heightmap.recomputeBounds();
  expect(terrain.update(near).rebuiltMeshes).toBe(2);
  for (const chunk of terrain.chunks) {
    expect(chunk.bounds.max.y).toBe(-2);
    expect(vertex(chunk, 2, 2)[1]).toBe(-2);
  }
  terrain.dispose();
  for (const chunk of terrain.chunks) expect(chunk.cachedMeshCount).toBe(0);
});

it('tracks duplicate and moving extrema on rectangular maps across repeated edits', () => {
  const map = flat(9, 7);
  for (let i = 0; i < 300; i++) {
    map.setSample(i % 9, i % 7, (i % 13) - 6);
    expect(map.bounds.min.y).toBe(Math.min(...map.heights));
    expect(map.bounds.max.y).toBe(Math.max(...map.heights));
  }
});
