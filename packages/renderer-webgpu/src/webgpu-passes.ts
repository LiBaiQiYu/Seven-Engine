import type { CapabilityRegistry } from '@ure/core';
import type { IRenderBackend } from '@ure/renderer-core';
import { BillboardPass } from './billboard-pass';
import { DebugLines } from './debug-lines';
import { FrameEncoder } from './frame-encoder';
import {
  GPU_TEXTURE_USAGE,
  type GpuCanvasContextLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
  type WebGpuPostSceneHook,
} from './gpu-types';
import { MainFrame } from './main-frame';
import { WebGpuPipelineLayouts } from './mesh-layouts';
import { MeshPass } from './mesh-pass';
import { PassTimer } from './pass-timer';
import { PostPass } from './post-pass';
import { ShadowPass } from './shadow-pass';
import { SkyPass } from './sky-pass';
import { SurfaceStrandPass } from './surface-strand-pass';
import { VertexStreams } from './vertex-streams';
import type { WebGpuFramebufferRecord, WebGpuResourceStore } from './webgpu-resources';
import { WGSL_DEBUG_LINE_SHADER, WGSL_PBR_SHADER, WGSL_SHADOW_DEPTH_SHADER } from './wgsl-shaders';

export interface WebGpuBackendSubsystems {
  readonly timer: PassTimer | null;
  readonly frameEncoder: FrameEncoder;
  readonly layouts: WebGpuPipelineLayouts;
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
    usage:
      GPU_TEXTURE_USAGE.RENDER_ATTACHMENT |
      GPU_TEXTURE_USAGE.TEXTURE_BINDING |
      GPU_TEXTURE_USAGE.COPY_SRC,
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
  const frameEncoder = new FrameEncoder(device, timer);
  const layouts = new WebGpuPipelineLayouts(device);
  const frame = new MainFrame(device, context, store, timer, frameEncoder);
  const particles = new BillboardPass(device, store, frame);
  const lineShader = device.createShaderModule({
    label: 'ure.wgsl.debug-lines',
    code: WGSL_DEBUG_LINE_SHADER,
  });
  const sky = new SkyPass(device);
  const lines = new DebugLines(device, lineShader);
  const meshShader = device.createShaderModule({ label: 'ure.wgsl.pbr', code: WGSL_PBR_SHADER });
  const streams = new VertexStreams(device, layouts);
  const meshPass = new MeshPass(device, meshShader, store, streams, layouts);
  frame.onPassReset = () => meshPass.resetPassState();
  const shadowShader = device.createShaderModule({
    label: 'ure.wgsl.shadow',
    code: WGSL_SHADOW_DEPTH_SHADER,
  });
  const shadows = new ShadowPass(
    device,
    shadowShader,
    store,
    streams,
    timer,
    frameEncoder,
    layouts,
  );
  return {
    timer,
    frameEncoder,
    layouts,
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

/** Lazily initialize a WebGPU `SurfaceStrandPass` aligned to the active target. */
export function ensureWebGpuSurfaceStrands(
  existing: SurfaceStrandPass | null,
  device: GpuDeviceLike,
  store: WebGpuResourceStore,
  boundFboId: string | null,
  swapchainFormat: string,
): SurfaceStrandPass {
  if (existing) return existing;
  const pass = new SurfaceStrandPass(device, store);
  const fbo = boundFboId ? store.framebuffers.get(boundFboId) : null;
  pass.begin(
    fbo ? 'rgba16float' : swapchainFormat,
    fbo ? Boolean(fbo.depthView) : Boolean(store.getBackbufferDepth()),
    Boolean(fbo?.surfaceView),
    true,
    fbo?.sampleCount ?? 1,
  );
  return pass;
}

/** Dispose all active backend subsystem instances safely. */
export function disposeSubsystems(parts: readonly ({ dispose(): void } | null)[]): void {
  for (const part of parts) part?.dispose();
}

/** Run the post-process chain onto the active swapchain texture view. */
export function runWebGpuPostProcess(
  post: PostPass,
  source: WebGpuFramebufferRecord,
  context: GpuCanvasContextLike,
  args: Parameters<IRenderBackend['renderPostProcess']>,
  sharedEncoder?: GpuCommandEncoderLike | null,
): number {
  const [, viewport, config, distortion, underwater, ssr, volumetric, taa, overlay] = args;
  return post.draw(
    source.colorTexture,
    context.getCurrentTexture().createView(),
    viewport.physicalWidth,
    viewport.physicalHeight,
    config,
    distortion,
    underwater,
    source.depthView,
    source.surfaceTexture,
    ssr,
    volumetric,
    taa,
    overlay,
    sharedEncoder,
  );
}

/** Update target format/depth/MRT/MSAA state across all active sub-passes. */
export function selectWebGpuTarget(
  parts: {
    readonly meshPass: MeshPass | null;
    readonly strands: SurfaceStrandPass | null;
    readonly sky: SkyPass | null;
    readonly lines: DebugLines | null;
    readonly particles: BillboardPass | null;
  },
  store: WebGpuResourceStore,
  swapchainFormat: string,
  target: WebGpuFramebufferRecord | null | undefined,
  reset: boolean,
): void {
  const format = target ? 'rgba16float' : swapchainFormat;
  const depth = target ? Boolean(target.depthView) : Boolean(store.getBackbufferDepth());
  const mrt = Boolean(target?.surfaceView);
  const s: 1 | 4 = target?.sampleCount ?? 1;
  parts.meshPass?.setTarget(format, depth, mrt, reset, s);
  parts.strands?.begin(format, depth, mrt, reset, s);
  parts.sky?.begin(format, depth, mrt, s);
  parts.lines?.begin(format, depth, mrt, reset, s);
  parts.particles?.begin(format, depth, mrt, reset, s);
}

/** End any active pass, submit the shared frame encoder once, reset rings, and trigger timestamp readback. */
export function submitWebGpuFrame(
  frame: MainFrame | null,
  frameEncoder: FrameEncoder | null,
  timer: PassTimer | null,
  streams: VertexStreams | null,
  shadows: ShadowPass | null,
  meshPass: MeshPass | null,
): void {
  const hadMain = frame?.finish(false) ?? false;
  let qCount = 0;
  const submitted =
    frameEncoder?.submit((raw) => {
      qCount = timer?.encodeResolve(raw) ?? 0;
    }) ?? false;
  if (hadMain || submitted) {
    streams?.endFrame();
    shadows?.endFrame();
    meshPass?.endFrame();
  }
  if (qCount > 0) timer?.beginReadback(qCount);
  else timer?.finish();
}

/** Dispose all fields owned by a `WebGpuBackendSubsystems` bundle plus optional lazy passes. */
export function disposeBackendBundle(
  subs: WebGpuBackendSubsystems | null,
  post: PostPass | null,
  strands: SurfaceStrandPass | null,
): void {
  subs?.frameEncoder.discard();
  disposeSubsystems([
    subs?.timer ?? null,
    post,
    subs?.sky ?? null,
    subs?.lines ?? null,
    subs?.streams ?? null,
    subs?.shadows ?? null,
    subs?.meshPass ?? null,
    strands,
    subs?.particles ?? null,
    subs?.frame ?? null,
    subs?.layouts ?? null,
  ]);
}

/** Run optional scene hook, resolve depth, end main pass, and execute post-processing onto swapchain. */
export function executeWebGpuPostProcess(
  existingPost: PostPass | null,
  device: GpuDeviceLike,
  context: GpuCanvasContextLike,
  format: string,
  store: WebGpuResourceStore,
  subs: WebGpuBackendSubsystems,
  hook: WebGpuPostSceneHook | null,
  args: Parameters<IRenderBackend['renderPostProcess']>,
): { readonly post: PostPass | null; readonly hooked: boolean; readonly switches: number } {
  const source = store.framebuffers.get(args[0].id);
  if (!source) return { post: existingPost, hooked: false, switches: 0 };
  const hooked = invokePostSceneHook(hook, subs.frame.pass, source);
  subs.frame.resolveDepth(source);
  subs.frame.endActivePass();
  const post = existingPost ?? new PostPass(device, format, store, subs.timer);
  const switches = runWebGpuPostProcess(post, source, context, args, subs.frameEncoder.encoder);
  return { post, hooked, switches };
}
