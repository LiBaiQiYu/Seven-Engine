import type {
  FramebufferCopyOptions,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  MeshHandle,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureLike,
} from './gpu-types';

export interface WebGpuPrimitiveRecord {
  readonly vertexBuffer: GpuBufferLike;
  readonly skinBuffer: GpuBufferLike | null;
  readonly indexBuffer: GpuBufferLike | null;
  readonly indexFormat: 'uint16' | 'uint32';
  readonly indexCount: number;
  readonly vertexCount: number;
}

export interface WebGpuMeshRecord {
  readonly id: string;
  readonly primitives: readonly WebGpuPrimitiveRecord[];
}

export interface WebGpuFramebufferRecord {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly colorTexture: GpuTextureLike;
  readonly depthTexture: GpuTextureLike | null;
}

export function align4(byteLength: number): number {
  return Math.max(4, (byteLength + 3) & ~3);
}

/**
 * Owns WebGPU GPU buffer and texture allocations for meshes, textures, framebuffers, and shadow maps.
 */
export interface WebGpuTextureRecord {
  readonly texture: GpuTextureLike;
  readonly width: number;
  readonly height: number;
  readonly bytesPerPixel: number;
}

export class WebGpuResourceStore {
  public readonly meshes = new Map<string, WebGpuMeshRecord>();
  public readonly textures = new Map<string, WebGpuTextureRecord>();
  public readonly framebuffers = new Map<string, WebGpuFramebufferRecord>();
  public readonly shadowMaps = new Map<string, GpuTextureLike>();
  private debugLineBuffer: GpuBufferLike | null = null;
  private debugLineCapacityBytes = 0;
  private depthTarget: GpuTextureLike | null = null;

  public createMesh(device: GpuDeviceLike, desc: GpuMeshDesc): MeshHandle {
    const prims: WebGpuPrimitiveRecord[] = [];
    let totalTriangles = 0;
    let totalVertices = 0;

    for (const p of desc.primitives) {
      const vb = device.createBuffer({
        label: `${desc.id}:vb`,
        size: align4(p.vertexData.byteLength),
        usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
      });
      device.queue.writeBuffer(vb, 0, p.vertexData);

      let skinBuf: GpuBufferLike | null = null;
      if (p.skinVertexData) {
        skinBuf = device.createBuffer({
          label: `${desc.id}:skin`,
          size: align4(p.skinVertexData.byteLength),
          usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
        });
        device.queue.writeBuffer(skinBuf, 0, p.skinVertexData);
      }

      let ib: GpuBufferLike | null = null;
      let indexFormat: 'uint16' | 'uint32' = 'uint16';
      let indexCount = 0;
      if (p.indices) {
        indexFormat = p.indices instanceof Uint32Array ? 'uint32' : 'uint16';
        indexCount = p.indices.length;
        ib = device.createBuffer({
          label: `${desc.id}:ib`,
          size: align4(p.indices.byteLength),
          usage: GPU_BUFFER_USAGE.INDEX | GPU_BUFFER_USAGE.COPY_DST,
        });
        device.queue.writeBuffer(ib, 0, p.indices);
      }

      prims.push({
        vertexBuffer: vb,
        skinBuffer: skinBuf,
        indexBuffer: ib,
        indexFormat,
        indexCount,
        vertexCount: p.vertexCount,
      });
      totalTriangles += p.triangleCount;
      totalVertices += p.vertexCount;
    }

    this.meshes.set(desc.id, { id: desc.id, primitives: prims });
    return {
      id: desc.id,
      primitiveCount: prims.length,
      triangleCount: totalTriangles,
      vertexCount: totalVertices,
    };
  }

  public destroyMesh(handle: MeshHandle): void {
    const rec = this.meshes.get(handle.id);
    if (!rec) return;
    for (const p of rec.primitives) {
      p.vertexBuffer.destroy();
      p.skinBuffer?.destroy();
      p.indexBuffer?.destroy();
    }
    this.meshes.delete(handle.id);
  }

