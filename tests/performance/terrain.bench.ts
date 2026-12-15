import { bench, describe } from 'vitest';
import { Frustum, Matrix4, Ray, Vector3, degToRad } from '@ure/math';
import { Terrain, generateProceduralHeightmap } from '@ure/terrain';

const hm = generateProceduralHeightmap({
  cellsX: 64,
  cellsZ: 64,
  worldWidth: 64,
  worldDepth: 64,
  maxHeight: 8,
  seed: 42,
});
const terrain = new Terrain({ heightmap: hm, chunkCells: 16, lodDistances: [14, 28] });

const camPos = new Vector3(0, 12, 24);
const view = new Matrix4().lookAt(camPos, Vector3.ZERO, Vector3.UP);
const proj = new Matrix4().perspective(degToRad(55), 16 / 9, 0.1, 200);
const frustum = new Frustum().setFromViewProjection(new Matrix4().multiplyMatrices(proj, view));

// Warm chunk mesh cache
terrain.update(camPos, frustum);

const testRay = new Ray(new Vector3(-24, 18, -22), new Vector3(0.55, -0.62, 0.55).normalize());

describe('@ure/terrain hot-path benchmarks', () => {
  bench('Heightmap.getHeightAt x1000 queries', () => {
    let acc = 0;
    for (let i = 0; i < 1000; i++) {
      acc += hm.getHeightAt(((i * 0.61) % 60) - 30, ((i * 0.37) % 60) - 30);
    }
    if (acc === Number.NEGATIVE_INFINITY) throw new Error('unreachable');
  });

  bench('Terrain.raycast (64x64 grid 2D DDA + exact triangle hit)', () => {
    terrain.raycast(testRay, 150);
  });

  bench('Terrain.update (4x4 cached LOD chunks + neighbor stitching + frustum cull)', () => {
    terrain.update(camPos, frustum);
  });
  const edited = generateProceduralHeightmap({
    cellsX: 64,
    cellsZ: 64,
    worldWidth: 64,
    worldDepth: 64,
    maxHeight: 8,
    seed: 42,
  });
  const dynamicTerrain = new Terrain({ heightmap: edited, chunkCells: 16, lodDistances: [14, 28] });
  dynamicTerrain.update(camPos, frustum);
  let high = false;
  bench('Terrain.update (one local edit + 1 of 16 chunks rebuilt)', () => {
    high = !high;
    edited.setSample(40, 56, high ? 12 : 1);
    if (dynamicTerrain.update(camPos, frustum).rebuiltMeshes !== 1)
      throw new Error('Expected one rebuild');
  });
});
