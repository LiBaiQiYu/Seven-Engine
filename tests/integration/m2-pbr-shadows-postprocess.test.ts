import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import { createBoxGeometry, createPlaneGeometry, createSphereGeometry } from '@ure/geometry';
import {
  Material,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  createPointLight,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule, type VisibleRenderableItem } from '@ure/scene';

describe('Integration (M2): PBR Materials, Directional Shadows, Point Lights & Quality-Driven PostProcess', () => {
  it('orchestrates 4-pass forward pipeline and scales shadow/postprocess cost across QualityTiers', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        qualityTier: 'quality',
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new SceneModule('M2Showcase'))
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
    engine.start();

    const scene = engine.resolve(SCENE_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);

    const plane = createPlaneGeometry({ width: 12, depth: 12 });
    const box = createBoxGeometry();
    const sphere = createSphereGeometry({ radius: 0.65 });

    const meshes = new Map([
      [plane.id, renderer.uploadMesh(plane)],
      [box.id, renderer.uploadMesh(box)],
      [sphere.id, renderer.uploadMesh(sphere)],
    ]);
    const normalMap = renderer.createNormalMapTexture('bevel', 64, 4, 2.0);

    const materials = new Map<string, Material>([
      [
        'ground',
        new Material({
          id: 'ground',
          shadingModel: 'pbr',
          metallic: 0.05,
          roughness: 0.78,
          castShadow: false,
          receiveShadow: true,
        }),
      ],
      [
        'metal-sphere',
        new Material({
          id: 'metal-sphere',
          shadingModel: 'pbr',
          metallic: 0.95,
          roughness: 0.15,
          castShadow: true,
          receiveShadow: true,
        }),
      ],
      [
        'normal-box',
        new Material({
          id: 'normal-box',
          shadingModel: 'pbr',
          metallic: 0.2,
          roughness: 0.45,
          normalTexture: normalMap,
          castShadow: true,
          receiveShadow: true,
        }),
      ],
    ]);

    scene.createNode({
      id: 'ground',
      renderable: { meshId: plane.id, materialId: 'ground', localBounds: plane.bounds },
    });
    scene
      .createNode({
        id: 'box',
        renderable: { meshId: box.id, materialId: 'normal-box', localBounds: box.bounds },
      })
      .transform.setPosition(-1.4, 0.6, 0);
    scene
      .createNode({
        id: 'sphere',
        renderable: { meshId: sphere.id, materialId: 'metal-sphere', localBounds: sphere.bounds },
      })
      .transform.setPosition(1.4, 0.7, 0);

    renderer.environment.pointLights.push(
      createPointLight({ x: 0, y: 2.5, z: 2 }, { r: 1, g: 0.75, b: 0.4, a: 1 }, 10, 12, 'accent'),
    );

    engine.tick(1 / 60);

    const visible: VisibleRenderableItem[] = [];
    const renderAtCurrentQuality = () => {
      const vp = engine.getViewport();
      const cam = new PerspectiveCamera({ position: { x: 0, y: 3.5, z: 7 } }).applyViewport(vp);
      scene.collectVisibleRenderables(visible, cam.frustum);
      const items: RenderSubmissionItem[] = [];
      for (const v of visible) {
        const mesh = meshes.get(v.renderable.meshId);
        const material = materials.get(v.renderable.materialId);
        if (mesh && material) {
          items.push({
            mesh,
            material,
            worldMatrix: v.node.worldMatrix,
            worldBounds: v.node.worldBounds,
          });
        }
      }
      return renderer.renderFrame(cam.getViewSnapshot(), vp, items);
    };

    // Quality tier: 2048px PCF shadow map + ACES PostProcess FBO
    const qStats = renderAtCurrentQuality();
    expect(qStats.shadowResolution).toBe(2048);
    expect(qStats.shadowDrawCalls).toBe(2); // box + sphere (ground has castShadow=false)
    expect(qStats.opaqueCalls).toBe(3);
    expect(qStats.postProcessActive).toBe(true);
    expect(qStats.drawCalls).toBe(6); // 2 shadow + 3 opaque + 1 postprocess

    // Balanced tier: 1024px PCF shadow map + PostProcess FBO
    engine.setQualityTier('balanced');
    const bStats = renderAtCurrentQuality();
    expect(bStats.shadowResolution).toBe(1024);
    expect(bStats.postProcessActive).toBe(true);

    // Performance tier: 512px non-PCF shadow map + zero post-process FBO overhead
    engine.setQualityTier('performance');
    const pStats = renderAtCurrentQuality();
    expect(pStats.shadowResolution).toBe(512);
    expect(renderer.environment.shadows.pcfEnabled).toBe(false);
    expect(pStats.postProcessActive).toBe(false);
    expect(pStats.drawCalls).toBe(5); // 2 shadow + 3 opaque (no postprocess)

    engine.dispose();
    expect(backend.liveMeshes.size).toBe(0);
    expect(backend.liveShadowMaps.size).toBe(0);
    expect(backend.liveFramebuffers.size).toBe(0);
  });
});
