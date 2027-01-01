/**
 * Pure TypeScript Strict structural contracts for WebGPU API objects (URE-TD-001 §20.1, ADR-0011).
 * Keeps `@ure/renderer-webgpu` zero-dependency (no `@webgpu/types` required) while remaining
 * 100% structurally compatible with real browser `GPUDevice` / `GPUCanvasContext` and headless mocks.
 */

export const GPU_BUFFER_USAGE = Object.freeze({
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  QUERY_RESOLVE: 0x0200,
});

export const GPU_TEXTURE_USAGE = Object.freeze({
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  RENDER_ATTACHMENT: 0x10,
});

export const GPU_SHADER_STAGE = Object.freeze({
  VERTEX: 0x1,
  FRAGMENT: 0x2,
  COMPUTE: 0x4,
});

export interface GpuBindGroupLayoutEntryLike {
  readonly binding: number;
  readonly visibility: number;
  readonly buffer?: {
    readonly type?: 'uniform' | 'storage' | 'read-only-storage' | undefined;
    readonly hasDynamicOffset?: boolean | undefined;
    readonly minBindingSize?: number | undefined;
  };
  readonly sampler?: {
    readonly type?: 'filtering' | 'non-filtering' | 'comparison' | undefined;
  };
  readonly texture?: {
    readonly sampleType?: 'float' | 'unfilterable-float' | 'depth' | 'sint' | 'uint' | undefined;
    readonly viewDimension?: '2d' | 'cube' | '2d-array' | '3d' | undefined;
    readonly multisampled?: boolean | undefined;
  };
}

export interface GpuBindGroupLayoutDescLike {
  readonly label?: string | undefined;
  readonly entries: readonly GpuBindGroupLayoutEntryLike[];
}

interface BlendComponent {
  srcFactor: 'zero' | 'src-alpha' | 'one' | 'constant';
  dstFactor: 'one-minus-src-alpha' | 'one' | 'src-alpha';
}
export interface GpuBufferLike {
  mapAsync?(mode: number): Promise<void>;
  getMappedRange?(): ArrayBuffer;
  unmap?(): void;
  readonly size: number;
  destroy(): void;
}

export interface GpuTextureViewLike {
  readonly label?: string | undefined;
}

export interface GpuTextureLike {
  readonly width: number;
  readonly height: number;
  createView(options?: {
    dimension?: '2d' | 'cube' | '2d-array' | '3d';
    baseMipLevel?: number;
    mipLevelCount?: number;
    baseArrayLayer?: number;
    arrayLayerCount?: number;
  }): GpuTextureViewLike;
  destroy(): void;
}

export interface GpuShaderModuleLike {
  readonly label?: string | undefined;
}

