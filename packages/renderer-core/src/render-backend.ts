import { type CapabilityRegistry, type ViewportMetrics, createModuleToken } from '@ure/core';
import type { ClipSpaceDepth, Frustum, Matrix3, Matrix4, Vec3Like } from '@ure/math';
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
import type { RenderEnvironment } from './lighting';
import type { Material } from './material';
import type { ClearOptions, RenderPipelineState } from './pipeline-state';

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
  destroyTexture(handle: TextureHandle): void;

  createFramebuffer(desc: FramebufferDesc): FramebufferHandle;
  destroyFramebuffer(handle: FramebufferHandle): void;

  createShadowMap(id: string, resolution: number): ShadowMapHandle;
  destroyShadowMap(handle: ShadowMapHandle): void;

  beginShadowPass(shadowMap: ShadowMapHandle): void;
  drawShadowCaster(command: DrawShadowCasterCommand): void;
  endShadowPass(): void;

  beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void;
  bindFramebuffer(target: FramebufferHandle | null): void;
  setPipelineState(state: RenderPipelineState): void;
  drawMeshPrimitive(command: DrawPrimitiveCommand): void;
  drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void;
  drawDebugLines(command: DrawDebugLinesCommand): void;
  renderSky(command: DrawSkyCommand): void;
  renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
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
