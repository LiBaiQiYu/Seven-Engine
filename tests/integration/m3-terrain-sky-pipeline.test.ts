import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { Matrix4, Ray, Vector3 } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
} from '@ure/renderer-core';
import {
  TERRAIN_TOKEN,
  Terrain,
  TerrainModule,
  TerrainSplatMap,
  generateProceduralHeightmap,
} from '@ure/terrain';

describe('Integration (M3 Terrain & Environment): Chunked LOD Terrain + Splat PBR + Shadows + SkyRenderPass', () => {
  it('renders visible LOD-stitched terrain chunks with PBR splat maps, PCF shadows, Sky dome, and exact raycast', async () => {
    const backend = new MockRenderBackend();
    const hm = generateProceduralHeightmap({
      cellsX: 32,
      cellsZ: 32,
      worldWidth: 32,
      worldDepth: 32,
      maxHeight: 5,
      seed: 42,
    });
    const terrain = new Terrain({
      id: 'valley',
      heightmap: hm,
      chunkCells: 16,
      lodDistances: [12, 24],
    });

    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new TerrainModule(terrain))
      .registerModule(new RendererModule())
      .registerModule({
        name: 'mock-gpu',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      });

    await engine.initialize();

    const activeTerrain = engine.resolve(TERRAIN_TOKEN) as Terrain;
    const renderer = engine.resolve(RENDERER_TOKEN);
    renderer.environment.sky.enabled = true;

    const maps = new TerrainSplatMap(hm, { resolution: 64 }).buildSurfaceMaps();
    const albedoTex = renderer.uploadTexture({
      id: 'terrain.albedo',
      width: maps.width,
      height: maps.height,
      data: maps.albedoRgba,
    });
    const normalTex = renderer.uploadTexture({
      id: 'terrain.normal',
      width: maps.width,
      height: maps.height,
      data: maps.normalRgba,
    });
    const terrainMat = new Material({
      id: 'mat.terrain',
      shadingModel: 'pbr',
      baseColorTexture: albedoTex,
      normalTexture: normalTex,
      castShadow: true,
      receiveShadow: true,
    });

    const vp = engine.getViewport();
    const cam = new PerspectiveCamera({ position: { x: 0, y: 12, z: 22 } })
      .lookAt({ x: 0, y: 1, z: 0 })
      .applyViewport(vp);

    const tStats = activeTerrain.update(cam.position, cam.frustum);
    expect(tStats.visibleChunks).toBe(4);

    const identity = new Matrix4();
    const submissions: RenderSubmissionItem[] = [];
    for (const chunk of activeTerrain.getVisibleChunks()) {
      if (!chunk.mesh) continue;
      submissions.push({
        mesh: renderer.uploadMesh(chunk.mesh),
        material: terrainMat,
        worldMatrix: identity,
        worldBounds: chunk.bounds,
      });
    }

    const rStats = renderer.renderFrame(cam.getViewSnapshot(), vp, submissions);
    expect(rStats.opaqueCalls).toBe(4);
    expect(rStats.shadowDrawCalls).toBe(4);
    expect(rStats.skyRendered).toBe(true);
    expect(rStats.postProcessActive).toBe(true);
    expect(backend.skyPassesExecuted).toBe(1);
    expect(rStats.drawCalls).toBe(4 + 4 + 1 + 1); // 4 shadow + 4 terrain + 1 sky + 1 postprocess

    // Raycast from camera toward origin must hit terrain precisely on its surface
    const ray = new Ray(cam.position.clone(), new Vector3(0, -11, -22).normalize());
    const hit = activeTerrain.raycast(ray, 100);
    expect(hit).not.toBeNull();
    if (hit) {
      expect(hit.point.y).toBeCloseTo(activeTerrain.getHeightAt(hit.point.x, hit.point.z), 3);
    }

    engine.dispose();
    expect(backend.liveMeshes.size).toBe(0);
  });
});
