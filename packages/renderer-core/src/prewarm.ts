import type { DecalDesc } from './decal';
import type { InstancedBillboardBatch, MeshHandle, RibbonBatch } from './handles';
import type { InstancedMeshBatch } from './instanced-mesh';
import type { RenderEnvironment } from './lighting';
import {
  type BackendPrewarmBillboardEntry,
  type BackendPrewarmMeshEntry,
  type BackendPrewarmPlan,
  type PrewarmAbortSignal,
  type PrewarmResult,
  createEmptyPrewarmResult,
} from './prewarm-types';
import type { IRenderBackend } from './render-backend';
import type { RenderSubmissionItem } from './render-queue';
import type { GrassBatch } from './wind-grass';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/** Scene description submitted ahead of first draw to precompile backend pipelines (ADR-0110). */
export interface PrewarmSceneInput {
  /** All items to prewarm regardless of current visibility (e.g. hidden dynamic effects). */
  readonly items?: readonly RenderSubmissionItem[];
  readonly instancedMeshBatches?: readonly InstancedMeshBatch[];
  readonly billboardBatches?: readonly InstancedBillboardBatch[];
  readonly ribbonBatches?: readonly RibbonBatch[];
  readonly grassBatches?: readonly GrassBatch[];
  readonly decals?: readonly DecalDesc[];
  readonly environment?: RenderEnvironment;
  readonly includeShadows?: boolean;
  readonly includePostProcess?: boolean;
  readonly includeSky?: boolean;
  readonly includeDebugLines?: boolean;
  readonly signal?: PrewarmAbortSignal;
}

/** Build a `BackendPrewarmPlan` mirroring `ForwardRenderer.renderFrame()` state derivation. */
export function buildBackendPrewarmPlan(
  defaultEnv: RenderEnvironment,
  passes: { shadowEnabled: boolean; postEnabled: boolean; skyEnabled: boolean },
  input?: PrewarmSceneInput,
): BackendPrewarmPlan {
  const env = input?.environment ?? defaultEnv;
  const includePostProcess =
    input?.includePostProcess ?? (env.postProcess.enabled && passes.postEnabled);
  const useHdrSceneTarget = includePostProcess;
  const hasDecals = (input?.decals?.length ?? 0) > 0;
  const useSurfaceMrt =
    useHdrSceneTarget &&
    (env.ssr.enabled ||
      env.gtao.enabled ||
      Boolean(env.shadows.contactShadowsEnabled) ||
      hasDecals);
  const sampleCount: 1 | 4 = useHdrSceneTarget && (env.postProcess.msaaSamples ?? 1) >= 4 ? 4 : 1;
  const includeShadows =
    input?.includeShadows ??
    (env.shadows.enabled && Boolean(env.sun.castShadow) && passes.shadowEnabled);
  const includeSky = input?.includeSky ?? (env.sky.enabled && passes.skyEnabled);

  const meshes: BackendPrewarmMeshEntry[] = [];
  if (input?.items) {
    for (const item of input.items) {
      meshes.push({
        mesh: item.mesh,
        material: item.material,
        skinned: Boolean(item.jointMatrices && item.jointMatrices.length >= 16),
        instanced: false,
        instancedEmissive: false,
        castShadow: item.castShadow ?? item.material.castShadow,
      });
    }
  }
  if (input?.instancedMeshBatches) {
    for (const batch of input.instancedMeshBatches) {
      meshes.push({
        mesh: batch.mesh,
        primitiveIndex: batch.primitiveIndex,
        material: batch.material,
        skinned: false,
        instanced: true,
        instancedEmissive: Boolean(
          batch.emissiveData && batch.emissiveData.length >= batch.instanceCount * 4,
        ),
        castShadow: batch.castShadow ?? batch.material.castShadow,
      });
    }
  }

  const billboards: BackendPrewarmBillboardEntry[] = [];
  if (input?.billboardBatches) {
    for (const batch of input.billboardBatches) {
      const hasVelocity = Boolean(batch.velocityData && batch.velocityData.length >= 3);
      billboards.push({
        ribbon: false,
        blendMode: batch.blendMode ?? 'additive',
        shadingMode: batch.shadingMode ?? 'standard',
        stretched: hasVelocity,
        aligned: Boolean(batch.surfaceAligned && hasVelocity),
        softParticles: (batch.softFadeDistance ?? 0) > 0.001,
        halfRes: Boolean(batch.halfRes),
        depthWrite: Boolean(batch.depthWrite),
      });
    }
  }
  if (input?.ribbonBatches) {
    for (const batch of input.ribbonBatches) {
      billboards.push({
        ribbon: true,
        blendMode: batch.blendMode ?? 'additive',
        shadingMode: 'standard',
        stretched: false,
        aligned: false,
        softParticles: (batch.softFadeDistance ?? 0) > 0.001,
        halfRes: false,
        depthWrite: false,
      });
    }
  }

  const grassMeshes: MeshHandle[] = [];
  if (input?.grassBatches) {
    const seenGrass = new Set<string>();
    for (const batch of input.grassBatches) {
      if (seenGrass.has(batch.bladeMesh.id)) continue;
      seenGrass.add(batch.bladeMesh.id);
      grassMeshes.push(batch.bladeMesh);
    }
  }

  return {
    meshes,
    billboards,
    hasGrass: (input?.grassBatches?.length ?? 0) > 0,
    grassMeshes,
    hasDecals,
    hasDebugLines: Boolean(input?.includeDebugLines),
    environment: env,
    useHdrSceneTarget,
    useSurfaceMrt,
    sampleCount,
    includeShadows,
    includePostProcess,
    includeSky,
    ...(input?.signal ? { signal: input.signal } : {}),
  };
}

/** Shared entry point invoked by `ForwardRenderer.prewarm()` (keeps `renderer.ts` compact). */
export async function runRendererPrewarm(
  backend: IRenderBackend,
  defaultEnv: RenderEnvironment,
  passes: { shadowEnabled: boolean; postEnabled: boolean; skyEnabled: boolean },
  disposed: boolean,
  input?: PrewarmSceneInput,
): Promise<PrewarmResult> {
  if (disposed || backend.isContextLost || input?.signal?.aborted) {
    return createEmptyPrewarmResult({ cancelled: true });
  }
  const startMs = nowMs();
  if (!backend.prewarmPipelines) {
    return createEmptyPrewarmResult({ elapsedMs: nowMs() - startMs, asyncSupported: false });
  }
  const plan = buildBackendPrewarmPlan(defaultEnv, passes, input);
  try {
    return await backend.prewarmPipelines(plan);
  } catch {
    return createEmptyPrewarmResult({
      elapsedMs: nowMs() - startMs,
      failedPipelines: 1,
      cancelled: disposed || backend.isContextLost || Boolean(input?.signal?.aborted),
    });
  }
}
