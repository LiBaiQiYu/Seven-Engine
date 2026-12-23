import { computeColorPyramidMaxMip } from '@ure/renderer-core';
import type {
  CubemapDesc,
  CubemapHandle,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  MeshHandle,
  ShadowMapHandle,
  Texture3DDesc,
  Texture3DHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import {
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

import { Mipmaps } from './mipmaps';
import { uploadMeshBuffers, type WebGpuMeshRecord } from './mesh-upload';
import { MeshCubemap } from './mesh-cubemap';
import { MeshTexture } from './mesh-texture';
import { MeshTexture3D } from './texture3d';
export interface WebGpuFramebufferRecord {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly colorTexture: GpuTextureLike;
  readonly surfaceTexture: GpuTextureLike | null;
  readonly surfaceView: GpuTextureViewLike | null;
  readonly colorView: GpuTextureViewLike;
  readonly depthView: GpuTextureViewLike | null;
  readonly levels: number;
  readonly depthTexture: GpuTextureLike | null;
  readonly sampleCount: 1 | 4;
  readonly msaaColorTexture: GpuTextureLike | null;
  readonly msaaColorView: GpuTextureViewLike | null;
  readonly msaaSurfaceTexture: GpuTextureLike | null;
  readonly msaaSurfaceView: GpuTextureViewLike | null;
  readonly msaaDepthTexture: GpuTextureLike | null;
  readonly msaaDepthView: GpuTextureViewLike | null;
}

function checkTargetSize(device: GpuDeviceLike, width: number, height: number) {
  const limit = device.limits.maxTextureDimension2D ?? 8192;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width > limit || height > limit)
    throw new RangeError(`Invalid render target ${width}x${height} (limit ${limit})`);
}

/**
 * Owns WebGPU GPU buffer and texture allocations for meshes, textures, framebuffers, and shadow maps.
 */

export class WebGpuResourceStore {
  private defaultAttributes: GpuBufferLike | null = null;
  private mipmaps: Mipmaps | null = null;
  private mipmapsSrgb: Mipmaps | null = null;
  public readonly meshes = new Map<string, WebGpuMeshRecord>();
  public readonly textures = new Map<string, MeshTexture>();
  public readonly textures3d = new Map<string, MeshTexture3D>();
  public readonly cubemaps = new Map<string, MeshCubemap>();
  public readonly framebuffers = new Map<string, WebGpuFramebufferRecord>();
  public readonly shadowMaps = new Map<
    string,
    { texture: GpuTextureLike; view: GpuTextureViewLike }
  >();

  private depthTarget: GpuTextureLike | null = null;

  public createMesh(device: GpuDeviceLike, desc: GpuMeshDesc): MeshHandle {
    const { record, defaults, handle } = uploadMeshBuffers(device, desc, this.defaultAttributes);
    this.releaseMesh(desc.id);
    this.defaultAttributes = defaults;
    this.meshes.set(desc.id, record);
    return handle;
  }

  public updateMeshVertices(
    device: GpuDeviceLike,
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    const prim = this.meshes.get(handle.id)?.primitives[primitiveIndex];
    if (!prim || !vertexData.byteLength) return false;
    const conversion = prim.conversion;
    if (conversion) {
      const count = conversion.update(vertexData);
      if (count < 0) return false;
      try {
        if (count > 0)
          device.queue.writeBuffer(prim.vertexBuffer, 0, conversion.output.vertexData, 0, count);
      } catch (error) {
        conversion.rollback();
        throw error;
      }
      conversion.commit(vertexData);
    } else {
      if (vertexData.byteLength > prim.vertexBuffer.size) return false;
      // Pass the view directly so a subarray only overwrites the corresponding prefix.
      device.queue.writeBuffer(prim.vertexBuffer, 0, vertexData);
    }
    return true;
  }

  public destroyMesh(handle: MeshHandle): void {
    this.releaseMesh(handle.id);
  }

  private releaseMesh(id: string): void {
    const rec = this.meshes.get(id);
    if (!rec) return;
    for (const p of rec.primitives) {
      p.vertexBuffer.destroy();
      p.skinBuffer?.destroy();
      p.indexBuffer?.destroy();
    }
    this.meshes.delete(id);
  }

  public createTexture(device: GpuDeviceLike, desc: TextureDesc): TextureHandle {
    const canMipmap =
      Boolean(desc.generateMipmaps) &&
      desc.format !== 'depth24' &&
      desc.format !== 'rgba16f' &&
      Math.max(desc.width, desc.height) > 1;
    const generator = canMipmap
      ? desc.colorSpace === 'srgb'
        ? (this.mipmapsSrgb ??= new Mipmaps(device, 'rgba8unorm-srgb'))
        : (this.mipmaps ??= new Mipmaps(device))
      : null;
    const texture = new MeshTexture(device, desc, generator);
    this.textures.get(desc.id)?.texture.destroy();
    this.textures.set(desc.id, texture);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public updateTexture(device: GpuDeviceLike, handle: TextureHandle, data: Uint8Array): void {
    this.textures.get(handle.id)?.upload(device, data);
  }

  public destroyTexture(handle: TextureHandle): void {
    this.textures.get(handle.id)?.texture.destroy();
    this.textures.delete(handle.id);
  }

  public createCubemap(device: GpuDeviceLike, desc: CubemapDesc): CubemapHandle {
    const cubemap = new MeshCubemap(device, desc);
    this.cubemaps.get(desc.id)?.texture.destroy();
    this.cubemaps.set(desc.id, cubemap);
    return { id: desc.id, size: cubemap.size, mipLevels: cubemap.mipLevels };
  }

  public destroyCubemap(handle: CubemapHandle): void {
    this.cubemaps.get(handle.id)?.texture.destroy();
    this.cubemaps.delete(handle.id);
  }
  public createTexture3D(device: GpuDeviceLike, desc: Texture3DDesc): Texture3DHandle {
    const tex = new MeshTexture3D(device, desc);
    this.textures3d.get(desc.id)?.texture.destroy();
    this.textures3d.set(desc.id, tex);
    return {
      id: desc.id,
      width: tex.width,
      height: tex.height,
      depth: tex.depth,
      format: tex.format,
    };
  }
  public updateTexture3D(device: GpuDeviceLike, h: Texture3DHandle, data: Uint8Array): void {
    this.textures3d.get(h.id)?.upload(device, data);
  }
  public destroyTexture3D(h: Texture3DHandle): void {
    this.textures3d.get(h.id)?.texture.destroy();
    this.textures3d.delete(h.id);
  }

  public ensureBackbufferDepth(device: GpuDeviceLike, w: number, h: number): GpuTextureLike {
    if (this.depthTarget && this.depthTarget.width === w && this.depthTarget.height === h) {
      return this.depthTarget;
    }
    checkTargetSize(device, w, h);
    const replacement = device.createTexture({
      label: 'ure.backbuffer.depth',
      size: { width: w, height: h },
      format: 'depth24plus',
      usage:
        GPU_TEXTURE_USAGE.RENDER_ATTACHMENT |
        GPU_TEXTURE_USAGE.COPY_SRC |
        GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    this.depthTarget?.destroy();
    this.depthTarget = replacement;
    return replacement;
  }

  public getBackbufferDepth(): GpuTextureLike | null {
    return this.depthTarget;
  }

  public createFramebuffer(device: GpuDeviceLike, desc: FramebufferDesc): FramebufferHandle {
    const w = Math.max(1, desc.width);
    const h = Math.max(1, desc.height);
    checkTargetSize(device, w, h);
    const levels = desc.generateColorMipmaps ? 1 + computeColorPyramidMaxMip(w, h) : 1;
    const colorTexture = device.createTexture({
      mipLevelCount: levels,
      label: `${desc.id}:color`,
      size: { width: w, height: h },
      format: 'rgba16float',
      usage:
        GPU_TEXTURE_USAGE.RENDER_ATTACHMENT |
        GPU_TEXTURE_USAGE.TEXTURE_BINDING |
        GPU_TEXTURE_USAGE.COPY_SRC,
    });
    let depthTexture: GpuTextureLike | null = null;
    let surfaceTexture: GpuTextureLike | null = null;
    let msaaColorTexture: GpuTextureLike | null = null;
    let msaaSurfaceTexture: GpuTextureLike | null = null;
    let msaaDepthTexture: GpuTextureLike | null = null;
    const sampleCount: 1 | 4 = (desc.sampleCount ?? 1) >= 4 && levels === 1 ? 4 : 1;
    let record: WebGpuFramebufferRecord;
    try {
      depthTexture =
        desc.depthAttachment !== false
          ? device.createTexture({
              label: `${desc.id}:depth`,
              size: { width: w, height: h },
              format: 'depth24plus',
              usage:
                GPU_TEXTURE_USAGE.RENDER_ATTACHMENT |
                GPU_TEXTURE_USAGE.TEXTURE_BINDING |
                GPU_TEXTURE_USAGE.COPY_SRC |
                GPU_TEXTURE_USAGE.COPY_DST,
            })
          : null;
      surfaceTexture =
        (desc.colorAttachments ?? 1) > 1
          ? device.createTexture({
              label: desc.id + ':surface',
              size: { width: w, height: h },
              format: 'rgba16float',
              usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
            })
          : null;
      if (sampleCount > 1) {
        msaaColorTexture = device.createTexture({
          label: `${desc.id}:msaa-color`,
          size: { width: w, height: h },
          format: 'rgba16float',
          sampleCount,
          usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
        });
        if (surfaceTexture) {
          msaaSurfaceTexture = device.createTexture({
            label: `${desc.id}:msaa-surface`,
            size: { width: w, height: h },
            format: 'rgba16float',
            sampleCount,
            usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
          });
        }
        if (depthTexture) {
          msaaDepthTexture = device.createTexture({
            label: `${desc.id}:msaa-depth`,
            size: { width: w, height: h },
            format: 'depth24plus',
            sampleCount,
            usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
          });
        }
      }
      record = {
        surfaceTexture,
        surfaceView: surfaceTexture?.createView() ?? null,
        id: desc.id,
        width: w,
        height: h,
        colorTexture,
        levels,
        colorView: colorTexture.createView(),
        depthView: depthTexture?.createView() ?? null,
        depthTexture,
        sampleCount,
        msaaColorTexture,
        msaaColorView: msaaColorTexture?.createView() ?? null,
        msaaSurfaceTexture,
        msaaSurfaceView: msaaSurfaceTexture?.createView() ?? null,
        msaaDepthTexture,
        msaaDepthView: msaaDepthTexture?.createView() ?? null,
      };
    } catch (error) {
      colorTexture.destroy();
      depthTexture?.destroy();
      surfaceTexture?.destroy();
      msaaColorTexture?.destroy();
      msaaSurfaceTexture?.destroy();
      msaaDepthTexture?.destroy();
      throw error;
    }
    if (this.framebuffers.has(desc.id)) this.destroyFramebuffer(record);
    this.framebuffers.set(desc.id, record);
    return { id: desc.id, width: w, height: h };
  }

  public destroyFramebuffer(handle: FramebufferHandle): void {
    const rec = this.framebuffers.get(handle.id);
    if (!rec) return;
    rec.colorTexture.destroy();
    rec.surfaceTexture?.destroy();
    rec.depthTexture?.destroy();
    rec.msaaColorTexture?.destroy();
    rec.msaaSurfaceTexture?.destroy();
    rec.msaaDepthTexture?.destroy();
    this.framebuffers.delete(handle.id);
  }

  public createShadowMap(device: GpuDeviceLike, id: string, resolution: number): ShadowMapHandle {
    const res = Math.max(128, Math.round(resolution));
    checkTargetSize(device, res, res);
    const tex = device.createTexture({
      label: id,
      size: { width: res, height: res },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    let view: GpuTextureViewLike;
    try {
      view = tex.createView();
    } catch (error) {
      tex.destroy();
      throw error;
    }
    this.shadowMaps.get(id)?.texture.destroy();
    this.shadowMaps.set(id, { texture: tex, view });
    return { id, resolution: res };
  }

  public destroyShadowMap(handle: ShadowMapHandle): void {
    this.shadowMaps.get(handle.id)?.texture.destroy();
    this.shadowMaps.delete(handle.id);
  }

  public drawPrimitive(
    pass: GpuRenderPassEncoderLike,
    meshId: string,
    primitiveIndex: number,
    instanceCount = 1,
    defaultSlot = 1,
  ): boolean {
    const prim = this.meshes.get(meshId)?.primitives[primitiveIndex];
    if (!prim) return false;
    pass.setVertexBuffer(0, prim.vertexBuffer);
    if (prim.layout?.needsDefaults && this.defaultAttributes)
      pass.setVertexBuffer(defaultSlot, this.defaultAttributes);
    if (prim.indexBuffer) {
      pass.setIndexBuffer(prim.indexBuffer, prim.indexFormat);
      pass.drawIndexed(prim.indexCount, instanceCount);
    } else {
      pass.draw(prim.vertexCount, instanceCount);
    }
    return true;
  }

  public disposeAll(): void {
    for (const id of this.meshes.keys()) this.releaseMesh(id);
    for (const rec of this.textures.values()) rec.texture.destroy();
    for (const t3 of this.textures3d.values()) t3.texture.destroy();
    for (const cube of this.cubemaps.values()) cube.texture.destroy();
    for (const fb of this.framebuffers.values()) {
      fb.colorTexture.destroy();
      fb.surfaceTexture?.destroy();
      fb.depthTexture?.destroy();
      fb.msaaColorTexture?.destroy();
      fb.msaaSurfaceTexture?.destroy();
      fb.msaaDepthTexture?.destroy();
    }
    for (const sm of this.shadowMaps.values()) sm.texture.destroy();

    this.depthTarget?.destroy();
    this.defaultAttributes?.destroy();
    this.clearTables();
  }

  public clearTables(): void {
    this.defaultAttributes = null;
    this.mipmaps = null;
    this.mipmapsSrgb = null;
    this.meshes.clear();
    this.textures.clear();
    this.textures3d.clear();
    this.cubemaps.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();

    this.depthTarget = null;
  }
}
