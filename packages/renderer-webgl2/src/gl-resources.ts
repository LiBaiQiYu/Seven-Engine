import { EngineError } from '@ure/core';
import type { CubemapDesc, GpuMeshDesc, TextureDesc } from '@ure/renderer-core';
import { toGlMinFilter, toGlTopology, toGlWrap } from './gl-utils';

export interface GlPrimitiveRecord {
  readonly vao: WebGLVertexArrayObject;
  readonly vertexBytes: number;
  readonly vbo: WebGLBuffer;
  readonly skinVbo: WebGLBuffer | null;
  readonly ibo: WebGLBuffer | null;
  readonly hasSkinning: boolean;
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
  readonly format: 'rgba8' | 'rgb8' | 'rgba16f';
  readonly mipmapped: boolean;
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
  const isHalfFloat = format === 'rgba16f';
  const internalFormat = isHalfFloat ? gl.RGBA16F : format === 'rgb8' ? gl.RGB8 : gl.RGBA8;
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

  const canMipmap = Boolean(desc.generateMipmaps) && !isHalfFloat;
  const minFilter = desc.minFilter ?? (canMipmap ? 'linear-mipmap-linear' : 'linear');
  const magFilter = desc.magFilter === 'nearest' ? gl.NEAREST : gl.LINEAR;

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, toGlMinFilter(gl, minFilter));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, toGlWrap(gl, desc.wrapS ?? 'repeat'));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, toGlWrap(gl, desc.wrapT ?? 'repeat'));

  if (canMipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  gl.bindTexture(gl.TEXTURE_2D, null);
  return {
    id: desc.id,
    texture,
    width: desc.width,
    height: desc.height,
    format: isHalfFloat ? 'rgba16f' : format === 'rgb8' ? 'rgb8' : 'rgba8',
    mipmapped: canMipmap,
  };
}

export function updateGlTexture(
  gl: WebGL2RenderingContext,
  record: GlTextureRecord,
  data: Uint8Array,
): void {
  if (record.format === 'rgba16f') return;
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
