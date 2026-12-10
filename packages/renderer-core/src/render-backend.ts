import { type CapabilityRegistry, type ViewportMetrics, createModuleToken } from '@ure/core';
import type { ClipSpaceDepth, ColorLike, Frustum, Matrix3, Matrix4, Vec3Like } from '@ure/math';
import type {
  DebugLinesBatch,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  InstancedBillboardBatch,
  MeshHandle,
  PostProcessConfig,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
} from './handles';
import type { DirectionalLightData, RenderEnvironment, SkyConfig } from './lighting';
import type { Material } from './material';
import type { ClearOptions, RenderPipelineState } from './pipeline-state';
import type { SsrConfig } from './ssr-config';
import type { UnderwaterConfig } from './water-params';

/**
 * Structural camera view contract (matches `@ure/camera` `CameraViewSnapshot` without coupling).
 */
export interface RenderCameraView {
  readonly viewMatrix: Matrix4;
  readonly projectionMatrix: Matrix4;
  readonly viewProjectionMatrix: Matrix4;
  readonly frustum: Frustum;
  readonly worldPosition: Vec3Like;
  readonly near: number;
  readonly far: number;
}

export interface DrawShadowCasterCommand {
  readonly mesh: MeshHandle;
  readonly primitiveIndex: number;
  readonly modelMatrix: Matrix4;
  readonly lightViewProjection: Matrix4;
  /** Optional contiguous column-major skinning matrices (`jointCount * 16` floats). */
  readonly jointMatrices?: Float32Array | null | undefined;
  /** When `true`, executes depth-only vertex/skinning pass with color writes masked off. */
  readonly depthOnly?: boolean | undefined;
  /** Optional read-only background color (+ optional depth) framebuffer snapshot for optical refraction. */
  readonly sceneColorCopy?: FramebufferHandle | null | undefined;
  /** `true` when `sceneColorCopy` contains a valid sampleable depth texture matching the active target. */
  readonly hasSceneDepthCopy?: boolean | undefined;
  /** Optional read-only scene framebuffer whose depth texture occludes distortion proxy geometry. */
  readonly sceneDepthSource?: FramebufferHandle | null | undefined;
  readonly viewportPhysicalWidth?: number | undefined;
  readonly viewportPhysicalHeight?: number | undefined;
}

export interface PostProcessDistortionInput {
  readonly target: FramebufferHandle;
  readonly ringColor: ColorLike;
  readonly ringIntensity: number;
  readonly chromatic: number;
}

export interface PostProcessUnderwaterInput {
  readonly config: UnderwaterConfig;
  readonly camera: RenderCameraView;
  readonly sun: DirectionalLightData;
  readonly sky: SkyConfig;
}

export interface PostProcessSsrInput {
  readonly config: SsrConfig;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
}

export interface FramebufferCopyOptions {
  readonly color?: boolean | undefined;
  readonly depth?: boolean | undefined;
}

export interface DrawPrimitiveCommand {
  readonly mesh: MeshHandle;
  readonly primitiveIndex: number;
  readonly material: Material;
  readonly modelMatrix: Matrix4;
  readonly normalMatrix: Matrix3;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  /** `true` when rendering directly to screen (no post-process pass); `false` for linear FBO target. */
  readonly applyOutputEncoding: boolean;
  /** Optional contiguous column-major skinning matrices (`jointCount * 16` floats). */
  readonly jointMatrices?: Float32Array | null | undefined;
  /** When `true`, executes depth-only vertex/skinning pass with color writes masked off. */
  readonly depthOnly?: boolean | undefined;
  /** Optional read-only background color (+ optional depth) framebuffer snapshot for optical refraction. */
  readonly sceneColorCopy?: FramebufferHandle | null | undefined;
  /** `true` when `sceneColorCopy` contains a valid sampleable depth texture matching the active target. */
  readonly hasSceneDepthCopy?: boolean | undefined;
  /** Optional read-only scene framebuffer whose depth texture occludes distortion proxy geometry. */
  readonly sceneDepthSource?: FramebufferHandle | null | undefined;
  readonly viewportPhysicalWidth?: number | undefined;
  readonly viewportPhysicalHeight?: number | undefined;
}

export interface DrawSkyCommand {
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly applyOutputEncoding: boolean;
}

export interface DrawInstancedBillboardsCommand {
  readonly batch: InstancedBillboardBatch;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly applyOutputEncoding: boolean;
  /** Optional read-only scene depth snapshot enabling soft particle terrain/obstacle intersection fade (ADR-0016). */
  readonly sceneDepthCopy?: FramebufferHandle | null | undefined;
  readonly viewportPhysicalWidth?: number | undefined;
  readonly viewportPhysicalHeight?: number | undefined;
}

