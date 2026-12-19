import type { CapabilityRegistry } from '@ure/core';
import type { IRenderBackend } from '@ure/renderer-core';
import { BillboardPass } from './billboard-pass';
import { DebugLines } from './debug-lines';
import {
  GPU_TEXTURE_USAGE,
  type GpuCanvasContextLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
  type WebGpuPostSceneHook,
} from './gpu-types';
import { MainFrame } from './main-frame';
import { MeshPass } from './mesh-pass';
import { PassTimer } from './pass-timer';
import { ShadowPass } from './shadow-pass';
import { SkyPass } from './sky-pass';
import { VertexStreams } from './vertex-streams';
import type { WebGpuFramebufferRecord, WebGpuResourceStore } from './webgpu-resources';
import { WGSL_DEBUG_LINE_SHADER, WGSL_PBR_SHADER, WGSL_SHADOW_DEPTH_SHADER } from './wgsl-shaders';

export interface WebGpuBackendSubsystems {
  readonly timer: PassTimer | null;
  readonly frame: MainFrame;
  readonly particles: BillboardPass;
  readonly sky: SkyPass;
  readonly lines: DebugLines;
  readonly streams: VertexStreams;
  readonly meshPass: MeshPass;
  readonly shadows: ShadowPass;
  readonly shaderModules: readonly GpuShaderModuleLike[];
}

/** Configure canvas context, register WebGPU capabilities, and build core pass objects. */
export function initWebGpuBackendSubsystems(
  device: GpuDeviceLike,
  context: GpuCanvasContextLike | null,
  format: string,
  backendId: string,
  clipDepth: IRenderBackend['clipDepth'],
  store: WebGpuResourceStore,
  capabilities?: CapabilityRegistry,
): WebGpuBackendSubsystems {
  context?.configure({
    device,
    format,
    usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    alphaMode: 'opaque',
  });
  const timer = PassTimer.create(device);
  capabilities?.registerBackend(backendId, {
    instancing: true,
    gpuTiming: timer !== null,
    maxTextureSize: device.limits.maxTextureDimension2D ?? 8192,
    maxColorAttachments: device.limits.maxColorAttachments ?? 8,
    maxVertexAttribs: device.limits.maxVertexAttributes ?? 16,
    shadingLanguage: 'wgsl',
    clipDepth,
  });
  const frame = new MainFrame(device, context, store, timer);
  const particles = new BillboardPass(device, store, frame);
  const lineShader = device.createShaderModule({
    label: 'ure.wgsl.debug-lines',
    code: WGSL_DEBUG_LINE_SHADER,
  });
  const sky = new SkyPass(device);
  const lines = new DebugLines(device, lineShader);
  const meshShader = device.createShaderModule({ label: 'ure.wgsl.pbr', code: WGSL_PBR_SHADER });
  const streams = new VertexStreams(device);
  const meshPass = new MeshPass(device, meshShader, store, streams);
  const shadowShader = device.createShaderModule({
    label: 'ure.wgsl.shadow',
    code: WGSL_SHADOW_DEPTH_SHADER,
  });
  const shadows = new ShadowPass(device, shadowShader, store, streams, timer);
  return {
    timer,
    frame,
    particles,
    sky,
    lines,
    streams,
    meshPass,
    shadows,
    shaderModules: [meshShader, shadowShader, lineShader],
  };
}

/** Execute optional GPU compute/custom overlay hook inside the active HDR scene render pass. */
export function invokePostSceneHook(
  hook: WebGpuPostSceneHook | null,
  pass: GpuRenderPassEncoderLike | null,
  source: WebGpuFramebufferRecord,
): boolean {
  if (!hook || !pass) return false;
  return hook(
    pass,
    'rgba16float',
    Boolean(source.depthView),
    source.sampleCount,
    Boolean(source.surfaceTexture),
  );
}
