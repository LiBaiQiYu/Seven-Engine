import {
  type BackendPrewarmMeshEntry,
  type BackendPrewarmPlan,
  type PrewarmResult,
  createEmptyPrewarmResult,
} from '@ure/renderer-core/contract';
import type { RenderEnvironment } from '@ure/renderer-core/pipeline';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import type { BillboardPass } from './billboard-pass';
import type { GpuDeviceLike } from './gpu-types';
import type { MainFrame } from './main-frame';
import type { MeshPass } from './mesh-pass';
import type { PostPass } from './post-pass';
import type { ShadowPass } from './shadow-pass';
import type { SkyPass } from './sky-pass';
import type { WebGpuResourceStore } from './webgpu-resources';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

export interface WebGpuPrewarmContext {
  readonly device: GpuDeviceLike | null;
  readonly format: string;
  readonly store: WebGpuResourceStore;
  readonly meshPass: MeshPass | null;
  readonly shadows: ShadowPass | null;
  readonly particles: BillboardPass | null;
  readonly sky: SkyPass | null;
  readonly frame?: MainFrame | null;
  readonly ensurePostPass: () => PostPass;
  readonly isStale: () => boolean;
}

function prewarmMeshEntry(
  meshPass: MeshPass,
  store: WebGpuResourceStore,
  entry: BackendPrewarmMeshEntry,
  format: string,
  depth: boolean,
  mrt: boolean,
  samples: 1 | 4,
  environment: RenderEnvironment,
  isStale: () => boolean,
): Promise<('cached' | 'compiled')[]> {
  const rec = store.meshes.get(entry.mesh.id);
  if (!rec) return Promise.resolve([]);
  const m = entry.material;
  if (!entry.instanced && m.isWater && m.water) return Promise.resolve([]);
  const indices =
    entry.primitiveIndex !== undefined ? [entry.primitiveIndex] : rec.primitives.map((_, i) => i);
  const feather = !entry.instanced && isFeatherMaterial(m);
  const distortion = !entry.instanced && m.isDistortion;
  const lens = !entry.instanced && m.isRefractive;
  const terrain = !lens && !distortion && m.shadingModel === 'pbr' && m.isTerrainSplat;
  const hasNormal =
    !distortion &&
    !terrain &&
    !lens &&
    (entry.instanced || m.shadingModel !== 'lit-basic') &&
    Boolean(m.normalTexture && store.textures.get(m.normalTexture.id));
  const foliage = !feather && Boolean(environment.wind.enabled && m.foliageWind);
  const state = m.getPipelineState();
  const tasks: Promise<'cached' | 'compiled'>[] = [];
  for (const idx of indices) {
    const prim = rec.primitives[idx];
    if (!prim?.layout) continue;
    const skin = entry.skinned ? prim.skinBuffer : null;
    const layout = feather
      ? skin
        ? prim.layout.featherSkinned
        : prim.layout.feather
      : entry.instanced
        ? entry.instancedEmissive
          ? prim.layout.instancedEmissive
          : prim.layout.instanced
        : skin
          ? prim.layout.skinned
          : prim.layout.static;
    tasks.push(
      meshPass.pipelines.resolveAsync(
        layout,
        format,
        depth,
        state,
        false,
        terrain,
        hasNormal,
        lens,
        distortion,
        mrt,
        foliage,
        samples,
        isStale,
        m.shaderExtension,
      ),
    );
  }
  return Promise.all(tasks);
}

/** Concurrently compile WebGPU render pipelines matching `ForwardRenderer.renderFrame()` keys. */
export async function runWebGpuPrewarm(
  ctx: WebGpuPrewarmContext,
  plan: BackendPrewarmPlan,
): Promise<PrewarmResult> {
  const startMs = nowMs();
  const device = ctx.device;
  if (!device || ctx.isStale() || plan.signal?.aborted) {
    return createEmptyPrewarmResult({
      asyncSupported: device ? typeof device.createRenderPipelineAsync === 'function' : false,
      cancelled: true,
    });
  }
  const asyncSupported = typeof device.createRenderPipelineAsync === 'function';
  const stale = (): boolean => ctx.isStale() || Boolean(plan.signal?.aborted);
  const sceneFormat = plan.useHdrSceneTarget ? 'rgba16float' : ctx.format;
  const hasDepth = true;
  let compiled = 0;
  let cached = 0;
  let failed = 0;

  const tally = (status: 'cached' | 'compiled'): void => {
    if (status === 'compiled') compiled++;
    else cached++;
  };
  const track = (task: Promise<void>): Promise<void> =>
    task.catch(() => {
      if (!stale()) failed++;
    });

  const tasks: Promise<void>[] = [];
  if (ctx.meshPass) {
    for (const entry of plan.meshes) {
      tasks.push(
        track(
          prewarmMeshEntry(
            ctx.meshPass,
            ctx.store,
            entry,
            sceneFormat,
            hasDepth,
            plan.useSurfaceMrt,
            plan.sampleCount,
            plan.environment,
            stale,
          ).then((results) => {
            for (const r of results) tally(r);
          }),
        ),
      );
      if (plan.includeShadows && entry.castShadow && ctx.shadows) {
        tasks.push(
          track(
            ctx.shadows.prewarmMesh(entry, plan.environment, stale).then((results) => {
              for (const r of results) tally(r);
            }),
          ),
        );
      }
    }
  }

  if (ctx.particles) {
    const applyOutputEncoding = !plan.useHdrSceneTarget;
    for (const entry of plan.billboards) {
      tasks.push(
        track(
          ctx.particles
            .prewarmEntry(
              entry,
              sceneFormat,
              hasDepth,
              plan.useSurfaceMrt,
              plan.sampleCount,
              applyOutputEncoding,
              stale,
            )
            .then(tally),
        ),
      );
    }
  }

  if (plan.includeSky && ctx.sky) {
    tasks.push(
      track(
        ctx.sky
          .prewarm(sceneFormat, hasDepth, plan.useSurfaceMrt, plan.sampleCount, stale)
          .then(tally),
      ),
    );
  }

  if (plan.sampleCount > 1 && ctx.frame) {
    tasks.push(track(ctx.frame.prewarmDepthResolve(stale).then(tally)));
  }

  if (plan.includePostProcess) {
    const post = ctx.ensurePostPass();
    tasks.push(
      track(
        post
          .prewarm(plan.environment.postProcess, plan.environment.taa.enabled, stale)
          .then((r) => {
            compiled += r.compiled;
            cached += r.cached;
            failed += r.failed;
          }),
      ),
    );
  }

  await Promise.all(tasks);
  return createEmptyPrewarmResult({
    compiledPipelines: compiled,
    cachedPipelines: cached,
    failedPipelines: failed,
    elapsedMs: nowMs() - startMs,
    asyncSupported,
    cancelled: stale(),
  });
}