export interface DrawDebugLinesCommand {
  readonly batch: DebugLinesBatch;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly applyOutputEncoding: boolean;
}

export interface FrameRenderStats {
  drawCalls: number;
  shadowDrawCalls: number;
  triangles: number;
  vertices: number;
  submittedObjects: number;
  culledObjects: number;
  opaqueCalls: number;
  waterCalls: number;
  refractionCalls: number;
  distortionCalls: number;
  transparentCalls: number;
  instancedBillboardCalls: number;
  instancedBillboards: number;
  shadowResolution: number;
  skyRendered: boolean;
  postProcessActive: boolean;
  gpuMeshes: number;
  gpuTextures: number;
  gpuFramebuffers: number;
  geometryMemoryBytes: number;
  textureMemoryBytes: number;
  renderSubmitTimeMs: number;
}

export function createEmptyFrameStats(): FrameRenderStats {
  return {
    drawCalls: 0,
    shadowDrawCalls: 0,
    triangles: 0,
    vertices: 0,
    submittedObjects: 0,
    culledObjects: 0,
    opaqueCalls: 0,
    waterCalls: 0,
    refractionCalls: 0,
    distortionCalls: 0,
    transparentCalls: 0,
    instancedBillboardCalls: 0,
    instancedBillboards: 0,
    shadowResolution: 0,
    skyRendered: false,
    postProcessActive: false,
    gpuMeshes: 0,
    gpuTextures: 0,
    gpuFramebuffers: 0,
    geometryMemoryBytes: 0,
    textureMemoryBytes: 0,
    renderSubmitTimeMs: 0,
  };
}

export function resetPerFrameStats(stats: FrameRenderStats): void {
  stats.drawCalls = 0;
  stats.shadowDrawCalls = 0;
  stats.triangles = 0;
  stats.vertices = 0;
  stats.opaqueCalls = 0;
  stats.waterCalls = 0;
  stats.refractionCalls = 0;
  stats.distortionCalls = 0;
  stats.transparentCalls = 0;
  stats.instancedBillboardCalls = 0;
  stats.instancedBillboards = 0;
  stats.submittedObjects = 0;
  stats.culledObjects = 0;
  stats.shadowResolution = 0;
  stats.skyRendered = false;
  stats.postProcessActive = false;
}

/**
 * Backend-agnostic GPU rendering contract implemented by `@ure/renderer-webgl2` (M1/M2),
 * `MockRenderBackend` (headless testing), and future `@ure/renderer-webgpu` (M7).
 */
export interface IRenderBackend {
  readonly backendId: string;
  readonly clipDepth: ClipSpaceDepth;
  readonly isContextLost: boolean;

  initialize(capabilities: CapabilityRegistry): void;
  resize(physicalWidth: number, physicalHeight: number): void;

  createMesh(desc: GpuMeshDesc): MeshHandle;
  destroyMesh(handle: MeshHandle): void;

  createTexture(desc: TextureDesc): TextureHandle;
  updateTexture(handle: TextureHandle, data: Uint8Array): void;
  destroyTexture(handle: TextureHandle): void;

  createFramebuffer(desc: FramebufferDesc): FramebufferHandle;
  copyFramebuffer(
    source: FramebufferHandle | null,
    destination: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ): void;
  destroyFramebuffer(handle: FramebufferHandle): void;

  createShadowMap(id: string, resolution: number): ShadowMapHandle;
  destroyShadowMap(handle: ShadowMapHandle): void;

  beginShadowPass(shadowMap: ShadowMapHandle): void;
  drawShadowCaster(command: DrawShadowCasterCommand): void;
  endShadowPass(): void;

  beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void;
  bindFramebuffer(target: FramebufferHandle | null): void;
  clearTarget(clear: ClearOptions): void;
  setPipelineState(state: RenderPipelineState): void;
  drawMeshPrimitive(command: DrawPrimitiveCommand): void;
  drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void;
  drawDebugLines(command: DrawDebugLinesCommand): void;
  renderSky(command: DrawSkyCommand): void;
  renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    ssr?: PostProcessSsrInput | null,
  ): void;
  endFrame(): void;

  onContextLost(listener: () => void): () => void;
  onContextRestored(listener: () => void): () => void;

  dispose(): void;
}

/** Strongly-typed DI token allowing zero-edit swapping between WebGL2, WebGPU, and Mock backends. */
export const RENDER_BACKEND_TOKEN = createModuleToken<IRenderBackend>(
  'ure.renderer.backend',
  'Active low-level graphics backend implementation',
);
