import { describe, expect, it, vi } from 'vitest';
import { captureGlFrame } from '../src/gl-capture';
import { GlStateAndResources } from '../src/gl-state';

describe('WebGL2 captureGlFrame contract (ADR-0117)', () => {
  it('reads bottom-up backbuffer region, flips to top-down RGBA8, and restores bound FBO', async () => {
    const store = new GlStateAndResources();
    const prevFbo = { id: 'prev' } as unknown as WebGLFramebuffer;
    store.framebuffers.set('prev', {
      id: 'prev',
      framebuffer: prevFbo,
      colorTextures: [],
      depthBuffer: null,
      depthTexture: null,
      width: 4,
      height: 4,
      hasColorMipmaps: false,
      sampleCount: 1,
      isHdr: false,
      msaaFramebuffer: null,
      msaaColorBuffers: [],
      msaaDepthBuffer: null,
    });
    store.boundFramebufferId = 'prev';

    const bindFramebuffer = vi.fn();
    const readPixels = vi.fn(
      (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, dst: Uint8Array) => {
        // Bottom row first (GL origin): row 0 = green, row 1 = red
        dst.set([0, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
      },
    );
    const gl = {
      FRAMEBUFFER: 0x8d40,
      PACK_ALIGNMENT: 0x0d05,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      drawingBufferWidth: 4,
      drawingBufferHeight: 4,
      bindFramebuffer,
      pixelStorei: vi.fn(),
      readPixels,
    } as unknown as WebGL2RenderingContext;

    const res = await captureGlFrame(gl, store, { region: { x: 1, y: 0, width: 2, height: 2 } });
    expect(res).not.toBeNull();
    expect(res?.width).toBe(2);
    expect(res?.height).toBe(2);
    expect(readPixels).toHaveBeenCalledWith(
      1,
      2,
      2,
      2,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      expect.any(Uint8Array),
    );
    // Top row must now be red
    expect([...(res?.data.subarray(0, 4) ?? [])]).toEqual([255, 0, 0, 255]);
    expect([...(res?.data.subarray(8, 12) ?? [])]).toEqual([0, 255, 0, 255]);
    expect(bindFramebuffer).toHaveBeenNthCalledWith(1, gl.FRAMEBUFFER, null);
    expect(bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, prevFbo);
    expect(store.boundFramebufferId).toBe('prev');
  });

  it('converts HDR float offscreen targets into clamped top-down RGBA8', async () => {
    const store = new GlStateAndResources();
    const fbo = { id: 'hdr' } as unknown as WebGLFramebuffer;
    store.framebuffers.set('hdr', {
      id: 'hdr',
      framebuffer: fbo,
      colorTextures: [],
      depthBuffer: null,
      depthTexture: null,
      width: 2,
      height: 1,
      hasColorMipmaps: false,
      sampleCount: 1,
      isHdr: true,
      msaaFramebuffer: null,
      msaaColorBuffers: [],
      msaaDepthBuffer: null,
    });
    const gl = {
      FRAMEBUFFER: 0x8d40,
      COLOR_ATTACHMENT0: 0x8ce0,
      PACK_ALIGNMENT: 0x0d05,
      RGBA: 0x1908,
      FLOAT: 0x1406,
      bindFramebuffer: vi.fn(),
      readBuffer: vi.fn(),
      pixelStorei: vi.fn(),
      readPixels: vi.fn(
        (
          _x: number,
          _y: number,
          _w: number,
          _h: number,
          _f: number,
          _t: number,
          dst: Float32Array,
        ) => {
          dst.set([1.5, 0.5, -0.2, 1.0, 0.0, 1.0, 0.25, 0.5]);
        },
      ),
    } as unknown as WebGL2RenderingContext;

    const res = await captureGlFrame(gl, store, { target: { id: 'hdr', width: 2, height: 1 } });
    expect([...(res?.data ?? [])]).toEqual([255, 128, 0, 255, 0, 255, 64, 128]);
  });
});
