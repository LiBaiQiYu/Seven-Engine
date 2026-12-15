import { computeColorPyramidMaxMip } from '@ure/renderer-core';
import type {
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
  type GpuTextureViewLike,
} from './gpu-types';

import { Mipmaps } from './mipmaps';
import { meshLayout } from './mesh-pipeline';
import { MeshTexture } from './mesh-texture';
export interface WebGpuPrimitiveRecord {
  readonly layout: ReturnType<typeof meshLayout>;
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
  readonly surfaceTexture: GpuTextureLike | null;
  readonly surfaceView: GpuTextureViewLike | null;
  readonly colorView: GpuTextureViewLike;
  readonly depthView: GpuTextureViewLike | null;
  readonly levels: number;
  readonly depthTexture: GpuTextureLike | null;
}

export function align4(byteLength: number): number {
  return Math.max(4, (byteLength + 3) & ~3);
}

/**
 * Owns WebGPU GPU buffer and texture allocations for meshes, textures, framebuffers, and shadow maps.
 */

export class WebGpuResourceStore {
  private mipmaps: Mipmaps | null = null;
  public readonly meshes = new Map<string, WebGpuMeshRecord>();
  public readonly textures = new Map<string, MeshTexture>();
  public readonly framebuffers = new Map<string, WebGpuFramebufferRecord>();
  public readonly shadowMaps = new Map<
    string,
    { texture: GpuTextureLike; view: GpuTextureViewLike }
  >();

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
        if (p.indices.byteLength % 4 === 0) device.queue.writeBuffer(ib, 0, p.indices);
        else {
          const padded = new Uint16Array(indexCount + 1);
          padded.set(p.indices);
          device.queue.writeBuffer(ib, 0, padded);
        }
      }

      prims.push({
        layout: meshLayout(p),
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

    this.releaseMesh(desc.id);
    this.meshes.set(desc.id, { id: desc.id, primitives: prims });
    return {
      id: desc.id,
      primitiveCount: prims.length,
      triangleCount: totalTriangles,
      vertexCount: totalVertices,
    };
  }

  public updateMeshVertices(
    device: GpuDeviceLike,
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    const buffer = this.meshes.get(handle.id)?.primitives[primitiveIndex]?.vertexBuffer;
    if (!buffer || !vertexData.byteLength || vertexData.byteLength > buffer.size) return false;
    // Pass the view directly so a subarray only overwrites the corresponding prefix.
    device.queue.writeBuffer(buffer, 0, vertexData);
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
    const generator =
      desc.generateMipmaps && desc.format !== 'depth24' && Math.max(desc.width, desc.height) > 1
        ? (this.mipmaps ??= new Mipmaps(device))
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

  public ensureBackbufferDepth(device: GpuDeviceLike, w: number, h: number): GpuTextureLike {
    if (this.depthTarget && this.depthTarget.width === w && this.depthTarget.height === h) {
      return this.depthTarget;
    }
    this.depthTarget?.destroy();
    this.depthTarget = device.createTexture({
      label: 'ure.backbuffer.depth',
      size: { width: w, height: h },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.COPY_SRC,
    });
    return this.depthTarget;
  }

  public getBackbufferDepth(): GpuTextureLike | null {
    return this.depthTarget;
  }

  public createFramebuffer(device: GpuDeviceLike, desc: FramebufferDesc): FramebufferHandle {
    const w = Math.max(1, desc.width);
    const h = Math.max(1, desc.height);
    const levels = desc.generateColorMipmaps ? 1 + computeColorPyramidMaxMip(w, h) : 1;
    const colorTexture = device.createTexture({
      mipLevelCount: levels,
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
            usage:
              GPU_TEXTURE_USAGE.RENDER_ATTACHMENT |
              GPU_TEXTURE_USAGE.TEXTURE_BINDING |
              GPU_TEXTURE_USAGE.COPY_SRC |
              GPU_TEXTURE_USAGE.COPY_DST,
          })
        : null;
    const surfaceTexture =
      (desc.colorAttachments ?? 1) > 1
        ? device.createTexture({
            label: desc.id + ':surface',
            size: { width: w, height: h },
            format: 'rgba16float',
            usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
          })
        : null;
    if (this.framebuffers.has(desc.id))
      this.destroyFramebuffer({ id: desc.id, width: w, height: h });
    this.framebuffers.set(desc.id, {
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
    });
    return { id: desc.id, width: w, height: h };
  }

  public destroyFramebuffer(handle: FramebufferHandle): void {
    const rec = this.framebuffers.get(handle.id);
    if (!rec) return;
    rec.colorTexture.destroy();
    rec.surfaceTexture?.destroy();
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
    this.shadowMaps.get(id)?.texture.destroy();
    this.shadowMaps.set(id, { texture: tex, view: tex.createView() });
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
  ): boolean {
    const prim = this.meshes.get(meshId)?.primitives[primitiveIndex];
    if (!prim) return false;
    pass.setVertexBuffer(0, prim.vertexBuffer);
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
    for (const fb of this.framebuffers.values()) {
      fb.colorTexture.destroy();
      fb.surfaceTexture?.destroy();
      fb.depthTexture?.destroy();
    }
    for (const sm of this.shadowMaps.values()) sm.texture.destroy();

    this.depthTarget?.destroy();
    this.clearTables();
  }

  public clearTables(): void {
    this.mipmaps = null;
    this.meshes.clear();
    this.textures.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();

    this.depthTarget = null;
  }
}
