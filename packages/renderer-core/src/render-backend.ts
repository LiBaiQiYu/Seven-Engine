import { type CapabilityRegistry, type ViewportMetrics, createModuleToken } from '@ure/core';
import type { ClipSpaceDepth, ColorLike, Frustum, Matrix3, Matrix4, Vec3Like } from '@ure/math';
import type { CsmFrameData, ShadowViewportRect } from './csm';
import type { PreparedDecalInstance } from './decal';
import type { LocalShadowFrameData } from './local-shadows';
export {
  type FrameRenderStats,
  type PassProfileEntry,
  createEmptyFrameStats,
  resetPerFrameStats,
} from './frame-stats';
import type {
  CubemapDesc,
  CubemapHandle,
  DebugLinesBatch,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  InstancedBillboardBatch,
  MeshHandle,
  PostProcessConfig,
  PostProcessOverlayInput,
  RibbonBatch,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
} from './handles';
import type { InstancedMeshBatch } from './instanced-mesh';
import type { DirectionalLightData, RenderEnvironment, SkyConfig } from './lighting';
import type { Material } from './material';
import type { ClearOptions, RenderPipelineState } from './pipeline-state';
import type { FrameCaptureOptions, FrameCaptureResult } from './capture-types';
import type { BackendPrewarmPlan, PrewarmResult } from './prewarm-types';
import type { SsrConfig } from './ssr-config';
import type { TaaConfig } from './taa-config';
import type { VolumetricFogConfig } from './volumetric-config';
import type { UnderwaterConfig } from './water-params';
import type { Texture3DDesc, Texture3DHandle } from './texture3d-types';
import type { SurfaceStrandBatch } from './surface-strands';
import type { GrassBatch } from './wind-grass';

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
  /** Optional material & environment enabling wind-synchronized foliage shadow displacement (ADR-0023). */
  readonly material?: Material | undefined;
  readonly environment?: RenderEnvironment | undefined;
  /** When `true`, executes depth-only vertex/skinning pass with color writes masked off. */
  readonly depthOnly?: boolean | undefined;
  /** Optional read-only background color (+ optional depth) framebuffer snapshot for optical refraction. */
  readonly sceneColorCopy?: FramebufferHandle | null | undefined;
  /** `true` when `sceneColorCopy` contains a valid sampleable depth texture matching the active target. */
  readonly hasSceneDepthCopy?: boolean | undefined;
  /** Optional read-only scene framebuffer whose depth texture occludes distortion proxy geometry. */
  readonly sceneDepthSource?: FramebufferHandle | null | undefined;
  /** Maximum available mip level on `sceneColorCopy` when `SceneColorPyramid` is active (`0` = single mip). */
  readonly sceneColorPyramidMaxMip?: number | undefined;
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

export interface PostProcessVolumetricInput {
  readonly config: VolumetricFogConfig;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm: CsmFrameData | null;
  readonly contactShadowsEnabled: boolean;
  readonly contactShadowLength: number;
  readonly contactShadowIntensity: number;
  /** Maximum camera depth distance for contact shadows in world units (default `42`, ADR-0100). */
  readonly contactShadowMaxDistance?: number | undefined;
  /** Base contact shadow thickness tolerance in world units (default `0.14`, ADR-0100). */
  readonly contactShadowThickness?: number | undefined;
}

export interface PostProcessTaaInput {
  readonly config: TaaConfig;
  readonly unjitteredCamera: RenderCameraView;
  readonly jitterNdcX: number;
  readonly jitterNdcY: number;
  readonly frameIndex: number;
  /** Previous frame unjittered view-projection matrix for camera motion blur (ADR-0129). */
  readonly previousViewProjectionMatrix?: Matrix4 | undefined;
  /** Whether a prior frame camera exists (false suppresses first-frame motion blur). */
  readonly hasPreviousCamera?: boolean | undefined;
}

export interface DrawDecalsCommand {
  readonly decals: readonly PreparedDecalInstance[];
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly sceneDepthCopy: FramebufferHandle;
  readonly viewportPhysicalWidth: number;
  readonly viewportPhysicalHeight: number;
  readonly applyOutputEncoding: boolean;
}

