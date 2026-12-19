import { EngineError } from '@ure/core';
import {
  type CompressedTextureFormat,
  type CubemapDesc,
  type GpuMeshDesc,
  type TextureDesc,
  compressedTextureByteLength,
  isCompressedTextureFormat,
} from '@ure/renderer-core';
import { toGlMinFilter, toGlTopology, toGlWrap } from './gl-utils';

export interface GlPrimitiveRecord {
  readonly vao: WebGLVertexArrayObject;
  readonly vertexBytes: number;
  readonly vbo: WebGLBuffer;
  readonly skinVbo: WebGLBuffer | null;
  readonly ibo: WebGLBuffer | null;
  readonly hasSkinning: boolean;
  readonly hasTangent: boolean;
  readonly hasVertexColor: boolean;
  readonly hasUv1: boolean;
  readonly mode: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly indexType: number;
}

export interface GlMeshRecord {
  readonly id: string;
  readonly primitives: readonly GlPrimitiveRecord[];
}

export interface GlTextureRecord {
  readonly id: string;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly format: 'rgba8' | 'rgb8' | 'rgba16f' | CompressedTextureFormat;
  readonly mipmapped: boolean;
  readonly isSrgb: boolean;
}

const GL_COMPRESSED_RGBA_BPTC_UNORM_EXT = 0x8e8c;
const GL_COMPRESSED_RGBA_ASTC_4x4_KHR = 0x93b0;
const GL_COMPRESSED_RGBA8_ETC2_EAC = 0x9278;

/** Probe hardware compressed texture capability flags supported by a WebGL2 context (ADR-0095). */
export function probeWebGL2CompressedFormats(gl: WebGL2RenderingContext): string[] {
  const features: string[] = [];
  if (gl.getExtension('EXT_texture_compression_bptc')) features.push('texture-compression-bc');
  if (gl.getExtension('WEBGL_compressed_texture_astc')) features.push('texture-compression-astc');
  if (gl.getExtension('WEBGL_compressed_texture_etc')) features.push('texture-compression-etc2');
  return features;
}

function resolveGlCompressedInternalFormat(
  gl: WebGL2RenderingContext,
  format: CompressedTextureFormat,
): number {
  if (format === 'bc7') {
    if (!gl.getExtension('EXT_texture_compression_bptc')) {
      throw new RangeError('WebGL2 context does not support EXT_texture_compression_bptc (bc7).');
    }
    return GL_COMPRESSED_RGBA_BPTC_UNORM_EXT;
  }
  if (format === 'astc-4x4') {
    if (!gl.getExtension('WEBGL_compressed_texture_astc')) {
      throw new RangeError('WebGL2 context does not support WEBGL_compressed_texture_astc.');
    }
    return GL_COMPRESSED_RGBA_ASTC_4x4_KHR;
  }
  if (!gl.getExtension('WEBGL_compressed_texture_etc')) {
    throw new RangeError('WebGL2 context does not support WEBGL_compressed_texture_etc.');
  }
  return GL_COMPRESSED_RGBA8_ETC2_EAC;
}

export interface GlCubemapRecord {
  readonly id: string;
  readonly texture: WebGLTexture;
  readonly size: number;
  readonly mipLevels: number;
}

function toGlComponentType(
  gl: WebGL2RenderingContext,
  type: 'float32' | 'uint16' | 'uint8',
): number {
  switch (type) {
    case 'uint16':
      return gl.UNSIGNED_SHORT;
    case 'uint8':
      return gl.UNSIGNED_BYTE;
    case 'float32':
    default:
      return gl.FLOAT;
  }
}

