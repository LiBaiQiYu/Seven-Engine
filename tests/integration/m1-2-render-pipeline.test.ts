import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  createBoxGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createSpriteQuadGeometry,
} from '@ure/geometry';
import {
  Material,
  type MeshHandle,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule, type VisibleRenderableItem } from '@ure/scene';

describe('Integration (M1.2): Decoupled Scene + Camera + Geometry + ForwardRenderer pipeline', () => {
  it('renders 3D Box/Sphere/Plane and 2D Sprite across Perspective & Orthographic cameras via adapter bridge', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 2 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new SceneModule('RenderDemo'))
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

    // Upload geometries & create materials
    const meshes = new Map<string, MeshHandle>();
    const box = createBoxGeometry();
    const sphere = createSphereGeometry();
    const plane = createPlaneGeometry({ width: 10, depth: 10 });
    const sprite = createSpriteQuadGeometry({ width: 1.5, height: 1.5 });
    for (const m of [box, sphere, plane, sprite]) {
      meshes.set(m.id, renderer.uploadMesh(m));
    }

    const materials = new Map<string, Material>([
      ['lit', new Material({ id: 'lit', shadingModel: 'lit-basic', alphaMode: 'opaque' })],
      [
        'sprite',
        new Material({ id: 'sprite', shadingModel: 'unlit', alphaMode: 'blend', cullMode: 'none' }),
      ],
    ]);

    scene.createNode({
      id: 'ground',
      renderable: { meshId: plane.id, materialId: 'lit', localBounds: plane.bounds },
    });
    scene
      .createNode({
        id: 'box',
        renderable: { meshId: box.id, materialId: 'lit', localBounds: box.bounds },
      })
      .transform.setPosition(-1.5, 0.5, 0);
    scene
      .createNode({
        id: 'sphere',
        renderable: { meshId: sphere.id, materialId: 'lit', localBounds: sphere.bounds },
      })
      .transform.setPosition(1.5, 0.5, 0);
    scene
      .createNode({
        id: 'hud-sprite',
        renderable: { meshId: sprite.id, materialId: 'sprite', localBounds: sprite.bounds },
      })
      .transform.setPosition(0, 1.5, 1);

    engine.tick(1 / 60);

    // Adapter bridge: Scene -> RenderSubmissionItem[] (Scene never imports Renderer; Renderer never imports Scene)
    const collected: VisibleRenderableItem[] = [];
    const buildSubmissions = (
      visible: readonly VisibleRenderableItem[],
    ): RenderSubmissionItem[] => {
      const list: RenderSubmissionItem[] = [];
      for (const item of visible) {
        const mesh = meshes.get(item.renderable.meshId);
        const material = materials.get(item.renderable.materialId);
        if (!mesh || !material) continue;
        list.push({
          mesh,
          material,
          worldMatrix: item.node.worldMatrix,
          worldBounds: item.node.worldBounds,
          renderOrder: item.renderable.renderOrder,
          layerMask: item.node.layerMask,
        });
      }
      return list;
    };

    const vp = engine.getViewport();

    // Render with PerspectiveCamera
    const persp = new PerspectiveCamera({ position: { x: 0, y: 3, z: 7 } }).applyViewport(vp);
    scene.collectVisibleRenderables(collected, persp.frustum);
    const perspStats = renderer.renderFrame(
      persp.getViewSnapshot(),
      vp,
      buildSubmissions(collected),
    );
    expect(perspStats.opaqueCalls).toBe(3);
    expect(perspStats.transparentCalls).toBe(1);
    expect(perspStats.shadowDrawCalls).toBe(3);
    expect(perspStats.postProcessActive).toBe(true);
    expect(perspStats.drawCalls).toBe(8);

    // Switch to OrthographicCamera seamlessly
    const ortho = new OrthographicCamera({
      position: { x: 0, y: 3, z: 7 },
      orthoSize: 5,
    }).applyViewport(vp);
    scene.collectVisibleRenderables(collected, ortho.frustum);
    const orthoStats = renderer.renderFrame(
      ortho.getViewSnapshot(),
      vp,
      buildSubmissions(collected),
    );
    expect(orthoStats.opaqueCalls).toBe(3);
    expect(orthoStats.transparentCalls).toBe(1);
    expect(orthoStats.drawCalls).toBe(8);

    engine.dispose();
    expect(backend.liveMeshes.size).toBe(0);
  });
});
