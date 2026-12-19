import { describe, expect, it, vi } from 'vitest';
import { createGlFramebuffer, destroyGlFramebuffer, resolveGlFramebuffer } from '../src/gl-targets';
import { GlStateAndResources } from '../src/gl-state';

function makeGlMock(opts: { maxSamples?: number; complete?: boolean } = {}) {
  const fbos: object[] = [];
  const rbs: object[] = [];
  const texs: object[] = [];
  const renderbufferStorageMultisample = vi.fn();
  const blitFramebuffer = vi.fn();
  const readBuffer = vi.fn();
  const drawBuffers = vi.fn();
  const enable = vi.fn();
  const disable = vi.fn();
  const deleteFramebuffer = vi.fn();
  const deleteRenderbuffer = vi.fn();
  const gl = {
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    RENDERBUFFER: 0x8d41,
    TEXTURE_2D: 0x0de1,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_ATTACHMENT: 0x8d00,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_COMPARE_MODE: 0x884c,
    NONE: 0,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    HALF_FLOAT: 0x140b,
    UNSIGNED_BYTE: 0x1401,
    DEPTH_COMPONENT24: 0x81a6,
    DEPTH_COMPONENT: 0x1902,
    UNSIGNED_INT: 0x1405,
    MAX_SAMPLES: 0x8d57,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    SAMPLE_ALPHA_TO_COVERAGE: 0x809e,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    BACK: 0x0405,
    CCW: 0x0901,
    LESS: 0x0201,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    createFramebuffer: () => {
      const f = { id: `fbo_${fbos.length}` };
      fbos.push(f);
      return f;
    },
    createRenderbuffer: () => {
      const r = { id: `rb_${rbs.length}` };
      rbs.push(r);
      return r;
    },
    createTexture: () => {
      const t = { id: `tex_${texs.length}` };
      texs.push(t);
      return t;
    },
    bindFramebuffer: vi.fn(),
    bindRenderbuffer: vi.fn(),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    framebufferTexture2D: vi.fn(),
    framebufferRenderbuffer: vi.fn(),
    renderbufferStorage: vi.fn(),
    renderbufferStorageMultisample,
    checkFramebufferStatus: () => (opts.complete === false ? 0 : 0x8cd5),
    getParameter: (p: number) => (p === 0x8d57 ? (opts.maxSamples ?? 8) : 0),
    blitFramebuffer,
    readBuffer,
    drawBuffers,
    deleteFramebuffer,
    deleteRenderbuffer,
    deleteTexture: vi.fn(),
    enable,
    disable,
    depthFunc: vi.fn(),
    depthMask: vi.fn(),
    cullFace: vi.fn(),
    frontFace: vi.fn(),
    blendFunc: vi.fn(),
    colorMask: vi.fn(),
  } as unknown as WebGL2RenderingContext;
  return {
    gl,
    renderbufferStorageMultisample,
    blitFramebuffer,
    readBuffer,
    drawBuffers,
    enable,
    disable,
    deleteFramebuffer,
    deleteRenderbuffer,
  };
}

describe('WebGL2 ADR-0100 MSAA & alphaToCoverage', () => {
  it('allocates MRT + depth multisampled buffers, resolves each attachment, and destroys handles', () => {
    const m = makeGlMock({ maxSamples: 4, complete: true });
    const rec = createGlFramebuffer(
      m.gl,
      {
        id: 'scene',
        width: 640,
        height: 360,
        colorAttachments: 2,
        depthTexture: true,
        sampleCount: 4,
      },
      true,
    );
    expect(rec.sampleCount).toBe(4);
    expect(rec.msaaFramebuffer).not.toBeNull();
    expect(rec.msaaColorBuffers).toHaveLength(2);
    expect(rec.msaaDepthBuffer).not.toBeNull();
    expect(m.renderbufferStorageMultisample).toHaveBeenCalledTimes(3);

    resolveGlFramebuffer(m.gl, rec);
    expect(m.readBuffer).toHaveBeenCalledWith(0x8ce0);
    expect(m.readBuffer).toHaveBeenCalledWith(0x8ce1);
    expect(m.blitFramebuffer).toHaveBeenCalledTimes(3);
    expect(m.blitFramebuffer).toHaveBeenLastCalledWith(
      0,
      0,
      640,
      360,
      0,
      0,
      640,
      360,
      0x0100,
      0x2600,
    );

    destroyGlFramebuffer(m.gl, rec);
    expect(m.deleteFramebuffer).toHaveBeenCalledWith(rec.msaaFramebuffer);
    expect(m.deleteRenderbuffer).toHaveBeenCalledTimes(3);
  });

  it('falls back to single-sampled when MSAA framebuffer is incomplete', () => {
    const m = makeGlMock({ maxSamples: 4, complete: false });
    const rec = createGlFramebuffer(
      m.gl,
      { id: 'scene_fb', width: 64, height: 64, sampleCount: 4 },
      false,
    );
    expect(rec.sampleCount).toBe(1);
    expect(rec.msaaFramebuffer).toBeNull();
    expect(rec.msaaColorBuffers).toHaveLength(0);
    expect(rec.msaaDepthBuffer).toBeNull();
  });

  it('toggles SAMPLE_ALPHA_TO_COVERAGE in applyPipelineState', () => {
    const m = makeGlMock();
    const store = new GlStateAndResources();
    store.applyPipelineState(m.gl, {
      depthTest: true,
      depthWrite: true,
      depthCompare: 'less',
      cullMode: 'none',
      blend: false,
      alphaToCoverage: true,
    });
    expect(m.enable).toHaveBeenCalledWith(0x809e);
    store.applyPipelineState(m.gl, {
      depthTest: true,
      depthWrite: true,
      depthCompare: 'less',
      cullMode: 'none',
      blend: false,
      alphaToCoverage: false,
    });
    expect(m.disable).toHaveBeenCalledWith(0x809e);
  });
});
