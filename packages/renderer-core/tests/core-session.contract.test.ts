import { describe, expect, it, vi } from 'vitest';
import { LifecycleStateError } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  CoreMaterial,
  type CoreDrawPrimitiveCommand,
  type CoreDrawShadowCommand,
  type ICoreRenderBackend,
  type RenderCameraView,
  createCoreEnvironment,
  createCoreGraphicsSession,
} from '../src';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 4 / 3, 0.1, 50, 'minus-one-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 50,
  };
}

function createMockCoreBackend(): {
  backend: ICoreRenderBackend;
  draws: CoreDrawPrimitiveCommand[];
  shadowDraws: CoreDrawShadowCommand[];
  postCalls: number;
  lose(): void;
  restore(): void;
  getPostCalls(): number;
} {
  const draws: CoreDrawPrimitiveCommand[] = [];
  const shadowDraws: CoreDrawShadowCommand[] = [];
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  let lost = false;
  let postCalls = 0;

  const backend: ICoreRenderBackend = {
    backendId: 'mock-core',
    clipDepth: 'minus-one-to-one',
    get isContextLost() {
      return lost;
    },
    initialize(caps) {
      caps.registerBackend('mock-core', { profile: 'core' });
    },
    resize() {},
    createMesh(desc) {
      return {
        id: desc.id,
        primitiveCount: desc.primitives.length,
        triangleCount: 12,
        vertexCount: 24,
      };
    },
    destroyMesh() {},
    createTexture(desc) {
      return { id: desc.id, width: desc.width, height: desc.height };
    },
    updateTexture() {},
    destroyTexture() {},
    createFramebuffer(desc) {
      return { id: desc.id, width: desc.width, height: desc.height };
    },
    destroyFramebuffer() {},
    createShadowMap(id, resolution) {
      return { id, resolution };
    },
    destroyShadowMap() {},
    beginShadowPass() {},
    drawShadowCaster(cmd) {
      shadowDraws.push(cmd);
    },
    endShadowPass() {},
    beginFrame() {},
    bindFramebuffer() {},
    setPipelineState() {},
    drawMeshPrimitive(cmd) {
      draws.push(cmd);
    },
    renderPostProcess() {
      postCalls++;
    },
    endFrame() {},
    getCompiledProgramCount() {
      return 1;
    },
    onContextLost(fn) {
      lostListeners.add(fn);
      return () => lostListeners.delete(fn);
    },
    onContextRestored(fn) {
      restoredListeners.add(fn);
      return () => restoredListeners.delete(fn);
    },
    dispose() {},
  };

  return {
    backend,
    draws,
    shadowDraws,
    postCalls,
    getPostCalls: () => postCalls,
    lose() {
      lost = true;
      for (const fn of lostListeners) fn();
    },
    restore() {
      lost = false;
      for (const fn of restoredListeners) fn();
    },
  };
}

describe('CoreGraphicsSession & CoreRenderer contract (ADR-0091)', () => {
  it('runs minimal PBR + shadow + postprocess, recovery, and idempotent disposal without optional passes', async () => {
    const mock = createMockCoreBackend();
    const session = await createCoreGraphicsSession({
      backend: {
        backend: mock.backend,
        deviceInfo: 'Mock Core GPU',
        recover: async () => mock.restore(),
        dispose: () => mock.backend.dispose(),
      },
      viewport: { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
      quality: 'quality',
    });

    expect(session.capabilities.getValue('mock-core', 'profile')).toBe('core');
    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new CoreMaterial({ id: 'box', shadingModel: 'pbr', roughness: 0.4 });

    // Minimal direct draw: 0 shadows, 0 postprocess, 0 extra targets.
    const s1 = session.render({
      camera: makeCamera(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(s1.drawCalls).toBe(1);
    expect(s1.shadowDrawCalls).toBe(0);
    expect(s1.postProcessActive).toBe(false);
    expect(s1.activeRenderTargets).toBe(0);
    expect(s1.compiledPrograms).toBe(1);

    // Enable shadow + postprocess on demand.
    session.environment.shadows.enabled = true;
    session.environment.postProcess.enabled = true;
    const s2 = session.render({
      camera: makeCamera(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(s2.shadowDrawCalls).toBe(1);
    expect(s2.postProcessActive).toBe(true);
    expect(s2.activeRenderTargets).toBe(2);
    expect(mock.getPostCalls()).toBe(1);

    // Auto-recovery rebuilds tracked meshes and resumes rendering.
    mock.lose();
    await vi.waitFor(() => expect(session.state).toBe('ready'));
    expect(session.getMeshHandle(mesh.id)).toBeDefined();

    session.dispose();
    session.dispose();
    expect(session.isDisposed).toBe(true);
    expect(() => session.uploadMesh(createBoxGeometry())).toThrow(LifecycleStateError);
  });

  it('keeps an explicit CoreEnvironment authoritative while quality fills default environments', async () => {
    const explicitBackend = createMockCoreBackend();
    const env = createCoreEnvironment();
    env.shadows.resolution = 777;
    const explicit = await createCoreGraphicsSession({
      backend: {
        backend: explicitBackend.backend,
        dispose: () => explicitBackend.backend.dispose(),
      },
      quality: 'ultra',
      environment: env,
    });
    expect(explicit.environment).toBe(env);
    expect(explicit.environment.shadows.resolution).toBe(777);
    expect(explicit.qualityProfile.tier).toBe('ultra');
    explicit.dispose();

    const defaultedBackend = createMockCoreBackend();
    const defaulted = await createCoreGraphicsSession({
      backend: {
        backend: defaultedBackend.backend,
        dispose: () => defaultedBackend.backend.dispose(),
      },
      quality: 'ultra',
    });
    expect(defaulted.environment.shadows.resolution).toBe(4096);
    defaulted.dispose();
  });
});