export function createGlMesh(gl: WebGL2RenderingContext, desc: GpuMeshDesc): GlMeshRecord {
  const primitives: GlPrimitiveRecord[] = [];

  for (const prim of desc.primitives) {
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      throw new EngineError(`WebGL2 failed to allocate VAO/VBO for mesh "${desc.id}".`, {
        code: 'MODULE_INITIALIZATION_FAILED',
        moduleName: 'renderer-webgl2',
      });
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      prim.vertexData,
      prim.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW,
    );

    for (const attr of prim.attributes) {
      gl.enableVertexAttribArray(attr.location);
      gl.vertexAttribPointer(
        attr.location,
        attr.components,
        toGlComponentType(gl, attr.type),
        attr.normalized,
        attr.strideBytes,
        attr.offsetBytes,
      );
    }

    let skinVbo: WebGLBuffer | null = null;
    if (prim.skinVertexData && prim.skinVertexData.length > 0) {
      skinVbo = gl.createBuffer();
      if (skinVbo) {
        gl.bindBuffer(gl.ARRAY_BUFFER, skinVbo);
        gl.bufferData(gl.ARRAY_BUFFER, prim.skinVertexData, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(5);
        gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 0);
        gl.enableVertexAttribArray(6);
        gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, 16);
      }
    }

    let ibo: WebGLBuffer | null = null;
    let indexCount = 0;
    let indexType: number = gl.UNSIGNED_SHORT;

    if (prim.indices && prim.indices.length > 0) {
      ibo = gl.createBuffer();
      if (!ibo) {
        throw new EngineError(`WebGL2 failed to allocate IBO for mesh "${desc.id}".`, {
          code: 'MODULE_INITIALIZATION_FAILED',
          moduleName: 'renderer-webgl2',
        });
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, prim.indices, gl.STATIC_DRAW);
      indexCount = prim.indices.length;
      indexType = prim.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    if (ibo) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    }

    primitives.push({
      vao,
      vbo,
      vertexBytes: prim.vertexData.byteLength,
      skinVbo,
      ibo,
      hasSkinning: skinVbo !== null,
      hasTangent: prim.attributes.some((a) => a.location === 3),
      hasVertexColor: prim.attributes.some((a) => a.location === 4),
      hasUv1: prim.attributes.some((a) => a.location === 12),
      mode: toGlTopology(gl, prim.topology),
      vertexCount: prim.vertexCount,
      indexCount,
      indexType,
    });
  }

  return { id: desc.id, primitives };
}

export function destroyGlMesh(gl: WebGL2RenderingContext, record: GlMeshRecord): void {
  for (const prim of record.primitives) {
    gl.deleteVertexArray(prim.vao);
    gl.deleteBuffer(prim.vbo);
    if (prim.skinVbo) gl.deleteBuffer(prim.skinVbo);
    if (prim.ibo) gl.deleteBuffer(prim.ibo);
  }
}

export function updateGlMeshVertices(
  gl: WebGL2RenderingContext,
  record: GlMeshRecord,
  primitiveIndex: number,
  vertexData: Float32Array,
): boolean {
  const prim = record.primitives[primitiveIndex];
  if (!prim || !vertexData.byteLength || vertexData.byteLength > prim.vertexBytes) return false;
  gl.bindBuffer(gl.ARRAY_BUFFER, prim.vbo);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertexData);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return true;
}

