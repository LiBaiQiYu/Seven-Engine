import { describe, expect, it, vi } from 'vitest';
import { ForwardRenderer, Material, MockRenderBackend, pipelineStatesEqual } from '../src/index';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';

function makeCamera() {
  const view = new Matrix4().makeTranslation(0, 0, -10);
  const proj = new Matrix4().perspective(Math.PI / 3, 16 / 9, 0.1, 100);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: new Vector3(0, 0, 10),
    near: 0.1,
    far: 100,
  };
}

describe('ADR-0100 MSAA, alphaToCoverage & contact shadow scale', () => {
  it('propagates alphaToCoverage through Material state, clone, and pipelineStatesEqual', () => {
    const mat = new Material({ id: 'mesh', alphaMode: 'mask', alphaToCoverage: true });
    expect(mat.alphaToCoverage).toBe(true);
    expect(mat.getPipelineState().alphaToCoverage).toBe(true);

    const cloned = mat.clone('mesh_copy');
    expect(cloned.alphaToCoverage).toBe(true);
    expect(pipelineStatesEqual(mat.getPipelineState(), cloned.getPipelineState())).toBe(true);

    const plain = mat.clone({ id: 'mesh_plain', alphaToCoverage: false });
    expect(plain.alphaToCoverage).toBe(false);
    expect(pipelineStatesEqual(mat.getPipelineState(), plain.getPipelineState())).toBe(false);
  });

  it('recreates scene target when msaaSamples changes and forwards contact shadow scale', () => {
    const backend = new MockRenderBackend();
    const createFbSpy = vi.spyOn(backend, 'createFramebuffer');
    const destroyFbSpy = vi.spyOn(backend, 'destroyFramebuffer');
    const postSpy = vi.spyOn(backend, 'renderPostProcess');

    const renderer = new ForwardRenderer(backend);
    const vp = computeViewportMetrics(
      { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const cam = makeCamera();

    renderer.environment.postProcess.enabled = true;
    renderer.environment.postProcess.msaaSamples = 4;
    renderer.environment.shadows.contactShadowsEnabled = true;
    renderer.environment.shadows.contactShadowMaxDistance = 4200;
    renderer.environment.shadows.contactShadowThickness = 14;

    renderer.renderFrame(cam, vp, []);
    expect(createFbSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: '__ure_scene_target__', sampleCount: 4, colorAttachments: 2 }),
    );
    expect(postSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      null,
      null,
      null,
      expect.objectContaining({
        contactShadowMaxDistance: 4200,
        contactShadowThickness: 14,
      }),
      null,
    );

    renderer.environment.postProcess.msaaSamples = 1;
    renderer.renderFrame(cam, vp, []);
    expect(destroyFbSpy).toHaveBeenCalled();
    expect(createFbSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: '__ure_scene_target__', sampleCount: 1 }),
    );
    renderer.dispose();
  });
});
