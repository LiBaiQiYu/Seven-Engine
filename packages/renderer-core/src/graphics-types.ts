import type { QualityProfile, QualityTier, ViewportInput, ViewportMetrics } from '@ure/core';
import type { DecalDesc } from './decal';
import type { DebugLinesBatch, InstancedBillboardBatch, RibbonBatch } from './handles';
import type { InstancedMeshBatch } from './instanced-mesh';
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
}

export interface CreateGraphicsSessionOptions {
  /** Direct backend or adapter when no fallback chain is needed. */
  readonly backend?: IRenderBackend | GraphicsBackendAdapter | undefined;
  /** Ordered backend candidates tried until one initializes successfully. */
  readonly backends?: readonly GraphicsBackendCandidate[] | undefined;
  /** Initial logical viewport dimensions and DPR (defaults to `DEFAULT_VIEWPORT_INPUT`). */
  readonly viewport?: ViewportInput | undefined;
  /** Quality tier name or explicit profile (defaults to `QUALITY_PRESETS.quality`). */
  readonly quality?: QualityTier | QualityProfile | undefined;
  /** Optional initial render environment (default created by `ForwardRenderer`). */
  readonly environment?: RenderEnvironment | undefined;
  /** Automatically call `recover()` on context/device loss when supported (default: `true`). */
  readonly autoRecover?: boolean | undefined;
  /** Optional cancellation signal for asynchronous backend initialization (ADR-0074). */
  readonly signal?: GraphicsAbortSignal | undefined;
  /** Optional status listener registered before initialization completes. */
  readonly onStatusChange?: ((event: GraphicsStatusEvent) => void) | undefined;
}