export function createGlTexture(gl: WebGL2RenderingContext, desc: TextureDesc): GlTextureRecord {
  const texture = gl.createTexture();
  if (!texture) {
    throw new EngineError(`WebGL2 failed to allocate texture "${desc.id}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const format = desc.format ?? 'rgba8';
  const isCompressed = isCompressedTextureFormat(format);
  const isHalfFloat = format === 'rgba16f';
  const wantSrgb = desc.colorSpace === 'srgb' && !isCompressed && !isHalfFloat;
  const srgbRgbaFormat = wantSrgb ? gl.SRGB8_ALPHA8 : 0;
  const srgbRgbFormat = wantSrgb ? gl.SRGB8 : 0;
  let isSrgb = false;

  if (isCompressed) {
    const expectedBytes = compressedTextureByteLength(format, desc.width, desc.height);
    if (!desc.data || desc.data.byteLength !== expectedBytes) {
      gl.deleteTexture(texture);
      throw new RangeError(
        `Compressed texture "${desc.id}" (${format} ${desc.width}x${desc.height}) expects ${expectedBytes} bytes, got ${desc.data?.byteLength ?? 0}.`,
      );
    }
    const internalFormat = resolveGlCompressedInternalFormat(gl, format);
    const bytes =
      desc.data instanceof Uint8Array
        ? desc.data
        : new Uint8Array(desc.data.buffer, desc.data.byteOffset, desc.data.byteLength);
    gl.compressedTexImage2D(gl.TEXTURE_2D, 0, internalFormat, desc.width, desc.height, 0, bytes);
  } else {
    isSrgb = wantSrgb && (format === 'rgb8' ? Boolean(srgbRgbFormat) : Boolean(srgbRgbaFormat));
    const internalFormat = isHalfFloat
      ? gl.RGBA16F
      : format === 'rgb8'
        ? isSrgb
          ? srgbRgbFormat
          : gl.RGB8
        : isSrgb
          ? srgbRgbaFormat
          : gl.RGBA8;
    const glFormat = format === 'rgb8' ? gl.RGB : gl.RGBA;
    const glType = isHalfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      internalFormat,
      desc.width,
      desc.height,
      0,
      glFormat,
      glType,
      desc.data,
    );
  }

  const canMipmap = Boolean(desc.generateMipmaps) && !isHalfFloat && !isCompressed;
  const minFilter = desc.minFilter ?? (canMipmap ? 'linear-mipmap-linear' : 'linear');
  const magFilter = desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, toGlMinFilter(gl, minFilter));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, toGlWrap(gl, desc.wrapS ?? 'repeat'));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, toGlWrap(gl, desc.wrapT ?? 'repeat'));

  if (canMipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  if (
    desc.maxAnisotropy !== undefined &&
    desc.maxAnisotropy > 1 &&
    typeof gl.getExtension === 'function'
  ) {
    const ext =
      gl.getExtension('EXT_texture_filter_anisotropic') ??
      gl.getExtension('MOZ_EXT_texture_filter_anisotropic') ??
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    if (ext && typeof ext.TEXTURE_MAX_ANISOTROPY_EXT === 'number') {
      const maxHardware = Number(gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) ?? 1);
      const target = Math.max(1, Math.min(desc.maxAnisotropy, maxHardware));
      if (target > 1) {
        gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, target);
      }
    }
  }

  gl.bindTexture(gl.TEXTURE_2D, null);
  return {
    id: desc.id,
    texture,
    width: desc.width,
    height: desc.height,
    format: isCompressed ? format : isHalfFloat ? 'rgba16f' : format === 'rgb8' ? 'rgb8' : 'rgba8',
    mipmapped: canMipmap,
    isSrgb,
  };
}

export function updateGlTexture(
  gl: WebGL2RenderingContext,
  record: GlTextureRecord,
  data: Uint8Array,
): void {
  if (record.format === 'rgba16f' || isCompressedTextureFormat(record.format)) return;
  gl.bindTexture(gl.TEXTURE_2D, record.texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    0,
    0,
    record.width,
    record.height,
    record.format === 'rgb8' ? gl.RGB : gl.RGBA,
    gl.UNSIGNED_BYTE,
    data,
  );
  if (record.mipmapped) gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
}

export function destroyGlTexture(gl: WebGL2RenderingContext, record: GlTextureRecord): void {
  gl.deleteTexture(record.texture);
}

export function createGlCubemap(gl: WebGL2RenderingContext, desc: CubemapDesc): GlCubemapRecord {
  const texture = gl.createTexture();
  if (!texture) {
    throw new EngineError(`WebGL2 failed to allocate cubemap "${desc.id}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const isHalf = desc.format === 'rgba16f';
  const internalFormat = isHalf ? gl.RGBA16F : gl.RGBA8;
  const glType = isHalf ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  const mipCount = Math.max(1, desc.mips.length);

  for (let mip = 0; mip < mipCount; mip++) {
    const level = desc.mips[mip];
    if (!level) continue;
    for (let face = 0; face < 6; face++) {
      gl.texImage2D(
        gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
        mip,
        internalFormat,
        level.size,
        level.size,
        0,
        gl.RGBA,
        glType,
        level.faces[face] ?? null,
      );
    }
  }

  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_BASE_LEVEL, 0);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, mipCount - 1);
  gl.texParameteri(
    gl.TEXTURE_CUBE_MAP,
    gl.TEXTURE_MIN_FILTER,
    mipCount > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (gl.TEXTURE_WRAP_R !== undefined) {
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  }
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
  return { id: desc.id, texture, size: desc.size, mipLevels: mipCount };
}

export function createFallbackGlCubemap(gl: WebGL2RenderingContext): GlCubemapRecord {
  const px = new Uint8Array([0, 0, 0, 255]);
  return createGlCubemap(gl, {
    id: '__ure_fallback_cube__',
    size: 1,
    format: 'rgba8',
    mips: [{ size: 1, faces: [px, px, px, px, px, px] }],
  });
}

export function destroyGlCubemap(gl: WebGL2RenderingContext, record: GlCubemapRecord): void {
  gl.deleteTexture(record.texture);
}
