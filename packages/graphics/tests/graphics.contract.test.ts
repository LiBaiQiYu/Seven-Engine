import type { CoreBackendCandidate, ICoreRenderBackend, MeshHandle } from '@ure/renderer-core';
import { describe, expect, it } from 'vitest';
import {
  MeshObject,
  createBox,
  createCamera,
  createGraphics,
  createGraphicsWithBackends,
  createMaterial,
  parseColor,
} from '../src/index';

function makeMockCoreBackend(): CoreBackendCandidate {
  const draws: string[] = [];
  const backend: ICoreRenderBackend = {
    backendId: 'mock-core',
    clipDepth: 'minus-one-to-one',
    isContextLost: false,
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
    createCubemap(desc) {
      return { id: desc.id, size: desc.size, mipLevels: desc.mips.length };
    },
    destroyCubemap() {},
    createFramebuffer(desc) {
      return { id: desc.id, width: desc.width, height: desc.height };
    },
    destroyFramebuffer() {},
    createShadowMap(id, resolution) {
      return { id, resolution };
    },
    destroyShadowMap() {},
    beginShadowPass() {},
    drawShadowCaster() {},
    endShadowPass() {},
    beginFrame() {},
    bindFramebuffer() {},
    setPipelineState() {},
    drawMeshPrimitive(cmd) {
      draws.push(cmd.material.id);
    },
    renderPostProcess() {},
    endFrame() {},
    getCompiledProgramCount() {
      return 1;
    },
    onContextLost() {
      return () => {};
    },
    onContextRestored() {
      return () => {};
    },
    dispose() {},
  };
  return {
    id: 'mock-core',
    create: async () => ({
      backendId: 'mock-core',
      deviceInfo: 'Mock Core GPU',
      backend,
      dispose: () => {},
    }),
  };
}

