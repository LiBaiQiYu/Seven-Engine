import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import {
  ClothSimulator,
  GrassTrampleTrail,
  WindField,
  createDynamicTreeGeometry,
  createGrassBladeGeometry,
  scatterGrassField,
} from '@ure/dynamics';
import { DEG_TO_RAD, Matrix4, Vector3 } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
  createFoliageWindParams,
  createSubsurfaceParams,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';

describe('Integration: Phase 5 Natural World Dynamics — Wind, PBD Cloth, Instanced Grass & Dynamic Trees (ADR-0023)', () => {
  it('simulates unified WindField driving PBD cloth buffer streaming, interactive grass parting, and wind trees end-to-end', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Error,
        qualityTier: 'quality',
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(),
    });

    engine
      .registerModule({
        name: 'mock-backend',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      })
      .registerModule(new SceneModule())
      .registerModule(new RendererModule())
      .registerModule(new DebugModule());

    await engine.initialize();

    const scene = engine.resolve(SCENE_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);
    const debug = engine.resolve(DEBUG_TOKEN);

    const wind = new WindField({ direction: { x: 0.8, y: 0, z: 0.6 }, speed: 6.5 });
    wind.addImpulse({ position: { x: 0, y: 1, z: 0 }, radius: 9, strength: 16, duration: 1.2 });

    const cloth = new ClothSimulator({
      id: 'int-banner',
      cols: 10,
      rows: 10,
      width: 2.0,
      height: 2.2,
      origin: { x: 0, y: 3.2, z: 0 },
      pinPreset: 'top-edge',
    });
    const clothHandle = renderer.uploadMesh(cloth.mesh, true);
    const clothMat = new Material({
      id: 'int-cloth-mat',
      shadingModel: 'pbr',
      doubleSided: true,
      subsurface: createSubsurfaceParams({ strength: 0.8 }),
    });

    const tree = createDynamicTreeGeometry({
      id: 'int-oak',
      archetype: 'oak',
      height: 6.5,
      seed: 99,
    });
    const trunkHandle = renderer.uploadMesh(tree.trunkMesh);
    const canopyHandle = renderer.uploadMesh(tree.canopyMesh);
    const canopyMat = new Material({
      id: 'int-canopy-mat',
      shadingModel: 'pbr',
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.35,
        branchStrength: 0.25,
        treeHeight: 6.5,
      }),
      subsurface: createSubsurfaceParams({ strength: 1.2 }),
    });
    const treeNode = scene.createNode({ id: 'oak-node', name: 'oak-node' });
    treeNode.transform.setPosition(4, 0, -2);
    scene.updateWorldMatrices();

    const bladeHandle = renderer.uploadMesh(createGrassBladeGeometry('int-blade'));
    const scattered = scatterGrassField({
      count: 120,
      minX: -8,
      maxX: 8,
      minZ: -8,
      maxZ: 8,
      seed: 418,
    });
    const trail = new GrassTrampleTrail();
    const grassBatch = {
      id: 'int-meadow',
      bladeMesh: bladeHandle,
      instanceData: scattered.instanceData,
      instanceCount: scattered.instanceCount,
      instanceVersion: 1,
      baseColor: { r: 0.08, g: 0.22, b: 0.08, a: 1 },
      tipColor: { r: 0.42, g: 0.78, b: 0.2, a: 1 },
      interactors: trail.interactors,
    };

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.2, far: 120 });
    camera.position.set(0, 4.2, 12);
    camera.lookAt({ x: 0, y: 1.8, z: 0 });
    camera.applyViewport(vp);

    const identity = new Matrix4();
    for (let f = 0; f < 10; f++) {
      const dt = 1 / 60;
      wind.update(dt);
      renderer.environment.wind.enabled = true;
      renderer.environment.wind.speed = wind.speed;
      renderer.environment.wind.time = wind.time;

      const actorPos = { x: -2 + f * 0.4, y: 0.8, z: 0.5 };
      trail.updatePrimary(actorPos, 1.4, dt);
      cloth.step(dt, wind, [{ kind: 'sphere', position: actorPos, radius: 0.7 }]);
      renderer.updateMeshVertices(clothHandle.id, 0, cloth.vertexData);

      const stats = renderer.renderFrame(
        camera.getViewSnapshot(),
        vp,
        [
          { mesh: clothHandle, material: clothMat, worldMatrix: identity, castShadow: true },
          {
            mesh: trunkHandle,
            material: canopyMat,
            worldMatrix: treeNode.worldMatrix,
            castShadow: true,
          },
          {
            mesh: canopyHandle,
            material: canopyMat,
            worldMatrix: treeNode.worldMatrix,
            castShadow: true,
          },
        ],
        undefined,
        0xffffffff,
        [],
        null,
        [],
        [grassBatch],
      );

      expect(stats.opaqueCalls).toBe(3);
      expect(stats.grassCalls).toBe(1);
      expect(stats.grassBlades).toBe(120);
      debug.profiler.record({
        frameTimeMs: 16.6,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
      });
    }

    expect(backend.meshVertexUpdates).toBe(10);
    expect(backend.recordedGrassBlades).toBe(1200);
    const hemPos = cloth.getVertexPosition(5, 10, new Vector3());
    expect(
      Number.isFinite(hemPos.x) && Number.isFinite(hemPos.y) && Number.isFinite(hemPos.z),
    ).toBe(true);
    expect(debug.profiler.getSummary().sampleCount).toBe(10);

    engine.dispose();
  });
});
