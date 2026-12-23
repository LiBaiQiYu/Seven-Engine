import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type RenderCameraView,
  createClippingPlane,
  createDefaultEnvironment,
} from '@ure/renderer-core';
import { WebGPUBackend } from '../src';
import {
  CLIP_FULL_MESH_FLOATS,
  CLIP_OFFSET_FLOATS,
  EXT_FULL_MESH_FLOATS,
} from '../src/mesh-uniforms';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';
import { WGSL_SHADOW_DEPTH_SHADER } from '../src/wgsl-shaders';
import { createMockWebGpuDevice } from './mock-device';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.2, 3.5);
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

describe('WebGPU local clipping planes contract (ADR-0113)', () => {
  it('wires clipping helpers into PBR, basic, unlit, terrain, feather, and shadow WGSL shaders', () => {
    expect(CLIP_OFFSET_FLOATS).toBe(EXT_FULL_MESH_FLOATS);
    expect(CLIP_FULL_MESH_FLOATS).toBe(EXT_FULL_MESH_FLOATS + 20);
    expect(WGSL_PBR_SHADER).toContain('clipMeta:vec4f,clipPlanes:array<vec4f,4>');
    expect(WGSL_PBR_SHADER).toContain('fn isClipped(p:vec3f)->bool');
    expect(WGSL_PBR_SHADER).toContain('if(base.a<u.params.w||isClipped(input.world)){discard;}');
    expect(WGSL_PBR_SHADER).toContain('if(isClipped(input.world)){discard;}');
    expect(WGSL_PBR_SHADER).toContain('if (isClipped(i.world)) { discard; }');
    expect(WGSL_SHADOW_DEPTH_SHADER).toContain('clipMeta:vec4f,clipPlanes:array<vec4f,4>');
    expect(WGSL_SHADOW_DEPTH_SHADER).toContain('fn isShadowClipped(p:vec3f)->bool');
    expect(WGSL_SHADOW_DEPTH_SHADER).toContain('if(isShadowClipped(input.world)){discard;}');
  });

  it('uploads clipping floats when active, clears stale clipMeta when disabled, and hits prewarm', async () => {
    const { device, context } = createMockWebGpuDevice();
    const writes: Array<{ offset: number; len: number; first: number }> = [];
    const origWriteBuffer = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buf, offset, data, dataOffset, size) => {
      if (data instanceof Float32Array) {
        const len = size !== undefined ? size : data.length;
        const first = data[dataOffset ?? 0] ?? 0;
        writes.push({ offset, len, first });
      }
      return origWriteBuffer(buf, offset, data, dataOffset, size);
    };
    let syncCalls = 0;
    const origSync = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      return origSync(desc);
    };
    device.createRenderPipelineAsync = (desc) => Promise.resolve(origSync(desc));

    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = true;
    env.sky.enabled = false;
    env.postProcess.enabled = false;

    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'clip.box' }));
    const mat = new Material({
      id: 'clip.mat',
      shadingModel: 'pbr',
      clippingPlanes: [createClippingPlane(0, -1, 0, 0.5)],
    });
    const items = [{ mesh: box, material: mat, worldMatrix: new Matrix4(), castShadow: true }];

    const pre = await renderer.prewarm({ items, includeShadows: true });
    expect(pre.cancelled).toBe(false);
    expect(pre.failedPipelines).toBe(0);
    expect(syncCalls).toBe(0);

    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, items);
    expect(syncCalls).toBe(0);
    expect(writes.some((w) => w.len === CLIP_FULL_MESH_FLOATS)).toBe(true);

    // Disable clipping on reused slot: must zero out clipMeta at CLIP_OFFSET_FLOATS * 4
    writes.length = 0;
    mat.clippingPlanes = null;
    renderer.renderFrame(makeCamera(), vp, items);
    expect(
      writes.some((w) => w.offset === CLIP_OFFSET_FLOATS * 4 && w.len === 4 && w.first === 0),
    ).toBe(true);

    renderer.dispose();
    backend.dispose();
  });
});
