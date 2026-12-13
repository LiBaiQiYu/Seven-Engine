import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, InlineWorkerTransport, LogLevel, ManualClock, WorkerComputePool } from '@ure/core';
import { Matrix4 } from '@ure/math';
import { Material, RENDERER_TOKEN, RendererModule } from '@ure/renderer-core';
import {
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuDeviceLike,
  type GpuTextureLike,
  WebGPUBackendModule,
} from '@ure/renderer-webgpu';
import {
  STITCH_EAST,
  STITCH_SOUTH,
  TERRAIN_CHUNK_JOB_TYPE,
  type TerrainChunkJobInput,
  type TerrainChunkJobOutput,
  buildTerrainChunkMesh,
  generateProceduralHeightmap,
  rehydrateTerrainChunkMesh,
  runTerrainChunkWorkerJob,
} from '@ure/terrain';

function createStubWebGpu(): { device: GpuDeviceLike; context: GpuCanvasContextLike } {
  const makeTex = (w: number, h: number): GpuTextureLike => ({
    width: w,
    height: h,
    createView: () => ({}),
    destroy: () => {},
  });
  const swap = makeTex(800, 600);
  return {
    device: {
      limits: { maxTextureDimension2D: 8192, maxColorAttachments: 8, maxVertexBuffers: 8 },
      queue: { writeBuffer: () => {}, writeTexture: () => {}, submit: () => {} },
      createBuffer: (d): GpuBufferLike => ({ size: d.size, destroy: () => {} }),
      createTexture: (d) => makeTex(d.size.width, d.size.height),
      createShaderModule: (d) => ({ label: d.label }),
      createSampler: () => ({}),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}),
      createCommandEncoder: () => ({
        copyTextureToTexture: () => {},
        beginRenderPass: () => ({
          setPipeline: () => {},
          setBindGroup: () => {},
          setViewport: () => {},
          setVertexBuffer: () => {},
          setIndexBuffer: () => {},
          draw: () => {},
          drawIndexed: () => {},
          end: () => {},
        }),
        finish: () => ({}),
      }),
      destroy: () => {},
    },
    context: {
      configure: () => {},
      getCurrentTexture: () => swap,
    },
  };
}

describe('Integration (M7): Off-Thread Terrain Worker + WebGPU Backend + Adaptive Resolution', () => {
  it('computes bit-identical stitched terrain chunk via WorkerComputePool and renders on WebGPUBackend', async () => {
    // 1. Run terrain mesh generation through WorkerComputePool and compare bit-for-bit against main thread
    const refHeightmap = generateProceduralHeightmap({
      cellsX: 32,
      cellsZ: 32,
      worldWidth: 32,
      worldDepth: 32,
      seed: 77,
      maxHeight: 5,
    });
    const chunkOptions = {
      id: 'chunk-0-0-lod0',
      startCellX: 0,
      startCellZ: 0,
      cellsX: 16,
      cellsZ: 16,
      lod: 0,
      stitchMask: STITCH_EAST | STITCH_SOUTH,
    };

    const transport = new InlineWorkerTransport().registerHandler<
      TerrainChunkJobInput,
      TerrainChunkJobOutput
    >(TERRAIN_CHUNK_JOB_TYPE, runTerrainChunkWorkerJob);
    const pool = new WorkerComputePool([transport]);

    const workerOut = await pool.run<TerrainChunkJobInput, TerrainChunkJobOutput>({
      type: TERRAIN_CHUNK_JOB_TYPE,
      payload: {
        heights: refHeightmap.heights,
        widthSamples: refHeightmap.widthSamples,
        depthSamples: refHeightmap.depthSamples,
        worldWidth: refHeightmap.worldWidth,
        worldDepth: refHeightmap.worldDepth,
        chunkOptions,
      },
    });
    const workerMesh = rehydrateTerrainChunkMesh(workerOut);
    const refMesh = buildTerrainChunkMesh(refHeightmap, chunkOptions);

    expect(workerMesh.totalVertexCount).toBe(refMesh.totalVertexCount);
    expect(workerMesh.totalTriangleCount).toBe(refMesh.totalTriangleCount);
    expect(workerMesh.primitives[0]?.vertices.data).toEqual(refMesh.primitives[0]?.vertices.data);
    expect(workerMesh.primitives[0]?.indices).toEqual(refMesh.primitives[0]?.indices);

    // 2. Mount into Engine using WebGPUBackendModule (`zero-to-one` clip depth) + adaptive resolution
    const { device, context } = createStubWebGpu();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        qualityTier: 'balanced',
        dynamicResolutionEnabled: true,
        initialViewport: { logicalWidth: 390, logicalHeight: 844, devicePixelRatio: 3 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new RendererModule())
      .registerModule(new WebGPUBackendModule({ device, context }));

    await engine.initialize();
    engine.start();

    const renderer = engine.resolve(RENDERER_TOKEN);
    const meshHandle = renderer.uploadMesh(workerMesh);
    const mat = new Material({ id: 'terrain-wgpu', shadingModel: 'pbr' });
    const cam = new PerspectiveCamera({
      position: { x: 0, y: 10, z: 16 },
      clipDepth: renderer.backend.clipDepth,
    })
      .lookAt({ x: 0, y: 0, z: 0 })
      .applyViewport(engine.getViewport());

    const stats = renderer.renderFrame(cam.getViewSnapshot(), engine.getViewport(), [
      { mesh: meshHandle, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(stats.opaqueCalls).toBe(1);
    expect(stats.triangles).toBe(workerMesh.totalTriangleCount);
    // Verify mobile portrait DPR clamping (`3.0 -> 2.0` in balanced profile)
    expect(engine.getViewport().effectiveDpr).toBe(2);
    expect(engine.getViewport().orientation).toBe('portrait');

    pool.dispose();
    engine.dispose();
  });
});
