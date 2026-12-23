import type { PassProfileEntry } from './render-backend';
import type { RenderPass, RenderPassContext } from './render-pass';

/**
 * Lightweight declarative Render Graph validator & zero-GC pass profiler (URE-TD-001 §9.4, ADR-0019).
 *
 * Validates `inputs` / `outputs` resource dependencies across registered `RenderPass` instances
 * (detecting cycles and unsatisfied read-before-write hazards), caches pass profile slots without
 * per-frame allocations, and records per-pass CPU time, async hardware GPU time, draw calls, and triangles.
 */

export interface RenderGraphHazard {
  readonly kind: 'missing-producer' | 'duplicate-pass-name' | 'cycle';
  readonly passName: string;
  readonly resource?: string | undefined;
  readonly message: string;
}

export interface RenderGraphValidationResult {
  readonly valid: boolean;
  readonly hazards: readonly RenderGraphHazard[];
  readonly executionOrder: readonly string[];
  readonly resources: readonly string[];
}

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

function createProfileEntry(pass: RenderPass): PassProfileEntry {
  return {
    name: pass.name,
    enabled: pass.enabled,
    executed: false,
    cpuTimeMs: 0,
    gpuTimeMs: null,
    drawCalls: 0,
    triangles: 0,
    inputs: pass.inputs ?? [],
    outputs: pass.outputs ?? [],
  };
}

export class RenderGraph {
  private readonly passes: RenderPass[] = [];
  private readonly profileEntries: PassProfileEntry[] = [];
  private validationCache: RenderGraphValidationResult | null = null;

  public registerPass(pass: RenderPass): this {
    this.passes.push(pass);
    this.profileEntries.push(createProfileEntry(pass));
    this.validationCache = null;
    return this;
  }

  /** Insert `pass` immediately before the pass named `targetName` (or append if absent). */
  public insertPassBefore(targetName: string, pass: RenderPass): this {
    const idx = this.findPassIndex(targetName);
    if (idx < 0) return this.registerPass(pass);
    this.passes.splice(idx, 0, pass);
    this.profileEntries.splice(idx, 0, createProfileEntry(pass));
    this.validationCache = null;
    return this;
  }

  /** Insert `pass` immediately after the pass named `targetName` (or append if absent). */
  public insertPassAfter(targetName: string, pass: RenderPass): this {
    const idx = this.findPassIndex(targetName);
    if (idx < 0) return this.registerPass(pass);
    this.passes.splice(idx + 1, 0, pass);
    this.profileEntries.splice(idx + 1, 0, createProfileEntry(pass));
    this.validationCache = null;
    return this;
  }

  /** Remove the first pass matching `name`. Returns `true` when removed. */
  public removePass(name: string): boolean {
    const idx = this.findPassIndex(name);
    if (idx < 0) return false;
    this.passes.splice(idx, 1);
    this.profileEntries.splice(idx, 1);
    this.validationCache = null;
    return true;
  }

  private findPassIndex(name: string): number {
    for (let i = 0; i < this.passes.length; i++) {
      if (this.passes[i]?.name === name) return i;
    }
    return -1;
  }

  public getPass(name: string): RenderPass | undefined {
    for (let i = 0; i < this.passes.length; i++) {
      const p = this.passes[i];
      if (p && p.name === name) return p;
    }
    return undefined;
  }

  public getPasses(): readonly RenderPass[] {
    return this.passes;
  }

  public getProfileEntries(): readonly PassProfileEntry[] {
    return this.profileEntries;
  }

  /**
   * Validate pass registration order, resource producers, and acyclicity.
   * Built-in implicit resources (`scene-color`, `scene-depth`, `scene-surface`) are seeded
   * by the initial framebuffer clear before main-pass execution.
   */
  public validate(
    initialResources: readonly string[] = ['scene-color', 'scene-depth', 'scene-surface'],
  ): RenderGraphValidationResult {
    const hazards: RenderGraphHazard[] = [];
    const seenNames = new Set<string>();
    const produced = new Set<string>(initialResources);
    const allResources = new Set<string>(initialResources);
    const executionOrder: string[] = [];

    // Producer map for cycle detection across declared resource edges (first producer -> consumer)
    const firstProducer = new Map<string, string>();
    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      if (!pass) continue;
      if (seenNames.has(pass.name)) {
        hazards.push({
          kind: 'duplicate-pass-name',
          passName: pass.name,
          message: `Duplicate RenderPass name "${pass.name}".`,
        });
      }
      seenNames.add(pass.name);
      executionOrder.push(pass.name);

      const inputs = pass.inputs ?? [];
      for (let j = 0; j < inputs.length; j++) {
        const res = inputs[j];
        if (!res) continue;
        allResources.add(res);
        if (!produced.has(res)) {
          hazards.push({
            kind: 'missing-producer',
            passName: pass.name,
            resource: res,
            message: `Pass "${pass.name}" reads "${res}" before any prior pass produces it.`,
          });
        }
      }

      const outputs = pass.outputs ?? [];
      for (let j = 0; j < outputs.length; j++) {
        const res = outputs[j];
        if (!res) continue;
        allResources.add(res);
        produced.add(res);
        if (!firstProducer.has(res)) {
          firstProducer.set(res, pass.name);
        }
      }
    }

