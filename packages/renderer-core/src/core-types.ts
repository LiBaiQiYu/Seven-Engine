import type {
  CapabilityRegistry,
  QualityProfile,
  QualityTier,
  ViewportInput,
  ViewportMetrics,
} from '@ure/core';
import {
  type AABB,
  type ClipSpaceDepth,
  type Matrix3,
  Matrix4,
  type Vec3Like,
  Vector3,
} from '@ure/math';
import type { CoreMaterial } from './core-material';
import type {
  GraphicsAbortSignal,
  GraphicsBackendAttempt,
  GraphicsStatusEvent,
} from './graphics-types';
import type {
  CubemapDesc,
  CubemapHandle,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  MeshHandle,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
  ToneMappingMode,
} from './handles';
import type { ClearOptions, RenderPipelineState } from './pipeline-state';
import type { RenderCameraView } from './render-backend';

export {
  CoreMaterial,
  type CoreMaterialOptions,
  type CoreShadingModel,
  coreMaterialToMaterialOptions,
} from './core-material';

export interface CorePostProcessConfig {
  enabled: boolean;
  toneMapping: ToneMappingMode;
  exposure: number;
  gamma: number;
  /** Optional offscreen HDR scene target MSAA sample count (`1` default, `4` for hardware AA, ADR-0102). */
  msaaSamples?: 1 | 4 | undefined;
}

export interface CoreShadowConfig {
  enabled: boolean;
  resolution: number;
  near: number;
  far: number;
  orthoExtent: number;
  bias: number;
  normalBias: number;
  pcfEnabled: boolean;
  readonly target: Vector3;
}

export interface CoreEnvironment {
  readonly clearColor: { r: number; g: number; b: number; a: number };
  readonly ambient: {
    readonly skyColor: { r: number; g: number; b: number; a: number };
    readonly groundColor: { r: number; g: number; b: number; a: number };
    intensity: number;
    iblIntensity: number;
    envMap?: CubemapHandle | null | undefined;
    brdfLut?: TextureHandle | null | undefined;
    envRotation?: number | undefined;
    irradianceSh?: Float32Array | null | undefined;
    multiScatterEnabled?: boolean | undefined;
  };
  readonly sun: {
    readonly direction: { x: number; y: number; z: number };
    readonly color: { r: number; g: number; b: number; a: number };
    intensity: number;
    castShadow: boolean;
  };
  readonly shadows: CoreShadowConfig;
  readonly postProcess: CorePostProcessConfig;
}

export function createCoreEnvironment(): CoreEnvironment {
  return {
    clearColor: { r: 0.05, g: 0.07, b: 0.11, a: 1 },
    ambient: {
      skyColor: { r: 0.58, g: 0.72, b: 0.94, a: 1 },
      groundColor: { r: 0.24, g: 0.21, b: 0.18, a: 1 },
      intensity: 0.35,
      iblIntensity: 0,
    },
    sun: {
      direction: { x: 0.52, y: 0.78, z: 0.35 },
      color: { r: 1, g: 0.96, b: 0.88, a: 1 },
      intensity: 2.2,
      castShadow: true,
    },
    shadows: {
      enabled: false,
      resolution: 1024,
      near: 0.5,
      far: 45,
      orthoExtent: 12,
      bias: 0.0008,
      normalBias: 0.02,
      pcfEnabled: true,
      target: new Vector3(0, 0, 0),
    },
    postProcess: { enabled: false, toneMapping: 'aces', exposure: 1, gamma: 2.2, msaaSamples: 1 },
  };
}

const _lightDir = new Vector3();
const _lightPos = new Vector3();
const _lightUp = new Vector3();
const _lightView = new Matrix4();
const _lightProj = new Matrix4();

/** Compute single-map directional light orthographic view-projection matrix with texel snapping. */
export function computeCoreShadowMatrix(
  sunDirection: Vec3Like,
  shadows: CoreShadowConfig,
  out: Matrix4,
  clipDepth: ClipSpaceDepth = 'minus-one-to-one',
): Matrix4 {
  _lightDir.set(sunDirection.x, sunDirection.y, sunDirection.z).normalize();
  const dist = (shadows.far - shadows.near) * 0.5 + shadows.near;
  _lightPos.copy(shadows.target).addScaledVector(_lightDir, dist);
  if (Math.abs(_lightDir.y) > 0.98) _lightUp.set(0, 0, 1);
  else _lightUp.set(0, 1, 0);
  _lightView.lookAt(_lightPos, shadows.target, _lightUp);
  const ext = shadows.orthoExtent;
  _lightProj.orthographic(-ext, ext, -ext, ext, shadows.near, shadows.far, clipDepth);
  out.multiplyMatrices(_lightProj, _lightView);
  if (shadows.resolution > 0) {
    const halfRes = shadows.resolution * 0.5;
    const e = out.elements;
    const sx = (e[12] ?? 0) * halfRes;
    const sy = (e[13] ?? 0) * halfRes;
    e[12] = (e[12] ?? 0) + (Math.round(sx) - sx) / halfRes;
    e[13] = (e[13] ?? 0) + (Math.round(sy) - sy) / halfRes;
  }
  return out;
}

export interface CoreRenderItem {
  readonly mesh: MeshHandle;
  readonly material: CoreMaterial;
  readonly worldMatrix: Matrix4;
  readonly localBounds?: AABB | undefined;
  readonly visible?: boolean | undefined;
}

