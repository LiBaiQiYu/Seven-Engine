import type { CoreBackendCandidate, ICoreRenderBackend } from '@ure/renderer-core';
import { CoreMaterial } from '@ure/renderer-core';
import { describe, expect, it, vi } from 'vitest';
import {
  OrthographicCamera,
  SceneGroup,
  createBox,
  createCamera,
  createGraphicsWithBackends,
  createMaterial,
  createRoundedBox,
  createTorus,
  parseColor,
} from '../src/index';

function makeMockBackend() {
  const createFramebuffer = vi.fn((desc: { id: string; width: number; height: number }) => ({
    id: desc.id,
    width: desc.width,
    height: desc.height,
  }));
  const destroyFramebuffer = vi.fn();
  const destroyMesh = vi.fn();
  const destroyTexture = vi.fn();
  const destroyCubemap = vi.fn();
  const backend: ICoreRenderBackend = {
    backendId: 'mock-core',
    clipDepth: 'minus-one-to-one',
    isContextLost: false,
    initialize(caps) {
      caps.registerBackend('mock-core', { profile: 'core' });
    },
    resize() {},
    createMesh: (d) => ({
      id: d.id,
      primitiveCount: d.primitives.length,
      triangleCount: 12,
      vertexCount: 24,
    }),
    destroyMesh,
    createTexture: (d) => ({ id: d.id, width: d.width, height: d.height }),
    updateTexture() {},
    destroyTexture,
    createCubemap: (d) => ({ id: d.id, size: d.size, mipLevels: d.mips.length }),
    destroyCubemap,
    createFramebuffer,
    destroyFramebuffer,
    createShadowMap: (id, resolution) => ({ id, resolution }),
    destroyShadowMap() {},
    beginShadowPass() {},
    drawShadowCaster() {},
    endShadowPass() {},
    beginFrame() {},
    bindFramebuffer() {},
    setPipelineState() {},
    drawMeshPrimitive() {},
    renderPostProcess() {},
    endFrame() {},
    onContextLost: () => () => {},
    onContextRestored: () => () => {},
    dispose() {},
  };
  const candidate: CoreBackendCandidate = {
    id: 'mock-core',
    create: async () => ({
      backendId: 'mock-core',
      deviceInfo: 'Mock',
      backend,
      dispose: () => {},
    }),
  };
  return {
    candidate,
    createFramebuffer,
    destroyFramebuffer,
    destroyMesh,
    destroyTexture,
    destroyCubemap,
  };
}

describe('ADR-0102 Core material parity, MSAA & @ure/graphics upgrade', () => {
  it('supports CoreMaterial doubleSided, uvScale/Offset, polygonOffset, alphaToCoverage & clone', () => {
    const mat = new CoreMaterial({
      id: 'perf',
      alphaMode: 'mask',
      alphaToCoverage: true,
      doubleSided: true,
      uvScale: [2, 3],
      uvOffset: [0.5, 0.25],
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    expect(mat.cullMode).toBe('none');
    expect(mat.toPipelineState().alphaToCoverage).toBe(true);
    expect(mat.toPipelineState().polygonOffsetUnits).toBe(-2);

    const copy = mat.clone({ id: 'perf_copy', roughness: 0.9 });
    copy.uvScale[0] = 8;
    expect(mat.uvScale[0]).toBe(2);
    expect(copy.alphaToCoverage).toBe(true);
    expect(copy.roughness).toBeCloseTo(0.9);
  });

  it('parses CSS color names, rgb(), and hsl(), re-exports geometry & OrthographicCamera', () => {
    expect(parseColor('red').r).toBeCloseTo(1);
    expect(parseColor('rgb(255, 0, 128)').r).toBeCloseTo(1);
    expect(parseColor('hsl(120, 100%, 50%)').g).toBeCloseTo(1);
    expect(createRoundedBox({ width: 1, height: 1, depth: 1 }).triangleCount).toBeGreaterThan(12);
    expect(createTorus().triangleCount).toBeGreaterThan(12);
    expect(new OrthographicCamera()).toBeDefined();
  });

  it('renders SceneGroup hierarchies, toggles MSAA 4x, and destroys resources cleanly', async () => {
    const m = makeMockBackend();
    const gfx = await createGraphicsWithBackends(
      {
        canvas: { width: 320, height: 240 } as unknown as HTMLCanvasElement,
        width: 320,
        height: 240,
        autoResize: false,
      },
      [m.candidate],
    );
    const mat = createMaterial({ color: 'gold', doubleSided: true });
    const root = new SceneGroup({ position: [10, 0, 0] });
    const child = gfx.createMesh(createBox(), mat, { position: [2, 0, 0] });
    root.add(child);
    const cam = createCamera({ position: [12, 1.4, 3.6], target: [12, 0, 0] });

    gfx.setMsaa(4);
    const stats = gfx.render(cam, [root]);
    expect(stats.drawCalls).toBe(1);
    expect(child.worldMatrix.elements[12]).toBeCloseTo(12);
    expect(m.createFramebuffer).toHaveBeenLastCalledWith(
      expect.objectContaining({ sampleCount: 4 }),
    );

    gfx.destroyMesh(child.mesh.id);
    expect(m.destroyMesh).toHaveBeenCalledTimes(1);
    const tex = gfx.uploadTexture({
      id: 't1',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 0, 0, 255]),
    });
    gfx.destroyTexture(tex.id);
    expect(m.destroyTexture).toHaveBeenCalledTimes(1);
    gfx.dispose();
  });
});
