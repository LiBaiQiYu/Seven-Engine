import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  RenderGraph,
  type RenderPass,
  SceneOverlayRenderPass,
  createDefaultEnvironment,
  createGraphicsSession,
} from '../src';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 100,
  };
}

function makePass(name: string, log: string[]): RenderPass {
  return {
    name,
    enabled: true,
    execute: () => {
      log.push(name);
    },
  };
}

describe('Custom RenderPass ordering & SceneOverlayRenderPass (ADR-0111)', () => {
  it('supports insertPassBefore, insertPassAfter, and removePass around shadow and postprocess', () => {
    const graph = new RenderGraph();
    const order: string[] = [];
    graph.registerPass(makePass('shadow', order));
    graph.registerPass(makePass('opaque', order));
    graph.registerPass(makePass('postprocess', order));

    graph.insertPassBefore('postprocess', makePass('pre-post', order));
    graph.insertPassAfter('postprocess', makePass('after-post', order));
    graph.insertPassBefore('opaque', makePass('before-opaque', order));

    expect(graph.validate().executionOrder).toEqual([
      'shadow',
      'before-opaque',
      'opaque',
      'pre-post',
      'postprocess',
      'after-post',
    ]);

    const dummyCtx = {
      stats: { drawCalls: 0, triangles: 0 },
      backend: {},
    } as unknown as Parameters<RenderPass['execute']>[0];
    graph.executeShadowPasses(dummyCtx, true);
    graph.executeMainAndPostPasses(dummyCtx, true);
    expect(order).toEqual([
      'shadow',
      'before-opaque',
      'opaque',
      'pre-post',
      'postprocess',
      'after-post',
    ]);

    expect(graph.removePass('pre-post')).toBe(true);
    expect(graph.removePass('non-existent')).toBe(false);
    expect(graph.getPass('pre-post')).toBeUndefined();
    expect(graph.validate().executionOrder).toEqual([
      'shadow',
      'before-opaque',
      'opaque',
      'postprocess',
      'after-post',
    ]);
  });

  it('delegates pass registration, insertion, and removal through GraphicsSession', async () => {
    const mock = new MockRenderBackend();
    const session = await createGraphicsSession({
      backend: { backend: mock, deviceInfo: 'Mock', dispose: () => mock.dispose() },
      viewport: { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
      quality: 'balanced',
    });

    const log: string[] = [];
    session.insertPassBefore('postprocess', makePass('custom.pre', log));
    session.insertPassAfter('postprocess', makePass('custom.post', log));
    expect(session.getPass('custom.pre')).toBeDefined();
    expect(session.getPass('custom.post')).toBeDefined();

    const names = session.getPasses().map((p) => p.name);
    const preIdx = names.indexOf('custom.pre');
    const postIdx = names.indexOf('postprocess');
    const afterIdx = names.indexOf('custom.post');
    expect(preIdx).toBeGreaterThanOrEqual(0);
    expect(preIdx).toBeLessThan(postIdx);
    expect(afterIdx).toBe(postIdx + 1);

    expect(session.removePass('custom.pre')).toBe(true);
    expect(session.removePass('custom.post')).toBe(true);
    session.dispose();
  });

  it('renders live overlay into MSAA transient target when reveal < 1 and bypasses when reveal >= 1', () => {
    const mock = new MockRenderBackend();
    mock.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.postProcess.enabled = true;
    env.postProcess.msaaSamples = 4;
    const renderer = new ForwardRenderer(mock, env);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'ov.box' }));
    const mat = new Material({ id: 'ov.mat', shadingModel: 'pbr' });
    const overrideMat = new Material({ id: 'ov.ink', shadingModel: 'unlit' });

    const overlayPass = new SceneOverlayRenderPass({
      name: 'test.overlay',
      reveal: 1,
      paperGrid: true,
      paperColor: [0.95, 0.94, 0.91],
      gridColor: [0.44, 0.56, 0.42],
      inkColor: [0.17, 0.23, 0.17],
      inkOpacity: 0.85,
      overrideMaterial: overrideMat,
      collectItems: (_ctx, out) => {
        out.push({ mesh, material: mat, worldMatrix: new Matrix4() });
      },
    });
    renderer.insertPassBefore('postprocess', overlayPass);
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 2 },
      QUALITY_PRESETS.quality,
    );

    // reveal = 1 -> zero transient target allocations, overlay null.
    renderer.renderFrame(makeCamera(), vp, [{ mesh, material: mat, worldMatrix: new Matrix4() }]);
    expect(mock.lastPostProcessOverlay).toBeNull();
    expect(renderer.getTransientPoolStats().totalTargets).toBe(0);

    // reveal = 0.4 -> acquires transient target, draws with overrideMaterial, forwards overlay.
    overlayPass.reveal = 0.4;
    const drawsBefore = mock.recordedDraws.length;
    renderer.renderFrame(makeCamera(), vp, [{ mesh, material: mat, worldMatrix: new Matrix4() }]);
    expect(renderer.getTransientPoolStats().totalTargets).toBe(1);
    expect(mock.lastPostProcessOverlay).not.toBeNull();
    expect(mock.lastPostProcessOverlay).toMatchObject({
      reveal: 0.4,
      paperGrid: true,
      inkOpacity: 0.85,
    });
    expect(mock.lastPostProcessOverlay?.target.id).toContain('overlay');
    const overlayDraw = mock.recordedDraws
      .slice(drawsBefore)
      .find((d) => d.materialId === 'ov.ink');
    expect(overlayDraw).toBeDefined();
    expect(overlayDraw?.shadingModel).toBe('unlit');
    expect(overlayDraw?.applyOutputEncoding).toBe(false);

    renderer.dispose();
  });
});
