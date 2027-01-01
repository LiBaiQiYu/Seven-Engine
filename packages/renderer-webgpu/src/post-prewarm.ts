import type { PostProcessConfig } from '@ure/renderer-core';
import { compilePipelineAsync, type GpuDeviceLike } from './gpu-types';
import type { WebGpuBloomPass } from './bloom-pass';
import type { GtaoPass } from './gtao-pass';
import type { WebGpuMotionBlurPass } from './motion-blur-pass';

export type PostPrewarmStatus = 'compiled' | 'cached' | 'failed' | 'cancelled';
type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type PipelineDescriptor = Parameters<GpuDeviceLike['createRenderPipeline']>[0];

export interface PrewarmCounts {
  compiled: number;
  cached: number;
  failed: number;
}

export interface PostPrewarmContext {
  readonly device: GpuDeviceLike;
  readonly format: string;
  readonly config: PostProcessConfig;
  readonly taaEnabled: boolean;
  readonly gtaoEnabled?: boolean | undefined;
  readonly hasDistortion?: boolean | undefined;
  readonly isStale: () => boolean;
  readonly stageDescriptor: (entry: string, format: string) => PipelineDescriptor;
  readonly getStage: (key: string) => Pipeline | undefined;
  readonly setStage: (key: string, pipeline: Pipeline) => void;
  readonly getInFlight: (key: string) => Promise<Pipeline> | undefined;
  readonly setInFlight: (key: string, task: Promise<Pipeline>) => void;
  readonly clearInFlight: (key: string, task: Promise<Pipeline>) => void;
  readonly ensureBloom: () => WebGpuBloomPass;
  readonly ensureMotion: () => WebGpuMotionBlurPass;
  readonly ensureGtao?: (() => GtaoPass) | undefined;
}

export function accumulatePrewarm(target: PrewarmCounts, source: PrewarmCounts): void {
  target.compiled += source.compiled;
  target.cached += source.cached;
  target.failed += source.failed;
}

async function ensureStage(
  ctx: PostPrewarmContext,
  key: string,
  entry: string,
  format: string,
): Promise<PostPrewarmStatus> {
  if (ctx.getStage(key)) return 'cached';
  const pending = ctx.getInFlight(key);
  if (pending) {
    await pending;
    return ctx.isStale() ? 'cancelled' : 'cached';
  }
  const task = compilePipelineAsync(ctx.device, ctx.stageDescriptor(entry, format));
  ctx.setInFlight(key, task);
  try {
    const pipeline = await task;
    if (ctx.isStale()) return 'cancelled';
    if (!ctx.getStage(key)) ctx.setStage(key, pipeline);
    return 'compiled';
  } catch {
    return ctx.isStale() ? 'cancelled' : 'failed';
  } finally {
    ctx.clearInFlight(key, task);
  }
}

/**
 * Concurrent post-process prewarm matching `PostPass.draw()` cache keys: base composite/FXAA/DOF
 * stages, multi-scale bloom pyramid pipelines, and optional camera motion blur (ADR-0110/0128/0129).
 */
export async function prewarmPostPass(ctx: PostPrewarmContext): Promise<PrewarmCounts> {
  const { config, taaEnabled, gtaoEnabled, hasDistortion, format, isStale } = ctx;
  const hdr = 'rgba16float';
  const specs: [string, string, string][] = [];
  if (hasDistortion) specs.push(['warp', 'fs_warp', hdr]);
  if (config.dofEnabled) specs.push(['dof', 'fs_dof', hdr]);
  if (config.fxaaEnabled && !taaEnabled) {
    specs.push(['ldr', 'fs_composite', 'rgba8unorm'], ['fxaa', 'fs_fxaa', format]);
  } else specs.push(['screen', 'fs_composite', format]);
  const counts: PrewarmCounts = { compiled: 0, cached: 0, failed: 0 };
  await Promise.all(
    specs.map(async ([key, entry, stageFormat]) => {
      if (isStale()) return;
      const status = await ensureStage(ctx, key, entry, stageFormat);
      if (status === 'compiled') counts.compiled++;
      else if (status === 'cached') counts.cached++;
      else if (status === 'failed') counts.failed++;
    }),
  );
  if (gtaoEnabled && ctx.ensureGtao) {
    accumulatePrewarm(counts, await ctx.ensureGtao().prewarm(isStale));
  }
  if (config.bloomEnabled && config.bloomIntensity > 1e-4) {
    accumulatePrewarm(counts, await ctx.ensureBloom().prewarm(isStale));
  }
  if ((config.motionBlur ?? 0) > 0.001) {
    accumulatePrewarm(counts, await ctx.ensureMotion().prewarm(isStale));
  }
  return counts;
}