  public createTexture(device: GpuDeviceLike, desc: TextureDesc): TextureHandle {
    const bpp = desc.format === 'rgb8' ? 3 : 4;
    const tex = device.createTexture({
      label: desc.id,
      size: { width: Math.max(1, desc.width), height: Math.max(1, desc.height) },
      format: desc.format === 'depth24' ? 'depth24plus' : 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });
    if (desc.data) {
      device.queue.writeTexture(
        { texture: tex },
        desc.data,
        { bytesPerRow: desc.width * bpp, rowsPerImage: desc.height },
        { width: desc.width, height: desc.height },
      );
    }
    this.textures.set(desc.id, {
      texture: tex,
      width: desc.width,
      height: desc.height,
      bytesPerPixel: bpp,
    });
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public updateTexture(device: GpuDeviceLike, handle: TextureHandle, data: Uint8Array): void {
    const rec = this.textures.get(handle.id);
    if (!rec) return;
    device.queue.writeTexture(
      { texture: rec.texture },
      data,
      { bytesPerRow: rec.width * rec.bytesPerPixel, rowsPerImage: rec.height },
      { width: rec.width, height: rec.height },
    );
  }

  public destroyTexture(handle: TextureHandle): void {
    this.textures.get(handle.id)?.texture.destroy();
    this.textures.delete(handle.id);
  }

  public ensureBackbufferDepth(device: GpuDeviceLike, w: number, h: number): GpuTextureLike {
    if (this.depthTarget && this.depthTarget.width === w && this.depthTarget.height === h) {
      return this.depthTarget;
    }
    this.depthTarget?.destroy();
    this.depthTarget = device.createTexture({
      label: 'ure.backbuffer.depth',
      size: { width: w, height: h },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
    });
    return this.depthTarget;
  }

  public getBackbufferDepth(): GpuTextureLike | null {
    return this.depthTarget;
  }

  public createFramebuffer(device: GpuDeviceLike, desc: FramebufferDesc): FramebufferHandle {
    const w = Math.max(1, desc.width);
    const h = Math.max(1, desc.height);
    const colorTexture = device.createTexture({
      label: `${desc.id}:color`,
      size: { width: w, height: h },
      format: 'rgba16float',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    const depthTexture =
      desc.depthAttachment !== false
        ? device.createTexture({
            label: `${desc.id}:depth`,
            size: { width: w, height: h },
            format: 'depth24plus',
            usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
          })
        : null;
    this.framebuffers.set(desc.id, {
      id: desc.id,
      width: w,
      height: h,
      colorTexture,
      depthTexture,
    });
    return { id: desc.id, width: w, height: h };
  }

  public copyFramebuffer(
    source: FramebufferHandle | null,
    destination: FramebufferHandle,
    _options?: FramebufferCopyOptions,
  ): boolean {
    const dst = this.framebuffers.get(destination.id);
    if (!dst) return false;
    if (source && !this.framebuffers.has(source.id)) return false;
    return true;
  }

  public destroyFramebuffer(handle: FramebufferHandle): void {
    const rec = this.framebuffers.get(handle.id);
    if (!rec) return;
    rec.colorTexture.destroy();
    rec.depthTexture?.destroy();
    this.framebuffers.delete(handle.id);
  }

  public createShadowMap(device: GpuDeviceLike, id: string, resolution: number): ShadowMapHandle {
    const res = Math.max(128, Math.round(resolution));
    const tex = device.createTexture({
      label: id,
      size: { width: res, height: res },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    this.shadowMaps.set(id, tex);
    return { id, resolution: res };
  }

  public destroyShadowMap(handle: ShadowMapHandle): void {
    this.shadowMaps.get(handle.id)?.destroy();
    this.shadowMaps.delete(handle.id);
  }

  public drawPrimitive(
    pass: GpuRenderPassEncoderLike,
    meshId: string,
    primitiveIndex: number,
  ): boolean {
    const prim = this.meshes.get(meshId)?.primitives[primitiveIndex];
    if (!prim) return false;
    pass.setVertexBuffer(0, prim.vertexBuffer);
    if (prim.indexBuffer) {
      pass.setIndexBuffer(prim.indexBuffer, prim.indexFormat);
      pass.drawIndexed(prim.indexCount, 1);
    } else {
      pass.draw(prim.vertexCount, 1);
    }
    return true;
  }

  public drawDebugLines(
    device: GpuDeviceLike,
    pass: GpuRenderPassEncoderLike,
    vertices: Float32Array,
    vertexCount: number,
  ): void {
    const byteSize = align4(vertexCount * 7 * 4);
    if (!this.debugLineBuffer || byteSize > this.debugLineCapacityBytes) {
      this.debugLineBuffer?.destroy();
      this.debugLineCapacityBytes = Math.max(byteSize, this.debugLineCapacityBytes * 2);
      this.debugLineBuffer = device.createBuffer({
        label: 'ure.debug-lines',
        size: this.debugLineCapacityBytes,
        usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
      });
    }
    device.queue.writeBuffer(this.debugLineBuffer, 0, vertices.subarray(0, vertexCount * 7));
    pass.setVertexBuffer(0, this.debugLineBuffer);
    pass.draw(vertexCount, 1);
  }

  public disposeAll(): void {
    for (const rec of this.meshes.values()) {
      for (const p of rec.primitives) {
        p.vertexBuffer.destroy();
        p.skinBuffer?.destroy();
        p.indexBuffer?.destroy();
      }
    }
    for (const rec of this.textures.values()) rec.texture.destroy();
    for (const fb of this.framebuffers.values()) {
      fb.colorTexture.destroy();
      fb.depthTexture?.destroy();
    }
    for (const sm of this.shadowMaps.values()) sm.destroy();
    this.debugLineBuffer?.destroy();
    this.depthTarget?.destroy();
    this.clearTables();
  }

  public clearTables(): void {
    this.meshes.clear();
    this.textures.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();
    this.debugLineBuffer = null;
    this.debugLineCapacityBytes = 0;
    this.depthTarget = null;
  }
}