describe('@ure/graphics standalone lightweight library contract (P11 / ADR-0096)', () => {
  it('parses CSS hex, numeric hex, tuple, and object colors and rejects invalid JS inputs', () => {
    const white = parseColor('#ffffff');
    expect(white.r).toBeCloseTo(1, 6);
    expect(white.g).toBeCloseTo(1, 6);
    expect(white.b).toBeCloseTo(1, 6);

    const shortHex = parseColor('#0f0');
    expect(shortHex.r).toBe(0);
    expect(shortHex.g).toBeCloseTo(1, 6);
    expect(shortHex.b).toBe(0);

    const num = parseColor(0x808080);
    expect(num.r).toBeGreaterThan(0.2);
    expect(num.r).toBeLessThan(0.23); // sRGB 0.502 -> linear ~0.216

    expect(parseColor([0.2, 0.4, 0.6])).toEqual({ r: 0.2, g: 0.4, b: 0.6, a: 1 });
    expect(() => parseColor('not-a-color')).toThrow(/Unsupported hex color/);
    expect(() => parseColor([0.5] as never)).toThrow(/Invalid array color/);
    expect(() => parseColor([Number.NaN, 0, 0])).toThrow(/finite number/);
    expect(() => parseColor({ r: -1, g: 0, b: 0 })).toThrow(/>= 0/);
  });

  it('creates materials, cameras, and MeshObjects with zero-matrix-boilerplate ergonomics', () => {
    const mat = createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
    expect(mat.metallic).toBe(0.85);
    expect(mat.roughness).toBe(0.22);

    const cam = createCamera({ fov: 45, position: [0, 2, 5], target: [0, 0, 0] });
    expect(cam.position.y).toBe(2);
    expect(cam.position.z).toBe(5);

    const obj = new MeshObject({ id: 'm1', primitiveCount: 1 } as MeshHandle, mat);
    obj.setPosition(1, 2, 3).setScale(2);
    const m = obj.updateMatrix();
    expect(m.elements[12]).toBe(1);
    expect(m.elements[13]).toBe(2);
    expect(m.elements[14]).toBe(3);
    expect(m.elements[0]).toBeCloseTo(2, 5);
  });

  it('throws clear runtime errors for invalid plain-JS inputs without relying on TypeScript', async () => {
    await expect(createGraphics(undefined as never)).rejects.toThrow(/expects an options object/);
    await expect(createGraphics({} as never)).rejects.toThrow(/requires an HTMLCanvasElement/);
    await expect(
      createGraphics({ canvas: { tagName: 'DIV' } as unknown as HTMLCanvasElement }),
    ).rejects.toThrow(/expected a <canvas> element, got <div>/);
    const mockCanvas = { width: 320, height: 240 } as unknown as HTMLCanvasElement;
    await expect(
      createGraphics({ canvas: mockCanvas, backend: 'vulkan' as never }),
    ).rejects.toThrow(/createGraphics\.backend must be one of/);
    await expect(
      createGraphicsWithBackends({ canvas: mockCanvas, width: -10 }, [makeMockCoreBackend()]),
    ).rejects.toThrow(/createGraphics\.width must be > 0/);
    await expect(
      createGraphicsWithBackends({ canvas: mockCanvas, maxDpr: 0 }, [makeMockCoreBackend()]),
    ).rejects.toThrow(/createGraphics\.maxDpr must be > 0/);
    await expect(
      createGraphicsWithBackends({ canvas: mockCanvas, quality: 'ultra' as never }, [
        makeMockCoreBackend(),
      ]),
    ).rejects.toThrow(/createGraphics\.quality must be one of/);

    expect(() => createMaterial('#fff' as never)).toThrow(/expects an options object/);
    expect(() => createMaterial({ metallic: 1.5 })).toThrow(/<= 1/);
    expect(() => createMaterial({ roughness: Number.NaN })).toThrow(/finite number/);
    expect(() => createCamera({ fov: 180 })).toThrow(/< 180/);
    expect(() => createCamera({ near: 10, far: 5 })).toThrow(/> 10/);
    expect(() => createCamera({ position: [1, 2] as never })).toThrow(/3-number array/);

    const failingBackend: CoreBackendCandidate = {
      id: 'webgpu',
      create: async () => {
        throw new Error('navigator.gpu unavailable');
      },
    };
    await expect(
      createGraphicsWithBackends({ canvas: mockCanvas, autoResize: false }, [failingBackend]),
    ).rejects.toThrow(/Failed to initialize Seven Graphics.*navigator\.gpu unavailable/);
  });

  it('renders via createMesh one-liner, validates render/light args, and guards use-after-dispose', async () => {
    const mockCanvas = { width: 320, height: 240 } as unknown as HTMLCanvasElement;
    const gfx = await createGraphicsWithBackends(
      { canvas: mockCanvas, width: 320, height: 240, autoResize: false, background: '#101820' },
      [makeMockCoreBackend()],
    );
    expect(gfx.backendId).toBe('mock-core');
    expect(gfx.width).toBe(320);
    expect(gfx.height).toBe(240);

    const mat = createMaterial({ id: 'hero-mat', color: '#d49a4a', metallic: 0.8, roughness: 0.2 });
    const obj = gfx.createMesh(createBox({ width: 1, height: 1, depth: 1 }), mat, {
      position: [0, 0.5, 0],
      scale: 1.5,
    });
    const hidden = new MeshObject(obj.mesh, mat, { visible: false });
    const cam = createCamera({ position: [0, 1.5, 3.5] });

    expect(() => gfx.setLight({ direction: [0, 0, 0] })).toThrow(/non-zero vector/);
    expect(() => gfx.render(cam, obj as never)).toThrow(/items must be an array/);
    expect(() => gfx.startLoop('not-a-fn' as never)).toThrow(/callback function/);

    const stats = gfx.render(cam, [obj, hidden]);
    expect(stats.drawCalls).toBe(1);

    gfx.dispose();
    expect(() => gfx.render(cam, [obj])).toThrow(/has been disposed/);
    expect(() => gfx.resize(640, 480)).toThrow(/has been disposed/);
  });
});
