import { describe, expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  ForwardRenderer,
  MESH_INSTANCE_FLOATS,
  Material,
  MockRenderBackend,
  RIBBON_VERTEX_FLOATS,
  createDefaultEnvironment,
  createGraphicsSession,
} from '../src';
import { createFeatherMaterial } from '../src/entries/experimental';

describe('Pipeline prewarm contract (@ure/renderer-core, ADR-0110)', () => {
  it('builds BackendPrewarmPlan mirroring HDR, MRT, MSAA, shadows, sky, hidden items, and batches', async () => {
    const mock = new MockRenderBackend();
    mock.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.postProcess.enabled = true;
    env.postProcess.msaaSamples = 4;
    env.gtao.enabled = true;
    env.shadows.enabled = true;
    env.sun.castShadow = true;
    env.sky.enabled = true;

    const renderer = new ForwardRenderer(mock, env);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'prewarm.box' }));
    const staticMat = new Material({ id: 'static', shadingModel: 'pbr', castShadow: true });
    const skinnedMat = createFeatherMaterial({ id: 'skinned', castShadow: false });
    const instMat = new Material({ id: 'inst', shadingModel: 'pbr', castShadow: true });

    const res = await renderer.prewarm({
      items: [
        { mesh, material: staticMat, worldMatrix: new Matrix4() },
        {
          mesh,
          material: skinnedMat,
          worldMatrix: new Matrix4().makeScale(0, 0, 0),
          jointMatrices: new Float32Array(16),
          castShadow: false,
        },
      ],
      instancedMeshBatches: [
        {
          id: 'inst.batch',
          mesh,
          material: instMat,
          instanceData: new Float32Array(MESH_INSTANCE_FLOATS * 2),
          emissiveData: new Float32Array(8),
          instanceCount: 2,
        },
      ],
      billboardBatches: [
        {
          id: 'bb',
          instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
          instanceCount: 1,
          velocityData: new Float32Array(3),
          surfaceAligned: true,
          blendMode: 'alpha',
          shadingMode: 'fire',
          softFadeDistance: 0.5,
        },
      ],
      ribbonBatches: [
        {
          id: 'rb',
          vertices: new Float32Array(RIBBON_VERTEX_FLOATS * 3),
          vertexCount: 3,
          blendMode: 'additive',
        },
      ],
    });

    expect(mock.prewarmCallCount).toBe(1);
    expect(res.cancelled).toBe(false);
    expect(res.compiledPipelines).toBe(7);

    const plan = mock.lastPrewarmPlan;
    expect(plan).not.toBeNull();
    expect(plan?.useHdrSceneTarget).toBe(true);
    expect(plan?.useSurfaceMrt).toBe(true);
    expect(plan?.sampleCount).toBe(4);
    expect(plan?.includeShadows).toBe(true);
    expect(plan?.includePostProcess).toBe(true);
    expect(plan?.includeSky).toBe(true);
    expect(plan?.meshes).toHaveLength(3);
    expect(plan?.meshes[0]?.skinned).toBe(false);
    expect(plan?.meshes[1]?.skinned).toBe(true);
    expect(plan?.meshes[1]?.castShadow).toBe(false);
    expect(plan?.meshes[2]?.instanced).toBe(true);
    expect(plan?.meshes[2]?.instancedEmissive).toBe(true);
    expect(plan?.billboards).toHaveLength(2);
    expect(plan?.billboards[0]).toMatchObject({
      ribbon: false,
      blendMode: 'alpha',
      shadingMode: 'fire',
      stretched: true,
      aligned: true,
      softParticles: true,
    });
    expect(plan?.billboards[1]).toMatchObject({
      ribbon: true,
      blendMode: 'additive',
      stretched: false,
    });
  });

  it('safely returns zeroed result when backend does not implement prewarmPipelines', async () => {
    const mock = new MockRenderBackend();
    mock.initialize(new CapabilityRegistry());
    Object.defineProperty(mock, 'prewarmPipelines', { value: undefined });
    const renderer = new ForwardRenderer(mock);
    const res = await renderer.prewarm();
    expect(res.compiledPipelines).toBe(0);
    expect(res.cachedPipelines).toBe(0);
    expect(res.failedPipelines).toBe(0);
    expect(res.asyncSupported).toBe(false);
    expect(res.cancelled).toBe(false);
  });

  it('cancels cleanly when disposed, context-lost, or signal already aborted', async () => {
    const mock = new MockRenderBackend();
    mock.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(mock);

    const aborted = await renderer.prewarm({ signal: { aborted: true } });
    expect(aborted.cancelled).toBe(true);
    expect(mock.prewarmCallCount).toBe(0);

    mock.simulateContextLost();
    const lost = await renderer.prewarm();
    expect(lost.cancelled).toBe(true);
    mock.simulateContextRestored();

    renderer.dispose();
    const disposed = await renderer.prewarm();
    expect(disposed.cancelled).toBe(true);
  });

  it('delegates GraphicsSession.prewarm() when ready and cancels after loss/dispose', async () => {
    const mock = new MockRenderBackend();
    const session = await createGraphicsSession({
      backend: {
        backend: mock,
        deviceInfo: 'Mock',
        dispose: () => mock.dispose(),
      },
      viewport: { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
      quality: 'balanced',
    });

    const ok = await session.prewarm({ includePostProcess: true, includeSky: false });
    expect(ok.cancelled).toBe(false);
    expect(mock.prewarmCallCount).toBe(1);

    mock.simulateContextLost();
    const lost = await session.prewarm();
    expect(lost.cancelled).toBe(true);

    session.dispose();
    const disposed = await session.prewarm();
    expect(disposed.cancelled).toBe(true);
  });

  it('deduplicates grassMeshes and propagates halfRes & hasDebugLines (ADR-0144)', async () => {
    const mock = new MockRenderBackend();
    mock.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(mock);
    const bladeA = renderer.uploadMesh(createBoxGeometry({ id: 'grass.blade.a' }));
    const bladeB = renderer.uploadMesh(createBoxGeometry({ id: 'grass.blade.b' }));

    await renderer.prewarm({
      grassBatches: [
        {
          id: 'g1',
          bladeMesh: bladeA,
          instanceData: new Float32Array(8),
          instanceCount: 1,
          baseColor: { r: 0.1, g: 0.25, b: 0.08, a: 1 },
          tipColor: { r: 0.28, g: 0.52, b: 0.16, a: 1 },
        },
        {
          id: 'g2',
          bladeMesh: bladeA,
          instanceData: new Float32Array(8),
          instanceCount: 1,
          baseColor: { r: 0.1, g: 0.25, b: 0.08, a: 1 },
          tipColor: { r: 0.28, g: 0.52, b: 0.16, a: 1 },
        },
        {
          id: 'g3',
          bladeMesh: bladeB,
          instanceData: new Float32Array(8),
          instanceCount: 1,
          baseColor: { r: 0.1, g: 0.25, b: 0.08, a: 1 },
          tipColor: { r: 0.28, g: 0.52, b: 0.16, a: 1 },
        },
      ],
      billboardBatches: [
        {
          id: 'smoke',
          instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
          instanceCount: 1,
          blendMode: 'alpha',
          shadingMode: 'smoke',
          halfRes: true,
        },
      ],
      includeDebugLines: true,
    });
    const plan = mock.lastPrewarmPlan;
    expect(plan?.hasGrass).toBe(true);
    expect(plan?.grassMeshes?.map((m) => m.id)).toEqual(['grass.blade.a', 'grass.blade.b']);
    expect(plan?.billboards[0]?.halfRes).toBe(true);
    expect(plan?.hasDebugLines).toBe(true);
  });
});
