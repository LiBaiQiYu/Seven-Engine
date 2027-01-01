import type {
  GpuBufferLike,
  GpuCanvasContextLike,
  GpuDeviceLike,
  GpuTextureLike,
} from '@ure/renderer-webgpu';
interface WebGpuSpy {
  lines: string[];
  liveBuffers: Set<GpuBufferLike>;
  liveTextures: Set<GpuTextureLike>;
  shaderModules: string[];
  submittedCmdBuffers: number;
  depthCopies: number;
  drawCalls: number;
  drawIndexedCalls: number;
  configuredCount: number;
  writeTextureCalls: number;
  bindGroupCreations: number;
  dynamicBindGroupCalls: number;
  pipelineBindCalls: number;
  encoderCreations: number;
}

export function createMockWebGpuDevice(): {
  device: GpuDeviceLike;
  context: GpuCanvasContextLike;
  spy: WebGpuSpy;
} {
  const spy: WebGpuSpy = {
    lines: [],
    liveBuffers: new Set(),
    liveTextures: new Set(),
    shaderModules: [],
    submittedCmdBuffers: 0,
    depthCopies: 0,
    drawCalls: 0,
    drawIndexedCalls: 0,
    configuredCount: 0,
    writeTextureCalls: 0,
    bindGroupCreations: 0,
    dynamicBindGroupCalls: 0,
    pipelineBindCalls: 0,
    encoderCreations: 0,
  };

  const makeTexture = (width: number, height: number, tracked: boolean): GpuTextureLike => {
    const tex: GpuTextureLike = {
      width,
      height,
      createView: () => ({}),
      destroy: () => {
        if (tracked) spy.liveTextures.delete(tex);
      },
    };
    if (tracked) spy.liveTextures.add(tex);
    return tex;
  };

  const swapChainTex = makeTexture(800, 600, false);

  const device: GpuDeviceLike = {
    limits: {
      maxTextureDimension2D: 8192,
      maxColorAttachments: 8,
      maxVertexBuffers: 8,
      minUniformBufferOffsetAlignment: 256,
    },
    queue: {
      writeBuffer: () => {},
      writeTexture: () => {
        spy.writeTextureCalls++;
      },
      submit: (cmds) => {
        spy.submittedCmdBuffers += cmds.length;
      },
    },
    createBuffer: (desc) => {
      const buf: GpuBufferLike = {
        size: desc.size,
        destroy: () => {
          spy.liveBuffers.delete(buf);
        },
      };
      spy.liveBuffers.add(buf);
      return buf;
    },
    createTexture: (desc) => makeTexture(desc.size.width, desc.size.height, true),
    createShaderModule: (desc) => {
      spy.shaderModules.push(desc.label ?? 'unnamed');
      return { label: desc.label };
    },
    createSampler: () => ({}),
    createRenderPipeline: (desc) => {
      spy.lines.push(
        desc.primitive.topology +
          ' ' +
          desc.fragment?.targets[0]?.format +
          ' ' +
          desc.depthStencil?.depthCompare,
      );
      return { getBindGroupLayout: () => ({}) };
    },
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createBindGroup: () => {
      spy.bindGroupCreations++;
      return {};
    },
    createCommandEncoder: () => {
      spy.encoderCreations++;
      return {
        copyTextureToTexture: () => {
          spy.depthCopies++;
        },
        beginRenderPass: () => ({
          setPipeline: () => {
            spy.pipelineBindCalls++;
            spy.lines.push('pipeline');
          },
          setBindGroup: (_index, _group, dynamicOffsets) => {
            if (dynamicOffsets && dynamicOffsets.length > 0) spy.dynamicBindGroupCalls++;
            spy.lines.push('group');
          },
          setViewport: () => {},
          setVertexBuffer: () => {},
          setIndexBuffer: () => {},
          draw: () => {
            spy.drawCalls++;
          },
          drawIndexed: () => {
            spy.drawIndexedCalls++;
          },
          end: () => {},
        }),
        finish: () => ({}),
      };
    },
    destroy: () => {},
  };

  const context: GpuCanvasContextLike = {
    configure: () => {
      spy.configuredCount++;
    },
    getCurrentTexture: () => swapChainTex,
  };

  return { device, context, spy };
}