export interface FramebufferCopyOptions {
  readonly color?: boolean | undefined;
  readonly depth?: boolean | undefined;
  /** When `true`, builds a mipmap chain (`SceneColorPyramid`) on the destination color attachment (ADR-0019). */
  readonly generateMipmaps?: boolean | undefined;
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
  /** Optional multi-cascade CSM atlas data when `environment.shadows.technique === 'csm'` (ADR-0020). */
  readonly csm?: CsmFrameData | null | undefined;
  /** Optional shared 4×4 square depth atlas for shadowed spot/point lights (ADR-0124). */
  readonly localShadowMap?: ShadowMapHandle | null | undefined;
  readonly localShadows?: LocalShadowFrameData | null | undefined;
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
  /** Maximum available mip level on `sceneColorCopy` when `SceneColorPyramid` is active (`0` = single mip). */
  readonly sceneColorPyramidMaxMip?: number | undefined;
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

export interface DrawRibbonsCommand {
  readonly batch: RibbonBatch;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly applyOutputEncoding: boolean;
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

export interface DrawInstancedGrassCommand {
  readonly batch: GrassBatch;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm: CsmFrameData | null;
  readonly applyOutputEncoding: boolean;
}

export interface DrawSurfaceStrandsCommand {
  readonly batch: SurfaceStrandBatch;
  readonly activeCount: number;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly viewportPhysicalHeight: number;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm?: CsmFrameData | null | undefined;
  readonly applyOutputEncoding: boolean;
}

export interface DrawInstancedMeshCommand {
  readonly batch: InstancedMeshBatch;
  readonly camera: RenderCameraView;
  readonly environment: RenderEnvironment;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm?: CsmFrameData | null | undefined;
  readonly applyOutputEncoding: boolean;
}

export interface DrawInstancedShadowCommand {
  readonly batch: InstancedMeshBatch;
  readonly lightViewProjection: Matrix4;
  readonly environment: RenderEnvironment;
}

type VertexWriter<Result> = (
  handle: MeshHandle,
  primitiveIndex: number,
  vertexData: Float32Array,
) => Result;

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
  /** Synchronously consume the prefix. Return false on rejection. Legacy void implies acceptance. */
  updateMeshVertices?: VertexWriter<boolean> | VertexWriter<void>;
  destroyMesh(handle: MeshHandle): void;

  createTexture(desc: TextureDesc): TextureHandle;
  updateTexture(handle: TextureHandle, data: Uint8Array): void;
  destroyTexture(handle: TextureHandle): void;
  createCubemap?(desc: CubemapDesc): CubemapHandle;
  destroyCubemap?(handle: CubemapHandle): void;
  createTexture3D?(desc: Texture3DDesc): Texture3DHandle;
  updateTexture3D?(handle: Texture3DHandle, data: Uint8Array): void;
  destroyTexture3D?(handle: Texture3DHandle): void;

  createFramebuffer(desc: FramebufferDesc): FramebufferHandle;
  copyFramebuffer(
    source: FramebufferHandle | null,
    destination: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ): void;
  destroyFramebuffer(handle: FramebufferHandle): void;

  createShadowMap(id: string, resolution: number): ShadowMapHandle;
  destroyShadowMap(handle: ShadowMapHandle): void;

  beginShadowPass(shadowMap: ShadowMapHandle, viewportRect?: ShadowViewportRect): void;
  drawShadowCaster(command: DrawShadowCasterCommand): void;
  /** Optional GPU-instanced shadow caster batch draw (ADR-0026). */
  drawInstancedShadowCasters?(command: DrawInstancedShadowCommand): void;
  endShadowPass(): void;

  beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void;
  bindFramebuffer(target: FramebufferHandle | null): void;
  clearTarget(clear: ClearOptions): void;
  setPipelineState(state: RenderPipelineState): void;
  drawMeshPrimitive(command: DrawPrimitiveCommand): void;
  drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void;
  /** Optional camera-facing HDR ribbon/trail strip renderer (ADR-0024). */
  drawRibbons?(command: DrawRibbonsCommand): void;
  drawDebugLines(command: DrawDebugLinesCommand): void;
  /** Optional depth-projected box decal renderer (ADR-0020). */
  drawDecals?(command: DrawDecalsCommand): void;
  /** Optional GPU-instanced interactive grass meadow renderer (ADR-0023). */
  drawInstancedGrass?(command: DrawInstancedGrassCommand): void;
  /** Optional GPU-instanced view-aligned surface strands / micro-cards renderer (ADR-0133). */
  drawSurfaceStrands?(command: DrawSurfaceStrandsCommand): void;
  /** Optional generic GPU-instanced 3D mesh batch renderer (ADR-0026). */
  drawInstancedMesh?(command: DrawInstancedMeshCommand): void;
  renderSky(command: DrawSkyCommand): void;
  renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    ssr?: PostProcessSsrInput | null,
    volumetric?: PostProcessVolumetricInput | null,
    taa?: PostProcessTaaInput | null,
    overlay?: PostProcessOverlayInput | null,
  ): void;
  endFrame(): void;
  /** Optional async pipeline prewarm hook eliminating first-draw stalls (ADR-0110). */
  prewarmPipelines?(plan: BackendPrewarmPlan): Promise<PrewarmResult>;
  /** Optional cross-backend top-down RGBA8 frame or offscreen target readback (ADR-0117). */
  captureFrame?(options?: FrameCaptureOptions): Promise<FrameCaptureResult | null>;
  beginPassTimer?(passName: string): void;
  endPassTimer?(passName: string): void;
  getGpuPassTimings?(): ReadonlyMap<string, number> | null;
  getLastGpuFrameTimeMs?(): number | null;
  getRenderTargetSwitchCount?(): number;

  onContextLost(listener: () => void): () => void;
  onContextRestored(listener: () => void): () => void;

  dispose(): void;
}

/** Strongly-typed DI token allowing zero-edit swapping between WebGL2, WebGPU, and Mock backends. */
export const RENDER_BACKEND_TOKEN = createModuleToken<IRenderBackend>(
  'ure.renderer.backend',
  'Active low-level graphics backend implementation',
);
