import type { MeshHandle } from './handles';
import type { RenderEnvironment } from './lighting';
import type { Material } from './material';

/** DOM-free AbortSignal shape compatible with native `AbortSignal` and headless mocks. */
export interface PrewarmAbortSignal {
  readonly aborted: boolean;
  addEventListener?(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: 'abort', listener: () => void): void;
}

/** Diagnostic outcome returned by `prewarm()` / `IRenderBackend.prewarmPipelines()`. */
export interface PrewarmResult {
  readonly compiledPipelines: number;
  readonly cachedPipelines: number;
  readonly failedPipelines: number;
  readonly elapsedMs: number;
  readonly asyncSupported: boolean;
  readonly cancelled: boolean;
}

export interface BackendPrewarmMeshEntry {
  readonly mesh: MeshHandle;
  readonly primitiveIndex?: number | undefined;
  readonly material: Material;
  readonly skinned: boolean;
  readonly instanced: boolean;
  readonly instancedEmissive: boolean;
  readonly castShadow: boolean;
}

export interface BackendPrewarmBillboardEntry {
  readonly ribbon: boolean;
  readonly blendMode: 'alpha' | 'additive' | 'premultiplied';
  readonly shadingMode: 'standard' | 'fire' | 'smoke' | 'spark' | 'frost' | 'electric';
  readonly stretched: boolean;
  readonly aligned: boolean;
  readonly softParticles: boolean;
  readonly halfRes?: boolean | undefined;
  readonly depthWrite?: boolean | undefined;
}

/** Resolved backend-agnostic prewarm plan matching `ForwardRenderer.renderFrame()` targets. */
export interface BackendPrewarmPlan {
  readonly meshes: readonly BackendPrewarmMeshEntry[];
  readonly billboards: readonly BackendPrewarmBillboardEntry[];
  readonly hasGrass: boolean;
  readonly grassMeshes?: readonly MeshHandle[] | undefined;
  readonly hasDecals: boolean;
  readonly hasDebugLines?: boolean | undefined;
  readonly environment: RenderEnvironment;
  readonly useHdrSceneTarget: boolean;
  readonly useSurfaceMrt: boolean;
  readonly sampleCount: 1 | 4;
  readonly includeShadows: boolean;
  readonly includePostProcess: boolean;
  readonly includeSky: boolean;
  readonly signal?: PrewarmAbortSignal | undefined;
}

export function createEmptyPrewarmResult(overrides?: Partial<PrewarmResult>): PrewarmResult {
  return {
    compiledPipelines: overrides?.compiledPipelines ?? 0,
    cachedPipelines: overrides?.cachedPipelines ?? 0,
    failedPipelines: overrides?.failedPipelines ?? 0,
    elapsedMs: overrides?.elapsedMs ?? 0,
    asyncSupported: overrides?.asyncSupported ?? false,
    cancelled: overrides?.cancelled ?? false,
  };
}
