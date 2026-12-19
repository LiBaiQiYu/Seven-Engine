import { describe, expect, it, vi } from 'vitest';
import { createGlTexture } from '../src/gl-resources';

describe('ADR-0098 WebGL2 anisotropy', () => {
  it('clamps WebGL2 anisotropy to hardware limit only when requested', () => {
    const texParameterf = vi.fn();
    const getExtension = vi.fn((name: string) =>
      name === 'EXT_texture_filter_anisotropic'
        ? { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff }
        : null,
    );
    const gl = {
      TEXTURE_2D: 0x0de1,
      RGBA8: 0x8058,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      UNPACK_ALIGNMENT: 0x0cf5,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      NEAREST: 0x2600,
      LINEAR_MIPMAP_LINEAR: 0x2703,
      REPEAT: 0x2901,
      CLAMP_TO_EDGE: 0x812f,
      MIRRORED_REPEAT: 0x8370,
      createTexture: () => ({}),
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      texParameterf,
      generateMipmap: vi.fn(),
      getExtension,
      getParameter: () => 8,
    } as unknown as WebGL2RenderingContext;

    createGlTexture(gl, { id: 't_default', width: 2, height: 2, data: new Uint8Array(16) });
    expect(getExtension).not.toHaveBeenCalled();

    createGlTexture(gl, {
      id: 't_aniso',
      width: 2,
      height: 2,
      generateMipmaps: true,
      maxAnisotropy: 16,
      data: new Uint8Array(16),
    });
    expect(texParameterf).toHaveBeenCalledWith(0x0de1, 0x84fe, 8);
  });
});