export interface CoreDrawShadowCommand {
  readonly mesh: MeshHandle;
  readonly primitiveIndex: number;
  readonly modelMatrix: Matrix4;
  readonly lightViewProjection: Matrix4;
}

export interface CoreDrawPrimitiveCommand {
  readonly mesh: MeshHandle;
  readonly primitiveIndex: number;
  readonly material: CoreMaterial;
  readonly modelMatrix: Matrix4;
  readonly normalMatrix: Matrix3;
  readonly camera: RenderCameraView;
  readonly environment: CoreEnvironment;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly applyOutputEncoding: boolean;
}

export interface CoreFrameStats {
  drawCalls: number;
  shadowDrawCalls: number;
  triangles: number;
  vertices: number;
  submittedObjects: number;
  culledObjects: number;
  postProcessActive: boolean;
  gpuMeshes: number;
  gpuTextures: number;
  activeRenderTargets: number;
  compiledPrograms: number;
  renderSubmitTimeMs: number;
}

export function createEmptyCoreFrameStats(): CoreFrameStats {
  return {
    drawCalls: 0,
    shadowDrawCalls: 0,
    triangles: 0,
    vertices: 0,
    submittedObjects: 0,
    culledObjects: 0,
    postProcessActive: false,
    gpuMeshes: 0,
    gpuTextures: 0,
    activeRenderTargets: 0,
    compiledPrograms: 0,
    renderSubmitTimeMs: 0,
  };
}

/** Minimal backend contract implemented by `WebGL2CoreBackend` and `WebGPUCoreBackend` (ADR-0091). */
export interface ICoreRenderBackend {
  readonly backendId: string;
  readonly clipDepth: ClipSpaceDepth;
  readonly isContextLost: boolean;
  initialize(capabilities: CapabilityRegistry): void;
  resize(physicalWidth: number, physicalHeight: number): void;
  createMesh(desc: GpuMeshDesc): MeshHandle;
  updateMeshVertices?:
    | ((handle: MeshHandle, primitiveIndex: number, vertexData: Float32Array) => boolean)
    | ((handle: MeshHandle, primitiveIndex: number, vertexData: Float32Array) => void);
  destroyMesh(handle: MeshHandle): void;
  createTexture(desc: TextureDesc): TextureHandle;
  updateTexture(handle: TextureHandle, data: Uint8Array): void;
  destroyTexture(handle: TextureHandle): void;
  createCubemap?(desc: CubemapDesc): CubemapHandle;
  destroyCubemap?(handle: CubemapHandle): void;
  createFramebuffer(desc: FramebufferDesc): FramebufferHandle;
  destroyFramebuffer(handle: FramebufferHandle): void;
  createShadowMap(id: string, resolution: number): ShadowMapHandle;
  destroyShadowMap(handle: ShadowMapHandle): void;
  beginShadowPass(shadowMap: ShadowMapHandle): void;
  drawShadowCaster(command: CoreDrawShadowCommand): void;
  endShadowPass(): void;
  beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void;
  bindFramebuffer(target: FramebufferHandle | null): void;
  setPipelineState(state: RenderPipelineState): void;
  drawMeshPrimitive(command: CoreDrawPrimitiveCommand): void;
  renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: CorePostProcessConfig,
  ): void;
  endFrame(): void;
  getCompiledProgramCount?(): number;
  onContextLost(listener: () => void): () => void;
  onContextRestored(listener: () => void): () => void;
  dispose(): void;
}

export interface CoreBackendAdapter {
  readonly backend: ICoreRenderBackend;
  readonly deviceInfo?: string | undefined;
  getDeviceInfo?(): string;
  resizeSurface?(physicalWidth: number, physicalHeight: number): void;
  recover?(): Promise<void>;
  validate?(draw: () => void): Promise<void>;
  dispose(): void;
}

export interface CoreBackendCandidate {
  readonly id: string;
  create(signal?: GraphicsAbortSignal): CoreBackendAdapter | Promise<CoreBackendAdapter>;
}

export interface CoreFrameInput {
  readonly camera: RenderCameraView;
  readonly items: readonly CoreRenderItem[];
  readonly viewport?: ViewportInput | ViewportMetrics | undefined;
  readonly clear?: ClearOptions | undefined;
}

export interface CreateCoreGraphicsSessionOptions {
  readonly backend?: ICoreRenderBackend | CoreBackendAdapter | undefined;
  readonly backends?: readonly CoreBackendCandidate[] | undefined;
  readonly viewport?: ViewportInput | undefined;
  /**
   * Quality tier/profile controlling viewport DPR/render-scale bounds and, when `environment` is
   * omitted, the default environment's shadow resolution. An explicit `environment` is authoritative.
   */
  readonly quality?: QualityTier | QualityProfile | undefined;
  /** Optional initial Core environment used as-is (default created by `CoreRenderer`). */
  readonly environment?: CoreEnvironment | undefined;
  readonly autoRecover?: boolean | undefined;
  readonly signal?: GraphicsAbortSignal | undefined;
  readonly onStatusChange?: ((event: GraphicsStatusEvent) => void) | undefined;
}

export type CoreBackendAttempt = GraphicsBackendAttempt;
