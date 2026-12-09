import { describe, expect, it } from 'vitest';
import { Frustum, Matrix4, Ray, Vector3, degToRad } from '@ure/math';
import {
  Heightmap,
  type ITerrainChunkStreamer,
  STITCH_EAST,
  STITCH_NORTH,
  STITCH_SOUTH,
  STITCH_WEST,
  Terrain,
  TerrainSplatMap,
  buildTerrainChunkMesh,
  generateProceduralHeightmap,
} from '@ure/terrain';

describe('@ure/terrain Heightmap, 16-mask LOD Stitching, Chunks, Raycast & SplatMap', () => {
  it('matches getHeightAt exactly to rendered diagonal triangles and analytic slope normals', () => {
    // 2x2 non-planar saddle cell: h00=0, h10=2, h01=4, h11=10 over [0,2]x[0,2]
    const hm = new Heightmap({
      widthSamples: 2,
      depthSamples: 2,
      worldWidth: 2,
      worldDepth: 2,
      originX: 0,
      originZ: 0,
      heights: new Float32Array([0, 2, 4, 10]),
    });

    // Lower-left triangle (fx=0.25 <= fz=0.75): h00 + fx*(h11-h01) + fz*(h01-h00) = 0 + 0.25*6 + 0.75*4 = 4.5
    expect(hm.getHeightAt(0.5, 1.5)).toBeCloseTo(4.5, 5);
    // Upper-right triangle (fx=0.75 > fz=0.25): h00 + fx*(h10-h00) + fz*(h11-h10) = 0 + 0.75*2 + 0.25*8 = 3.5
    expect(hm.getHeightAt(1.5, 0.5)).toBeCloseTo(3.5, 5);

    // Flat linear ramp along X (slope +1): normal should be (-1, 1, 0).normalize()
    const ramp = new Heightmap({
      widthSamples: 5,
      depthSamples: 5,
      worldWidth: 4,
      worldDepth: 4,
      originX: 0,
      originZ: 0,
      heights: new Float32Array(Array.from({ length: 25 }, (_, i) => i % 5)),
    });
    const n = ramp.getNormalAt(2, 2);
    expect(n.x).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(n.y).toBeCloseTo(Math.SQRT1_2, 5);
    expect(n.z).toBeCloseTo(0, 5);

    // Grayscale pixel loader
    const px = new Uint8Array([0, 255, 128, 255]);
    const fromPx = Heightmap.fromPixels(px, 2, 2, 10, 10, 0, 10, 1);
    expect(fromPx.getSample(0, 0)).toBeCloseTo(0, 5);
    expect(fromPx.getSample(1, 0)).toBeCloseTo(10, 5);
    expect(fromPx.getSample(0, 1)).toBeCloseTo((128 / 255) * 10, 3);
  });

  it('produces upward CCW watertight geometry with zero T-junction edge vertices across all 16 stitch masks', () => {
    const hm = generateProceduralHeightmap({
      cellsX: 16,
      cellsZ: 16,
      worldWidth: 16,
      worldDepth: 16,
      seed: 7,
    });

    for (let mask = 0; mask < 16; mask++) {
      const mesh = buildTerrainChunkMesh(hm, {
        id: `chunk-mask-${mask}`,
        startCellX: 0,
        startCellZ: 0,
        cellsX: 16,
        cellsZ: 16,
        lod: 0,
        stitchMask: mask,
      });
      const prim = mesh.primitives[0];
      expect(prim).toBeDefined();
      if (!prim || !prim.indices) continue;

      const data = prim.vertices.data;
      const stride = prim.vertices.strideBytes / 4;
      const vertsX = 17;

      // Verify every triangle has +Y CCW winding AND no stitched border references odd edge vertices
      for (let t = 0; t < prim.indices.length; t += 3) {
        const i0 = prim.indices[t] ?? 0;
        const i1 = prim.indices[t + 1] ?? 0;
        const i2 = prim.indices[t + 2] ?? 0;

        for (const vi of [i0, i1, i2]) {
          const c = vi % vertsX;
          const r = Math.floor(vi / vertsX);
          if ((mask & STITCH_NORTH) !== 0 && r === 0) expect(c % 2).toBe(0);
          if ((mask & STITCH_SOUTH) !== 0 && r === 16) expect(c % 2).toBe(0);
          if ((mask & STITCH_WEST) !== 0 && c === 0) expect(r % 2).toBe(0);
          if ((mask & STITCH_EAST) !== 0 && c === 16) expect(r % 2).toBe(0);
        }

        const ax = data[i0 * stride] ?? 0;
        const az = data[i0 * stride + 2] ?? 0;
        const bx = data[i1 * stride] ?? 0;
        const bz = data[i1 * stride + 2] ?? 0;
        const cx = data[i2 * stride] ?? 0;
        const cz = data[i2 * stride + 2] ?? 0;
        // 2D XZ cross product for +Y upward normal: (bz - az)*(cx - ax) - (bx - ax)*(cz - az) > 0
        const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        expect(ny).toBeGreaterThan(0);
      }
    }
  });

  it('enforces max 1-level neighbor LOD invariant, caches meshes, supports streaming and frustum culling', () => {
    const hm = generateProceduralHeightmap({
      cellsX: 64,
      cellsZ: 64,
      worldWidth: 64,
      worldDepth: 64,
      seed: 99,
      flatCenterRadius: 4,
      plateauHeight: 0,
    });
    expect(hm.getHeightAt(0, 0)).toBeCloseTo(0, 4);

    let loadedCount = 0;
    let unloadedCount = 0;
    let maxRadius = 100;
    const streamer: ITerrainChunkStreamer = {
      shouldLoadChunk: (chunk, cam) => {
        const cx = (chunk.bounds.min.x + chunk.bounds.max.x) * 0.5;
        const cz = (chunk.bounds.min.z + chunk.bounds.max.z) * 0.5;
        return Math.hypot(cx - cam.x, cz - cam.z) <= maxRadius;
      },
      onChunkLoaded: () => {
        loadedCount++;
      },
      onChunkUnloaded: () => {
        unloadedCount++;
      },
    };

    const terrain = new Terrain({
      id: 'alpine',
      heightmap: hm,
      chunkCells: 16,
      lodDistances: [8, 20],
      streamer,
    });

    const camPos = new Vector3(-28, 12, -28);
    const view = new Matrix4().lookAt(camPos, new Vector3(0, 0, 0), Vector3.UP);
    const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 200);
    const frustum = new Frustum().setFromViewProjection(new Matrix4().multiplyMatrices(proj, view));

    const stats1 = terrain.update(camPos, frustum);
    expect(stats1.totalChunks).toBe(16);
    expect(stats1.loadedChunks).toBe(16);
    expect(loadedCount).toBe(16);
    expect(stats1.rebuiltMeshes).toBe(16);
    expect(stats1.visibleChunks).toBeGreaterThan(0);

    // Every pair of adjacent chunks must satisfy |lodA - lodB| <= 1
    for (let cz = 0; cz < terrain.chunksZ; cz++) {
      for (let cx = 0; cx < terrain.chunksX; cx++) {
        const cur = terrain.getChunk(cx, cz);
        const east = terrain.getChunk(cx + 1, cz);
        const south = terrain.getChunk(cx, cz + 1);
        if (cur && east) expect(Math.abs(cur.lod - east.lod)).toBeLessThanOrEqual(1);
        if (cur && south) expect(Math.abs(cur.lod - south.lod)).toBeLessThanOrEqual(1);
      }
    }

    // Second update at identical position hits mesh cache (0 rebuilds!)
    const stats2 = terrain.update(camPos, frustum);
    expect(stats2.rebuiltMeshes).toBe(0);

    // Shrink streaming window -> distant chunks unload cleanly
    maxRadius = 18;
    const stats3 = terrain.update(camPos, frustum);
    expect(stats3.loadedChunks).toBeLessThan(16);
    expect(unloadedCount).toBeGreaterThan(0);

    terrain.dispose();
  });

  it('hits procedural hills precisely with 2D DDA raycast and synthesizes valid biome SplatMap textures', () => {
    const hm = generateProceduralHeightmap({
      cellsX: 32,
      cellsZ: 32,
      worldWidth: 32,
      worldDepth: 32,
      maxHeight: 8,
      minHeight: 0,
      seed: 123,
    });
    const terrain = new Terrain({ heightmap: hm, chunkCells: 16 });

    // Oblique ray shooting down onto center hills
    const ray = new Ray(new Vector3(-12, 20, -10), new Vector3(0.45, -0.78, 0.42).normalize());
    const hit = terrain.raycast(ray, 150);
    expect(hit).not.toBeNull();
    if (hit) {
      const exactH = terrain.getHeightAt(hit.point.x, hit.point.z);
      expect(hit.point.y).toBeCloseTo(exactH, 3);
      expect(hit.normal.y).toBeGreaterThan(0);
      expect(hit.distance).toBeGreaterThan(0);
    }

    // Ray aiming upward into sky misses terrain
    const miss = terrain.raycast(new Ray(new Vector3(0, 20, 0), new Vector3(0, 1, 0)));
    expect(miss).toBeNull();

    // Splat map weights sum to 1 and produce valid RGBA8 PBR maps
    const splat = new TerrainSplatMap(hm, { resolution: 64 });
    const [wS, wG, wR, wSn] = splat.getWeightsAt(0, 0);
    expect(wS + wG + wR + wSn).toBeCloseTo(1, 4);

    const maps = splat.buildSurfaceMaps();
    expect(maps.albedoRgba.length).toBe(64 * 64 * 4);
    expect(maps.normalRgba.length).toBe(64 * 64 * 4);
    expect(maps.metallicRoughnessRgba.length).toBe(64 * 64 * 4);
    expect(maps.occlusionRgba.length).toBe(64 * 64 * 4);
    terrain.dispose();
  });
});