interface PipelineLike {
  getBindGroupLayout(index: number): object;
}
export interface GpuRenderPassEncoderLike {
  setBlendConstant?(color: { r: number; g: number; b: number; a: number }): void;
  setPipeline(pipeline: PipelineLike): void;
  setBindGroup(index: number, group: object, dynamicOffsets?: readonly number[]): void;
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

export interface GpuComputePassEncoderLike {
  setPipeline(pipeline: PipelineLike): void;
  setBindGroup(index: number, group: object, dynamicOffsets?: readonly number[]): void;
  dispatchWorkgroups(
    workgroupCountX: number,
    workgroupCountY?: number,
    workgroupCountZ?: number,
  ): void;
  end(): void;
}

export interface GpuCommandBufferLike {
  readonly label?: string | undefined;
}

export interface GpuCommandEncoderLike {
  beginComputePass?(descriptor?: {
    timestampWrites?:
      | {
          querySet: GpuQuerySetLike;
          beginningOfPassWriteIndex: number;
          endOfPassWriteIndex: number;
        }
      | undefined;
  }): GpuComputePassEncoderLike;
  resolveQuerySet?(
    set: GpuQuerySetLike,
    first: number,
    count: number,
    output: GpuBufferLike,
    offset: number,
  ): void;
  copyBufferToBuffer?(
    src: GpuBufferLike,
    offset: number,
    dst: GpuBufferLike,
    dstOffset: number,
    size: number,
  ): void;
  copyTextureToTexture(
    source: { texture: GpuTextureLike },
    destination: { texture: GpuTextureLike },
    size: { width: number; height: number },
  ): void;
  copyTextureToBuffer?(
    source: {
      readonly texture: GpuTextureLike;
      readonly mipLevel?: number | undefined;
      readonly origin?:
        | {
            readonly x?: number | undefined;
            readonly y?: number | undefined;
            readonly z?: number | undefined;
          }
        | undefined;
    },
    destination: {
      readonly buffer: GpuBufferLike;
      readonly offset?: number | undefined;
      readonly bytesPerRow: number;
      readonly rowsPerImage?: number | undefined;
    },
    copySize: {
      readonly width: number;
      readonly height: number;
      readonly depthOrArrayLayers?: number | undefined;
    },
  ): void;
  beginRenderPass(descriptor: {
    timestampWrites?:
      | {
          querySet: GpuQuerySetLike;
          beginningOfPassWriteIndex: number;
          endOfPassWriteIndex: number;
        }
      | undefined;
    readonly colorAttachments: readonly {
      readonly view: GpuTextureViewLike;
      readonly resolveTarget?: GpuTextureViewLike | undefined;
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
    dataOffset?: number,
    size?: number,
  ): void;
  writeTexture(
    destination: {
      readonly texture: GpuTextureLike;
      readonly mipLevel?: number | undefined;
      readonly origin?:
        { readonly x?: number; readonly y?: number; readonly z?: number } | undefined;
    },
    data: ArrayBufferView,
    dataLayout: { readonly bytesPerRow: number; readonly rowsPerImage?: number | undefined },
    size: {
      readonly width: number;
      readonly height: number;
      readonly depthOrArrayLayers?: number | undefined;
    },
  ): void;
  submit(commandBuffers: readonly GpuCommandBufferLike[]): void;
  onSubmittedWorkDone?(): Promise<void>;
}

export interface GpuQuerySetLike {
  destroy(): void;
}
export interface GpuDeviceLike {
  readonly features?: { has(name: string): boolean };
  createQuerySet?(desc: { type: 'timestamp'; count: number }): GpuQuerySetLike;
  createComputePipeline?(desc: {
    label?: string | undefined;
    layout: 'auto';
    compute: { module: GpuShaderModuleLike; entryPoint: string };
  }): PipelineLike;
  createComputePipelineAsync?(desc: {
    label?: string | undefined;
    layout: 'auto';
    compute: { module: GpuShaderModuleLike; entryPoint: string };
  }): Promise<PipelineLike>;
  createSampler(desc: {
    mipmapFilter?: 'linear' | 'nearest';
    lodMaxClamp?: number;
    minFilter: 'linear' | 'nearest';
    magFilter: 'linear' | 'nearest';
    addressModeU: string;
    addressModeV: string;
    addressModeW?: string | undefined;
    maxAnisotropy?: number | undefined;
  }): object;
  createBindGroupLayout?(desc: GpuBindGroupLayoutDescLike): object;
  createPipelineLayout?(desc: {
    readonly label?: string | undefined;
    readonly bindGroupLayouts: readonly object[];
  }): object;
  createRenderPipeline(desc: {
    layout: 'auto' | object;
    vertex: {
      module: GpuShaderModuleLike;
      entryPoint: string;
      constants?: Record<string, number>;
      buffers: {
        arrayStride: number;
        stepMode?: 'vertex' | 'instance';
        attributes: { format: string; offset: number; shaderLocation: number }[];
      }[];
    };
    fragment?: {
      module: GpuShaderModuleLike;
      entryPoint: string;
      targets: {
        format: string;
        writeMask?: number;
        blend?: { color: BlendComponent; alpha: BlendComponent };
      }[];
    };
    primitive: {
      topology: 'line-list' | 'line-strip' | 'point-list' | 'triangle-list';
      stripIndexFormat?: 'uint16' | 'uint32';
      cullMode?: 'back' | 'front' | 'none';
    };
    depthStencil?: {
      format: 'depth24plus';
      depthWriteEnabled: boolean;
      depthBias?: number;
      depthBiasSlopeScale?: number;
      depthCompare: 'always' | 'less-equal' | 'less' | 'never';
    };
    multisample?: {
      readonly count: number;
      readonly alphaToCoverageEnabled?: boolean | undefined;
    };
  }): PipelineLike;
  createRenderPipelineAsync?(
    desc: Parameters<GpuDeviceLike['createRenderPipeline']>[0],
  ): Promise<PipelineLike>;
  createBindGroup(desc: {
    layout: object;
    entries: { binding: number; resource: object }[];
  }): object;
  readonly limits: {
    readonly maxBufferSize?: number | undefined;
    readonly maxTextureDimension2D?: number | undefined;
    readonly maxColorAttachments?: number | undefined;
    readonly maxVertexAttributes?: number | undefined;
    readonly maxVertexBuffers?: number | undefined;
    readonly minUniformBufferOffsetAlignment?: number | undefined;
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
    readonly dimension?: '2d' | '3d' | undefined;
    readonly mipLevelCount?: number;
    readonly size: {
      readonly width: number;
      readonly height: number;
      readonly depthOrArrayLayers?: number | undefined;
    };
    readonly format: string;
    readonly usage: number;
    readonly sampleCount?: number | undefined;
  }): GpuTextureLike;
  createShaderModule(descriptor: {
    readonly label?: string | undefined;
    readonly code: string;
  }): GpuShaderModuleLike;
  createCommandEncoder(descriptor?: { readonly label?: string | undefined }): GpuCommandEncoderLike;
  destroy(): void;
}

export type WebGpuPostSceneHook = (
  pass: GpuRenderPassEncoderLike,
  format: string,
  hasDepth: boolean,
  samples: 1 | 4,
  mrt: boolean,
) => boolean;

export interface GpuCanvasContextLike {
  configure(configuration: {
    readonly device: GpuDeviceLike;
    readonly format: string;
    readonly usage?: number;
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

/** Compile a render pipeline asynchronously when supported, falling back to synchronous creation. */
export function compilePipelineAsync(
  device: GpuDeviceLike,
  desc: Parameters<GpuDeviceLike['createRenderPipeline']>[0],
): Promise<PipelineLike> {
  if (typeof device.createRenderPipelineAsync === 'function') {
    return device.createRenderPipelineAsync(desc);
  }
  return Promise.resolve(device.createRenderPipeline(desc));
}
