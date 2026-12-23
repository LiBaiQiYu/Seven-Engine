import type { QualityProfile, QualityTier, ViewportInput, ViewportMetrics } from '@ure/core';
import type { DecalDesc } from './decal';
import type { DebugLinesBatch, InstancedBillboardBatch, RibbonBatch } from './handles';
import type { EnvironmentBakeOptions, EnvironmentBakeResult } from './environment-bake';
import type { CubemapHandle, TextureHandle } from './handles';
import type { HdrEnvironmentSource } from './ibl-bake';
import type { InstancedMeshBatch } from './instanced-mesh';
import type { SurfaceStrandBatch } from './surface-strands';
import type { RenderEnvironment } from './lighting';
import type { ClearOptions } from './pipeline-state';
import type { IRenderBackend, RenderCameraView } from './render-backend';
import type { RenderSubmissionItem } from './render-queue';
import type { GrassBatch } from './wind-grass';

/** Minimal platform-agnostic subset of `AbortSignal` (matches DOM/Node `AbortSignal`). */
export interface GraphicsAbortSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
}

export type GraphicsSessionState = 'ready' | 'lost' | 'recovering' | 'failed' | 'disposed';

/** Platform-agnostic adapter wrapping a concrete `IRenderBackend` with surface, recovery, and disposal hooks. */
export interface GraphicsBackendAdapter {
  readonly backend: IRenderBackend;
  readonly deviceInfo?: string | undefined;
  getDeviceInfo?(): string;
  resizeSurface?(physicalWidth: number, physicalHeight: number): void;
  /**
   * Optional backend-native HDR environment baker. When omitted, `GraphicsSession.bakeEnvironment`
   * falls back to the CPU LKG baker in `@ure/renderer-core` (ADR-0106).
   */
  bakeEnvironment?(
    source: HdrEnvironmentSource,
    options?: EnvironmentBakeOptions,
  ): Promise<EnvironmentBakeResult>;
  recover?(): Promise<void>;
  validate?(draw: () => void): Promise<void>;
  dispose(): void;
}

/** Lazy backend candidate evaluated in order during `createGraphicsSession`. */
export interface GraphicsBackendCandidate {
  readonly id: string;
  create(signal?: GraphicsAbortSignal): GraphicsBackendAdapter | Promise<GraphicsBackendAdapter>;
}

/** Audit record for each backend candidate attempted during session creation. */
export interface GraphicsBackendAttempt {
  readonly id: string;
  readonly ok: boolean;
  readonly error?: string | undefined;
}

/** Lifecycle status notification emitted by `GraphicsSession`. */
export interface GraphicsStatusEvent {
  readonly state: GraphicsSessionState;
  readonly backendId: string;
  readonly deviceInfo: string;
  readonly error?: unknown;
}

/** Upper-level options for `GraphicsSession.enableAdaptiveResolution()`. */
export interface AdaptiveResolutionOptions {
  readonly minScale?: number | undefined;
  readonly maxScale?: number | undefined;
  readonly initialScale?: number | undefined;
  readonly targetFrameTimeMs?: number | undefined;
  readonly smoothing?: number | undefined;
  readonly stepSize?: number | undefined;
  readonly cooldownFrames?: number | undefined;
}

/** Bound HDR IBL resources produced by `GraphicsSession.bakeEnvironment`. */
export interface GraphicsBakedEnvironment {
  readonly id: string;
  readonly envMap: CubemapHandle;
  readonly brdfLut: TextureHandle;
  readonly irradianceSh: Float32Array;
  /** Implementation selected by the backend adapter (`'webgpu-compute'`, `'cpu-lkg'`, ...). */
  readonly backendUsed: string;
  readonly bakeMs: number;
}

/** Single-frame draw payload for `GraphicsSession.render`. */
export interface GraphicsFrameInput {
  readonly camera: RenderCameraView;
  readonly items: readonly RenderSubmissionItem[];
  readonly viewport?: ViewportInput | ViewportMetrics | undefined;
  readonly clear?: ClearOptions | undefined;
  readonly layerMask?: number | undefined;
  readonly billboardBatches?: readonly InstancedBillboardBatch[] | undefined;
  readonly debugLines?: DebugLinesBatch | null | undefined;
  readonly decals?: readonly DecalDesc[] | undefined;
  readonly grassBatches?: readonly GrassBatch[] | undefined;
  readonly ribbonBatches?: readonly RibbonBatch[] | undefined;
  readonly instancedMeshBatches?: readonly InstancedMeshBatch[] | undefined;
  readonly surfaceStrandBatches?: readonly SurfaceStrandBatch[] | undefined;
}

export interface CreateGraphicsSessionOptions {
  /** Direct backend or adapter when no fallback chain is needed. */
  readonly backend?: IRenderBackend | GraphicsBackendAdapter | undefined;
  /** Ordered backend candidates tried until one initializes successfully. */
  readonly backends?: readonly GraphicsBackendCandidate[] | undefined;
  /** Initial logical viewport dimensions and DPR (defaults to `DEFAULT_VIEWPORT_INPUT`). */
  readonly viewport?: ViewportInput | undefined;
  /**
   * Quality tier/profile controlling viewport DPR/render-scale bounds and, when `environment` is
   * omitted, the default environment's shadows/post/SSR fields. When an explicit `environment` is
   * supplied it is authoritative and is not overwritten by this profile at construction time;
   * call `GraphicsSession.setQuality()` to reapply quality-managed fields explicitly.
   */
  readonly quality?: QualityTier | QualityProfile | undefined;
  /** Optional initial render environment used as-is (default created by `ForwardRenderer`). */
  readonly environment?: RenderEnvironment | undefined;
  /**
   * Enable optional dynamic-resolution control driven by `GraphicsSession.sampleFrameTime(ms)`.
   * Defaults derive bounds/target from the active `QualityProfile` (ADR-0106).
   */
  readonly adaptiveResolution?: boolean | AdaptiveResolutionOptions | undefined;
  /** Automatically call `recover()` on context/device loss when supported (default: `true`). */
  readonly autoRecover?: boolean | undefined;
  /** Optional cancellation signal for asynchronous backend initialization (ADR-0074). */
  readonly signal?: GraphicsAbortSignal | undefined;
  /** Optional status listener registered before initialization completes. */
  readonly onStatusChange?: ((event: GraphicsStatusEvent) => void) | undefined;
}