    // Verify dependency DAG between distinct passes via topological Kahn check
    const adjacency = new Map<string, Set<string>>();
    const inDegree = new Map<string, number>();
    for (const name of seenNames) {
      adjacency.set(name, new Set());
      inDegree.set(name, 0);
    }

    const latestProducer = new Map<string, string>();
    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      if (!pass) continue;
      for (const inp of pass.inputs ?? []) {
        const src = latestProducer.get(inp);
        if (src && src !== pass.name) {
          const edges = adjacency.get(src);
          if (edges && !edges.has(pass.name)) {
            edges.add(pass.name);
            inDegree.set(pass.name, (inDegree.get(pass.name) ?? 0) + 1);
          }
        }
      }
      for (const out of pass.outputs ?? []) {
        latestProducer.set(out, pass.name);
      }
    }

    const queue: string[] = [];
    for (const [name, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(name);
    }
    let visited = 0;
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) break;
      visited++;
      const neighbors = adjacency.get(cur);
      if (!neighbors) continue;
      for (const next of neighbors) {
        const nextDeg = (inDegree.get(next) ?? 1) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) queue.push(next);
      }
    }
    if (visited < seenNames.size) {
      for (const [name, deg] of inDegree.entries()) {
        if (deg > 0) {
          hazards.push({
            kind: 'cycle',
            passName: name,
            message: `Cyclic render-pass dependency involving "${name}".`,
          });
        }
      }
    }

    this.validationCache = {
      valid: hazards.length === 0,
      hazards,
      executionOrder,
      resources: Array.from(allResources),
    };
    return this.validationCache;
  }

  public getValidation(): RenderGraphValidationResult {
    return this.validationCache ?? this.validate();
  }

  /** Reset all preallocated per-pass timing records at frame start (zero heap allocation). */
  public resetFrameTimings(gpuTimings: ReadonlyMap<string, number> | null): void {
    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      const entry = this.profileEntries[i];
      if (!pass || !entry) continue;
      entry.enabled = pass.enabled;
      entry.executed = false;
      entry.cpuTimeMs = 0;
      entry.gpuTimeMs = gpuTimings ? (gpuTimings.get(pass.name) ?? null) : null;
      entry.drawCalls = 0;
      entry.triangles = 0;
    }
  }

  /** Apply async GPU pass timings resolved after `backend.beginFrame()` without resetting CPU stats. */
  public applyGpuTimings(gpuTimings: ReadonlyMap<string, number> | null): void {
    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      const entry = this.profileEntries[i];
      if (!pass || !entry) continue;
      entry.gpuTimeMs = gpuTimings ? (gpuTimings.get(pass.name) ?? null) : null;
    }
  }

  /** Execute a single pass by index while capturing CPU time, draw calls, triangles & optional GPU timer scope. */
  public executePassAt(index: number, ctx: RenderPassContext, active: boolean): void {
    const pass = this.passes[index];
    const entry = this.profileEntries[index];
    if (!pass || !entry || !pass.enabled || !active) return;

    const drawsBefore = ctx.stats.drawCalls;
    const trisBefore = ctx.stats.triangles;
    const t0 = nowMs();

    ctx.backend.beginPassTimer?.(pass.name);
    pass.execute(ctx);
    ctx.backend.endPassTimer?.(pass.name);

    entry.executed = true;
    entry.cpuTimeMs = Math.max(0, nowMs() - t0);
    entry.drawCalls = ctx.stats.drawCalls - drawsBefore;
    entry.triangles = ctx.stats.triangles - trisBefore;
  }

  /** Execute shadow pass(es) prior to opening the main render target. */
  public executeShadowPasses(ctx: RenderPassContext, shadowActive: boolean): void {
    for (let i = 0; i < this.passes.length; i++) {
      if (this.passes[i]?.name === 'shadow') this.executePassAt(i, ctx, shadowActive);
    }
  }

  /** Execute main, custom pre-post, postprocess, and custom post-post passes in exact order. */
  public executeMainAndPostPasses(ctx: RenderPassContext, postActive: boolean): void {
    const postIdx = this.findPassIndex('postprocess');
    const split = postIdx >= 0 ? postIdx : this.passes.length;
    for (let i = 0; i < split; i++) {
      const p = this.passes[i];
      if (p && p.name !== 'shadow') this.executePassAt(i, ctx, true);
    }
    if (postIdx >= 0) this.executePassAt(postIdx, ctx, postActive);
    for (let i = split + 1; i < this.passes.length; i++) {
      const p = this.passes[i];
      if (p && p.name !== 'shadow') this.executePassAt(i, ctx, true);
    }
  }
}
