/**
 * Pure TypeScript Strict structural contracts for WebGPU API objects (URE-TD-001 §20.1, ADR-0011).
 * Keeps `@ure/renderer-webgpu` zero-dependency (no `@webgpu/types` required) while remaining
 * 100% structurally compatible with real browser `GPUDevice` / `GPUCanvasContext` and headless mocks.
 */

export const GPU_BUFFER_USAGE = Object.freeze({
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  COPY_DST: 0x0008,
});

export const GPU_TEXTURE_USAGE = Object.freeze({
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  RENDER_ATTACHMENT: 0x10,
});

export interface GpuBufferLike {
  readonly size: number;
  destroy(): void;
}

export interface GpuTextureViewLike {
  readonly label?: string | undefined;
}

export interface GpuTextureLike {
  readonly width: number;
  readonly height: number;
  createView(): GpuTextureViewLike;
  destroy(): void;
}

export interface GpuShaderModuleLike {
  readonly label?: string | undefined;
}

export interface GpuRenderPassEncoderLike {
  setViewport?(
    x: number,
    y: number,
    w: number,
    h: number,
    minDepth: number,
    maxDepth: number,
  ): void;
  setVertexBuffer(slot: number, buffer: GpuBufferLike, offset?: number): void;
  setIndexBuffer(buffer: GpuBufferLike, indexFormat: 'uint16' | 'uint32', offset?: number): void;
  draw(
    vertexCount: number,
    instanceCount?: number,
    firstVertex?: number,
    firstInstance?: number,
  ): void;
  drawIndexed(
    indexCount: number,
    instanceCount?: number,
    firstIndex?: number,
    baseVertex?: number,
    firstInstance?: number,
  ): void;
  end(): void;
}

export interface GpuCommandBufferLike {
  readonly label?: string | undefined;
}

export interface GpuCommandEncoderLike {
  beginRenderPass(descriptor: {
    readonly colorAttachments: readonly {
      readonly view: GpuTextureViewLike;
      readonly clearValue?: { r: number; g: number; b: number; a: number } | undefined;
      readonly loadOp: 'clear' | 'load';
      readonly storeOp: 'store' | 'discard';
    }[];
    readonly depthStencilAttachment?:
      | {
          readonly view: GpuTextureViewLike;
          readonly depthClearValue?: number | undefined;
          readonly depthLoadOp: 'clear' | 'load';
          readonly depthStoreOp: 'store' | 'discard';
        }
      | undefined;
  }): GpuRenderPassEncoderLike;
  finish(): GpuCommandBufferLike;
}

export interface GpuQueueLike {
  writeBuffer(
    buffer: GpuBufferLike,
    bufferOffset: number,
    data: ArrayBufferView | ArrayBuffer,
  ): void;
  writeTexture(
    destination: { readonly texture: GpuTextureLike },
    data: ArrayBufferView,
    dataLayout: { readonly bytesPerRow: number; readonly rowsPerImage?: number | undefined },
    size: { readonly width: number; readonly height: number },
  ): void;
  submit(commandBuffers: readonly GpuCommandBufferLike[]): void;
}

export interface GpuDeviceLike {
  readonly limits: {
    readonly maxTextureDimension2D?: number | undefined;
    readonly maxColorAttachments?: number | undefined;
    readonly maxVertexBuffers?: number | undefined;
  };
  readonly queue: GpuQueueLike;
  readonly lost?: Promise<{ readonly reason: string; readonly message: string }> | undefined;
  createBuffer(descriptor: {
    readonly label?: string | undefined;
    readonly size: number;
    readonly usage: number;
  }): GpuBufferLike;
  createTexture(descriptor: {
    readonly label?: string | undefined;
    readonly size: { readonly width: number; readonly height: number };
    readonly format: string;
    readonly usage: number;
  }): GpuTextureLike;
  createShaderModule(descriptor: {
    readonly label?: string | undefined;
    readonly code: string;
  }): GpuShaderModuleLike;
  createCommandEncoder(descriptor?: { readonly label?: string | undefined }): GpuCommandEncoderLike;
  destroy(): void;
}

export interface GpuCanvasContextLike {
  configure(configuration: {
    readonly device: GpuDeviceLike;
    readonly format: string;
    readonly alphaMode?: 'opaque' | 'premultiplied' | undefined;
  }): void;
  getCurrentTexture(): GpuTextureLike;
}

export interface WebGPUSupportReport {
  readonly available: boolean;
  readonly preferredFormat: string;
  readonly adapterDescription: string;
  readonly reason?: string | undefined;
}

/**
 * Runtime browser probe for WebGPU (`navigator.gpu`) without throwing on unsupported devices.
 */
export async function probeWebGPUSupport(): Promise<WebGPUSupportReport> {
  const nav = (globalThis as { navigator?: { gpu?: unknown } }).navigator;
  const gpu = nav?.gpu as
    | {
        requestAdapter?: () => Promise<{ info?: { description?: string; vendor?: string } } | null>;
        getPreferredCanvasFormat?: () => string;
      }
    | undefined;

  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return {
      available: false,
      preferredFormat: 'bgra8unorm',
      adapterDescription: 'unavailable',
      reason: 'navigator.gpu is not present in this runtime.',
    };
  }

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return {
        available: false,
        preferredFormat: 'bgra8unorm',
        adapterDescription: 'no-adapter',
        reason: 'navigator.gpu.requestAdapter() returned null.',
      };
    }
    const fmt =
      typeof gpu.getPreferredCanvasFormat === 'function'
        ? gpu.getPreferredCanvasFormat()
        : 'bgra8unorm';
    const desc = adapter.info?.description || adapter.info?.vendor || 'WebGPU Hardware Adapter';
    return { available: true, preferredFormat: fmt, adapterDescription: desc };
  } catch (err: unknown) {
    return {
      available: false,
      preferredFormat: 'bgra8unorm',
      adapterDescription: 'error',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
