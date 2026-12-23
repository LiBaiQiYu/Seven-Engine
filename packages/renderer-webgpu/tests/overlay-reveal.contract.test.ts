import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type RenderCameraView,
  SceneOverlayRenderPass,
  createDefaultEnvironment,
} from '@ure/renderer-core';
import { WebGPUBackend } from '../src';
import { WGSL_POST, packPostOverlayUniforms } from '../src/wgsl-post';
import { createMockWebGpuDevice } from './mock-device';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100, 'zero-to-one');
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

describe('Dual-scene overlay & reveal parity (ADR-0111)', () => {
  it('packs WGSL overlay uniforms consistently and keeps GLSL/WGSL shader contracts aligned', () => {
    const buf = new Float32Array(96);
    packPostOverlayUniforms(
      buf,
      80,
      {
        target: { id: 'ov', width: 640, height: 360 },
        reveal: 0.35,
        paperGrid: true,
        gridDpr: 2,
        paperColor: [0.9, 0.88, 0.85],
        gridColor: [0.4, 0.5, 0.4],
        inkColor: [0.1, 0.2, 0.1],
        inkOpacity: 0.8,
      },
      true,
    );
    expect(buf[80]).toBe(1);
    expect(buf[81]).toBeCloseTo(0.35);
    expect(buf[82]).toBe(1);
    expect(buf[83]).toBe(2);
    expect(buf[84]).toBeCloseTo(0.9);
    expect(buf[87]).toBe(1);
    expect(buf[91]).toBeCloseTo(0.8);
    expect(buf[92]).toBeCloseTo(0.1);

    // Inactive when hasOverlay is false.
    packPostOverlayUniforms(buf, 80, null, false);
    expect(buf[80]).toBe(0);
    expect(buf[81]).toBe(1);

    // Verify WebGPU shader contract exists.
    expect(WGSL_POST).toContain('@binding(7) var overlayTex');
    expect(WGSL_POST).toContain('overlayParams');
    expect(WGSL_POST).toContain('input.clip.xy');
  });

  it('executes WebGPU live SceneOverlayRenderPass + prewarm with zero sync pipeline compiles', async () => {
    const { device, context } = createMockWebGpuDevice();
    let syncCalls = 0;
    const syncLabels: string[] = [];
    const origSync = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      syncLabels.push(`${desc.vertex.entryPoint}/${desc.fragment?.entryPoint ?? 'depth'}`);
      return origSync(desc);
    };
    device.createRenderPipelineAsync = (desc) => Promise.resolve(origSync(desc));

    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = false;
    env.postProcess.dofEnabled = false;
    env.postProcess.fxaaEnabled = true;
    env.postProcess.msaaSamples = 4;

    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'ov.webgpu.box' }));
    const colorMat = new Material({ id: 'color.mat', shadingModel: 'pbr', castShadow: false });
    const inkMat = new Material({ id: 'ink.mat', shadingModel: 'unlit', castShadow: false });

    const overlayPass = new SceneOverlayRenderPass({
      name: 'sketch.overlay',
      reveal: 0.5,
      paperGrid: true,
      inkColor: [0.169, 0.227, 0.173],
      inkOpacity: 0.85,
      overrideMaterial: inkMat,
      collectItems: (_ctx, out) => {
        out.push({ mesh: box, material: inkMat, worldMatrix: new Matrix4() });
      },
    });
    renderer.insertPassBefore('postprocess', overlayPass);

    const items = [
      { mesh: box, material: colorMat, worldMatrix: new Matrix4(), castShadow: false },
      { mesh: box, material: inkMat, worldMatrix: new Matrix4(), castShadow: false },
    ];
    const pre = await renderer.prewarm({ items });
    expect(pre.cancelled).toBe(false);
    expect(pre.failedPipelines).toBe(0);
    expect(syncCalls).toBe(0);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, [items[0] as NonNullable<(typeof items)[0]>]);
    expect(syncLabels).toEqual([]);
    expect(syncCalls).toBe(0);

    renderer.dispose();
    backend.dispose();
  });
});
