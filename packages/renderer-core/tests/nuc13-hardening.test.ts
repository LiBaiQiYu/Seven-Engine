import { describe, expect, it, vi } from 'vitest';
import {
  CapabilityRegistry,
  QUALITY_PRESETS,
  computeViewportMetrics,
  resolveQualityProfile,
} from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { AABB, Frustum, Matrix4, Ray, Vector3, degToRad, type Vec3Like } from '@ure/math';
import {
  type GraphicsBackendAdapter,
  ForwardRenderer,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  type ScenePickHit,
  bakeHdrEnvironment,
  computeInstancedMeshBounds,
  createDefaultEnvironment,
  createGraphicsSession,
  createWhiteFurnaceHdr,
  packMeshInstance,
} from '../src';

function createCameraView(
  eye: Vector3 = new Vector3(0, 0, 4),
  target: Vec3Like = Vector3.ZERO,
): RenderCameraView {
  const view = new Matrix4().lookAt(eye, target, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100, 'minus-one-to-one');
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

function viewport() {
  return computeViewportMetrics(
    { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 1 },
    QUALITY_PRESETS.quality,
  );
}

function mockAdapter(
  backend: MockRenderBackend,
  overrides?: Partial<GraphicsBackendAdapter>,
): GraphicsBackendAdapter {
  return {
    backend,
    deviceInfo: 'Mock GPU',
    dispose: () => backend.dispose(),
    ...overrides,
  };
}

describe('GraphicsSession contract hardening (ADR-0106)', () => {
  it('keeps explicit environment authoritative while quality fills defaults when environment is omitted', async () => {
    const env = createDefaultEnvironment();
    env.shadows.resolution = 2048;
    env.shadows.pcfEnabled = false;
    env.postProcess.fxaaEnabled = false;
    env.postProcess.bloomEnabled = false;
    env.volumetricFog.steps = 7;
    const mock = new MockRenderBackend();
    const explicit = await createGraphicsSession({
      backend: mockAdapter(mock),
      quality: 'ultra',
      environment: env,
    });
    expect(explicit.environment).toBe(env);
    expect(explicit.environment.shadows.resolution).toBe(2048);
    expect(explicit.environment.shadows.pcfEnabled).toBe(false);
    expect(explicit.environment.postProcess.fxaaEnabled).toBe(false);
    expect(explicit.environment.postProcess.bloomEnabled).toBe(false);
    expect(explicit.environment.volumetricFog.steps).toBe(7);
    expect(explicit.qualityProfile.tier).toBe('ultra');
    explicit.dispose();

    const defaulted = await createGraphicsSession({
      backend: mockAdapter(new MockRenderBackend()),
      quality: 'ultra',
    });
    expect(defaulted.environment.shadows.resolution).toBe(4096);
    expect(defaulted.environment.postProcess.fxaaEnabled).toBe(true);
    defaulted.dispose();
  });

  it('resizes through manual render scale and frame-time adaptive resolution', async () => {
    const mock = new MockRenderBackend();
    const profile = resolveQualityProfile('quality', {
      minRenderScale: 0.5,
      maxRenderScale: 1,
      defaultRenderScale: 1,
    });
    const session = await createGraphicsSession({
      backend: mockAdapter(mock),
      viewport: { logicalWidth: 400, logicalHeight: 200, devicePixelRatio: 1 },
      quality: profile,
    });
    expect(session.viewport.physicalWidth).toBe(400);
    expect(session.renderScale).toBe(1);

    const half = session.setRenderScale(0.5);
    expect(half.renderScale).toBe(0.5);
    expect(half.physicalWidth).toBe(200);
    expect(mock.lastResize).toEqual({ width: 200, height: 100 });

    expect(session.setRenderScale(null).physicalWidth).toBe(400);
    expect(mock.lastResize).toEqual({ width: 400, height: 200 });

    session.enableAdaptiveResolution({
      minScale: 0.5,
      maxScale: 1,
      initialScale: 1,
      targetFrameTimeMs: 16,
      smoothing: 1,
      stepSize: 0.25,
      cooldownFrames: 1,
    });
    expect(session.adaptiveResolutionEnabled).toBe(true);
    expect(session.sampleFrameTime(40)).toBe(true);
    expect(session.renderScale).toBe(0.75);
    expect(session.viewport.physicalWidth).toBe(300);
    expect(mock.lastResize).toEqual({ width: 300, height: 150 });
    expect(session.sampleFrameTime(40)).toBe(true);
    expect(session.renderScale).toBe(0.5);
    expect(session.viewport.physicalWidth).toBe(200);
    expect(session.sampleFrameTime(40)).toBe(false);

    session.disableAdaptiveResolution();
    expect(session.adaptiveResolutionEnabled).toBe(false);
    expect(session.renderScale).toBe(1);
    expect(session.viewport.physicalWidth).toBe(400);
    session.dispose();
  });

  it('bakes environments through the backend-agnostic session API and binds IBL resources', async () => {
    const mock = new MockRenderBackend();
    const session = await createGraphicsSession({ backend: mockAdapter(mock) });
    const source = createWhiteFurnaceHdr(8, 4, 1);
    const result = await session.bakeEnvironment(source, {
      id: 'test-ibl',
      cubemapSize: 8,
      mipLevels: 2,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 8,
    });
    expect(result.id).toBe('test-ibl');
    expect(result.backendUsed).toBe('cpu-lkg');
    expect(result.envMap.id).toBe('test-ibl:prefilter');
    expect(result.brdfLut.id).toBe('test-ibl:brdf-lut');
    expect(session.environment.ambient.envMap).toBe(result.envMap);
    expect(session.environment.ambient.brdfLut).toBe(result.brdfLut);
    expect(session.environment.ambient.irradianceSh).toBeInstanceOf(Float32Array);
    expect(session.environment.ambient.multiScatterEnabled).toBe(true);
    expect(mock.liveCubemaps.size).toBe(1);
    session.dispose();

    await expect(session.bakeEnvironment(source)).rejects.toThrow();
  });

  it('prefers adapter-provided environment baking when implemented', async () => {
    const mock = new MockRenderBackend();
    const bakeEnvironment = vi.fn(async (source, options) => ({
      baked: bakeHdrEnvironment(source, options),
      backendUsed: 'mock-compute',
      bakeMs: 3.5,
    }));
    const session = await createGraphicsSession({
      backend: mockAdapter(mock, { bakeEnvironment }),
    });
    const result = await session.bakeEnvironment(createWhiteFurnaceHdr(8, 4, 1), {
      id: 'hooked',
      cubemapSize: 8,
      mipLevels: 2,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 8,
    });
    expect(bakeEnvironment).toHaveBeenCalledOnce();
    expect(result.backendUsed).toBe('mock-compute');
    expect(result.bakeMs).toBe(3.5);
    session.dispose();
  });

  it('picks regular and instanced meshes with reusable hit records', async () => {
    const mock = new MockRenderBackend();
    const session = await createGraphicsSession({ backend: mockAdapter(mock) });
    const mesh = session.uploadMesh(
      createBoxGeometry({ id: 'pick-box', width: 2, height: 2, depth: 2 }),
    );
    const material = new Material({ id: 'pick-mat' });
    const shifted = new Matrix4().makeTranslation(10, 0, 0);
    const ray = new Ray(new Vector3(10, 0, 5), new Vector3(0, 0, -1));
    const hit = session.pick({ items: [{ mesh, material, worldMatrix: shifted }] }, ray);
    expect(hit?.mesh.id).toBe('pick-box');
    expect(hit?.distance).toBeCloseTo(4, 3);
    expect(hit?.instanceIndex).toBeNull();
    expect(hit?.batchId).toBeNull();

    const instancedData = new Float32Array(MESH_INSTANCE_FLOATS * 2);
    packMeshInstance(instancedData, 0, new Matrix4().makeTranslation(-10, 0, 0));
    packMeshInstance(instancedData, 1, new Matrix4().makeTranslation(10, 0, 0));
    const batch: InstancedMeshBatch = {
      id: 'pick-batch',
      mesh,
      material,
      instanceData: instancedData,
      instanceCount: 2,
      version: 1,
    };
    // Mutable contract fields can be updated without type assertions.
    batch.material = material;
    batch.version = 2;

    const out: ScenePickHit = {
      mesh,
      material,
      primitiveIndex: 0,
      triangleIndex: -1,
      distance: 0,
      instanceIndex: null,
      batchId: null,
    };
    const instancedHit = session.pick(
      { items: [], instancedMeshBatches: [batch] },
      new Ray(new Vector3(10, 0, 5), new Vector3(0, 0, -1)),
      out,
    );
    expect(instancedHit).toBe(out);
    expect(out.mesh.id).toBe('pick-box');
    expect(out.instanceIndex).toBe(1);
    expect(out.batchId).toBe('pick-batch');
    expect(out.distance).toBeCloseTo(4, 3);

    const otherHit = session.pick(
      { items: [], instancedMeshBatches: [batch] },
      new Ray(new Vector3(-10, 0, 5), new Vector3(0, 0, -1)),
      out,
    );
    expect(otherHit).toBe(out);
    expect(out.instanceIndex).toBe(0);
    expect(
      session.pick(
        { items: [], instancedMeshBatches: [batch] },
        new Ray(new Vector3(0, 0, 5), new Vector3(0, 0, -1)),
      ),
    ).toBeNull();
    session.dispose();
  });
});

describe('Renderer culling with automatic mesh and instanced bounds (ADR-0106)', () => {
  it('culls off-frustum items using uploaded mesh bounds without explicit worldBounds', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const environment = createDefaultEnvironment();
    environment.shadows.enabled = false;
    environment.postProcess.enabled = false;
    const renderer = new ForwardRenderer(backend, environment);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'auto-bounds-box' }));
    const material = new Material({ id: 'm', castShadow: false });
    const camera = createCameraView();
    const vp = viewport();

    const visible = renderer.renderFrame(camera, vp, [
      { mesh, material, worldMatrix: new Matrix4() },
    ]);
    expect(visible.drawCalls).toBe(1);
    expect(visible.culledObjects).toBe(0);

    const culled = renderer.renderFrame(camera, vp, [
      { mesh, material, worldMatrix: new Matrix4().makeTranslation(1000, 0, 0) },
    ]);
    expect(culled.drawCalls).toBe(0);
    expect(culled.culledObjects).toBe(1);
    renderer.dispose();
  });

  it('aggregates and culls instanced mesh bounds, refreshing when version changes', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const geometry = createBoxGeometry({ id: 'inst-box', width: 2, height: 2, depth: 2 });
    const mesh = renderer.uploadMesh(geometry);
    const material = new Material({ id: 'inst-mat', castShadow: false });
    const data = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(data, 0, new Matrix4().makeTranslation(1000, 0, 0));
    const batch: InstancedMeshBatch = {
      id: 'inst-bounds-batch',
      mesh,
      material,
      instanceData: data,
      instanceCount: 1,
      version: 1,
    };
    const camera = createCameraView();
    const vp = viewport();

    const bounds = computeInstancedMeshBounds(batch, geometry.bounds, new AABB());
    expect(bounds.min.x).toBeCloseTo(999, 3);
    expect(bounds.max.x).toBeCloseTo(1001, 3);
    expect(bounds.min.y).toBeCloseTo(-1, 3);
    expect(bounds.max.y).toBeCloseTo(1, 3);

    const culled = renderer.renderFrame(
      camera,
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );
    expect(culled.instancedMeshCalls).toBe(0);
    expect(culled.culledObjects).toBe(1);

    // Move the sole instance in front of the camera and bump version.
    packMeshInstance(data, 0, new Matrix4());
    batch.version = 2;
    const visible = renderer.renderFrame(
      camera,
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );
    expect(visible.instancedMeshCalls).toBe(1);
    expect(visible.instancedMeshInstances).toBe(1);
    expect(visible.culledObjects).toBe(0);
    renderer.dispose();
  });
});
