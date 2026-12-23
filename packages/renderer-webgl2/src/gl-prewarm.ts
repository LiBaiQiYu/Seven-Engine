import {
  type BackendPrewarmPlan,
  type PrewarmResult,
  createEmptyPrewarmResult,
} from '@ure/renderer-core';
import { selectBuiltInProgramKeysForPlan } from './gl-prewarm-plan';
import type { GlBuiltInResources } from './gl-programs';
import type { GlShaderExtensionCache } from './gl-shader-ext';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/**
 * Compile only the built-in WebGL2 programs required by `plan` plus its material shader-extension
 * variants. When `KHR_parallel_shader_compile` is available, both built-ins and extension
 * programs begin linking concurrently before polling completion (ADR-0126).
 */
export async function runWebGl2Prewarm(
  gl: WebGL2RenderingContext,
  builtIn: GlBuiltInResources,
  extCache: GlShaderExtensionCache,
  plan: BackendPrewarmPlan,
  isStale: () => boolean,
): Promise<PrewarmResult> {
  const startMs = nowMs();
  const stale = (): boolean => isStale() || Boolean(plan.signal?.aborted);
  if (stale()) return createEmptyPrewarmResult({ cancelled: true });

  const keys = selectBuiltInProgramKeysForPlan(plan);
  const builtinTask = builtIn.prewarmBuiltIns?.(gl, plan.signal, stale, keys);
  const extTask =
    typeof extCache.prewarmPlanAsync === 'function'
      ? extCache.prewarmPlanAsync(gl, plan, stale)
      : Promise.resolve({
          compiled: stale() ? 0 : extCache.prewarmPlan(gl, plan),
          cached: 0,
          failed: 0,
          cancelled: stale(),
          asyncSupported: false,
        });

  const [builtin, ext] = await Promise.all([
    builtinTask ??
      Promise.resolve({
        compiled: 0,
        cached: 0,
        failed: 0,
        cancelled: false,
        asyncSupported: false,
      }),
    extTask,
  ]);
  return createEmptyPrewarmResult({
    compiledPipelines: builtin.compiled + ext.compiled,
    cachedPipelines: builtin.cached + ext.cached,
    failedPipelines: builtin.failed + ext.failed,
    elapsedMs: nowMs() - startMs,
    asyncSupported: builtin.asyncSupported || ext.asyncSupported,
    cancelled: builtin.cancelled || ext.cancelled || stale(),
  });
}
