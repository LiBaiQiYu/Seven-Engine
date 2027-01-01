import { describe, expect, it, vi } from 'vitest';
import { Material } from '@ure/renderer-core';
import { createGlTexture } from '../src/gl-resources';
import { uploadShadowMaskUniforms } from '../src/surface-fx-chunk';
import type { CompiledGlProgram } from '../src/gl-utils';

describe('WebGL2 ADR-0099 sRGB & shadow mask', () => {
  it('allocates SRGB8_ALPHA8 when colorSpace is srgb and flags isSrgb', () => {
    const tex = {};
    const texImage2D = vi.fn();
    const gl = {
      TEXTURE_2D: 0x0de1,
      UNPACK_ALIGNMENT: 0x0cf5,
      RGBA8: 0x8058,
      SRGB8_ALPHA8: 0x8c43,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      LINEAR: 0x2601,
      NEAREST: 0x2600,
      LINEAR_MIPMAP_LINEAR: 0x2703,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      REPEAT: 0x2901,
      createTexture: () => tex,
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texImage2D,
      texParameteri: vi.fn(),
      generateMipmap: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const srgbRec = createGlTexture(gl, {
      id: 'albedo',
      width: 1,
      height: 1,
      format: 'rgba8',
      colorSpace: 'srgb',
      data: new Uint8Array([255, 128, 64, 255]),
    });
    expect(srgbRec.isSrgb).toBe(true);
    expect(texImage2D).toHaveBeenCalledWith(
      0x0de1,
      0,
      0x8c43,
      1,
      1,
      0,
      0x1908,
      0x1401,
      expect.any(Uint8Array),
    );

    const legacyRec = createGlTexture(gl, {
      id: 'legacy',
      width: 1,
      height: 1,
      format: 'rgba8',
      data: new Uint8Array([255, 128, 64, 255]),
    });
    expect(legacyRec.isSrgb).toBe(false);
  });

  it('uploads alpha-mask cutoff and binds unit 0 base texture for shadow cutout', () => {
    const uniform1f = vi.fn();
    const uniform1i = vi.fn();
    const uniform2f = vi.fn();
    const bindTexture = vi.fn();
    const activeTexture = vi.fn();
    const gl = {
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      uniform1f,
      uniform1i,
      uniform2f,
      bindTexture,
      activeTexture,
      getUniformLocation: (_p: unknown, name: string) => name,
    } as unknown as WebGL2RenderingContext;
    const prog: CompiledGlProgram = {
      id: 'shadow',
      program: {} as WebGLProgram,
      uniforms: new Map(),
      samplerUnits: new Map(),
      lastOverlayFrameId: -1,
      lastSkinEnabled: -1,
    };
    const fakeTex = {
      id: 'mesh',
      texture: { id: 'gpu' } as unknown as WebGLTexture,
      width: 1,
      height: 1,
      format: 'rgba8' as const,
      mipmapped: false,
      isSrgb: false,
    };
    const mat = new Material({
      id: 'perf',
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      baseColorTexture: { id: 'mesh', width: 1, height: 1 },
      uvScale: [3, 4],
    });
    uploadShadowMaskUniforms(gl, prog, mat, new Map([['mesh', fakeTex]]), null);
    expect(uniform1f).toHaveBeenCalledWith('u_alphaCutoff', 0.42);
    expect(uniform2f).toHaveBeenCalledWith('u_uvScale', 3, 4);
    expect(uniform1i).toHaveBeenCalledWith('u_hasBaseColorMap', 1);
    expect(bindTexture).toHaveBeenCalledWith(0x0de1, fakeTex.texture);
  });
});
