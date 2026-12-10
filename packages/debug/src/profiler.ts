/**
 * Low-overhead 120-frame ring-buffer performance profiler (URE-TD-001 §18.3, ADR-0010, ADR-0019).
 * Records frame time, CPU/Physics/Render/GPU timings, draw calls, triangles, render-target
 * switches, framebuffer copies, VRAM estimates, and rolling per-pass CPU/GPU breakdowns.
 */

export interface PassProfileSample {
  readonly name: string;
  readonly executed: boolean;
  readonly cpuTimeMs: number;
  readonly gpuTimeMs?: number | null | undefined;
  readonly drawCalls: number;
  readonly triangles: number;
}

export interface PassProfileSummary {
  readonly name: string;
  readonly avgCpuMs: number;
  readonly avgGpuMs: number | null;
  readonly lastDrawCalls: number;
  readonly lastTriangles: number;
  readonly executedFrames: number;
}

export interface FrameProfileSample {
  readonly frameTimeMs: number;
  readonly cpuUpdateMs?: number | undefined;
  readonly physicsMs?: number | undefined;
  readonly renderSubmitMs?: number | undefined;
  readonly gpuFrameTimeMs?: number | null | undefined;
  readonly drawCalls?: number | undefined;
  readonly triangles?: number | undefined;
  readonly renderTargetSwitches?: number | undefined;
  readonly framebufferCopies?: number | undefined;
  readonly activeRenderTargets?: number | undefined;
  readonly geometryMemoryBytes?: number | undefined;
  readonly textureMemoryBytes?: number | undefined;
  readonly passTimings?: readonly PassProfileSample[] | undefined;
}

export interface FrameProfileSummary {
  readonly sampleCount: number;
  readonly fps: number;
  readonly avgFrameMs: number;
  readonly p95FrameMs: number;
  readonly maxFrameMs: number;
  readonly avgCpuUpdateMs: number;
  readonly avgPhysicsMs: number;
  readonly avgRenderSubmitMs: number;
  readonly avgGpuFrameMs: number | null;
  readonly lastDrawCalls: number;
  readonly lastTriangles: number;
  readonly lastRenderTargetSwitches: number;
  readonly lastFramebufferCopies: number;
  readonly lastActiveRenderTargets: number;
  readonly geometryMemoryBytes: number;
  readonly textureMemoryBytes: number;
  readonly totalGpuMemoryBytes: number;
  readonly passSummaries: readonly PassProfileSummary[];
}

interface PassAccumulator {
  readonly name: string;
  emaCpuMs: number;
  emaGpuMs: number | null;
  lastDrawCalls: number;
  lastTriangles: number;
  executedFrames: number;
  seen: boolean;
}

const PASS_EMA_ALPHA = 0.12;

export class FrameProfiler {
  public readonly historyCapacity: number;
  private readonly frameTimes: Float32Array;
  private readonly cpuTimes: Float32Array;
  private readonly physicsTimes: Float32Array;
  private readonly renderTimes: Float32Array;
  private readonly gpuTimes: Float32Array;
  private readonly gpuValidFlags: Uint8Array;
  private readonly sortScratch: Float32Array;
  private readonly passMap = new Map<string, PassAccumulator>();
  private readonly passList: PassAccumulator[] = [];

  private writeCursor = 0;
  private count = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private lastRenderTargetSwitches = 0;
  private lastFramebufferCopies = 0;
  private lastActiveRenderTargets = 0;
  private geometryMemoryBytes = 0;
  private textureMemoryBytes = 0;

  public constructor(historyCapacity: number = 120) {
    this.historyCapacity = Math.max(8, Math.floor(historyCapacity));
    this.frameTimes = new Float32Array(this.historyCapacity);
    this.cpuTimes = new Float32Array(this.historyCapacity);
    this.physicsTimes = new Float32Array(this.historyCapacity);
    this.renderTimes = new Float32Array(this.historyCapacity);
    this.gpuTimes = new Float32Array(this.historyCapacity);
    this.gpuValidFlags = new Uint8Array(this.historyCapacity);
    this.sortScratch = new Float32Array(this.historyCapacity);
  }

  public record(sample: FrameProfileSample): void {
    const idx = this.writeCursor;
    this.frameTimes[idx] = Math.max(0, sample.frameTimeMs);
    this.cpuTimes[idx] = Math.max(0, sample.cpuUpdateMs ?? 0);
    this.physicsTimes[idx] = Math.max(0, sample.physicsMs ?? 0);
    this.renderTimes[idx] = Math.max(0, sample.renderSubmitMs ?? 0);
    if (sample.gpuFrameTimeMs !== undefined && sample.gpuFrameTimeMs !== null) {
      this.gpuTimes[idx] = Math.max(0, sample.gpuFrameTimeMs);
      this.gpuValidFlags[idx] = 1;
    } else {
      this.gpuTimes[idx] = 0;
      this.gpuValidFlags[idx] = 0;
    }

    this.lastDrawCalls = sample.drawCalls ?? this.lastDrawCalls;
    this.lastTriangles = sample.triangles ?? this.lastTriangles;
    this.lastRenderTargetSwitches = sample.renderTargetSwitches ?? this.lastRenderTargetSwitches;
    this.lastFramebufferCopies = sample.framebufferCopies ?? this.lastFramebufferCopies;
    this.lastActiveRenderTargets = sample.activeRenderTargets ?? this.lastActiveRenderTargets;
    this.geometryMemoryBytes = sample.geometryMemoryBytes ?? this.geometryMemoryBytes;
    this.textureMemoryBytes = sample.textureMemoryBytes ?? this.textureMemoryBytes;

    if (sample.passTimings) {
      for (let i = 0; i < sample.passTimings.length; i++) {
        const p = sample.passTimings[i];
        if (!p) continue;
        let acc = this.passMap.get(p.name);
        if (!acc) {
          acc = {
            name: p.name,
            emaCpuMs: 0,
            emaGpuMs: null,
            lastDrawCalls: 0,
            lastTriangles: 0,
            executedFrames: 0,
            seen: false,
          };
          this.passMap.set(p.name, acc);
          this.passList.push(acc);
        }
        const cpu = Math.max(0, p.cpuTimeMs);
        acc.emaCpuMs = acc.seen ? acc.emaCpuMs + (cpu - acc.emaCpuMs) * PASS_EMA_ALPHA : cpu;
        if (p.gpuTimeMs !== undefined && p.gpuTimeMs !== null) {
          const gpu = Math.max(0, p.gpuTimeMs);
          acc.emaGpuMs =
            acc.emaGpuMs === null ? gpu : acc.emaGpuMs + (gpu - acc.emaGpuMs) * PASS_EMA_ALPHA;
        }
        acc.lastDrawCalls = p.drawCalls;
        acc.lastTriangles = p.triangles;
        if (p.executed) acc.executedFrames++;
        acc.seen = true;
      }
    }

    this.writeCursor = (idx + 1) % this.historyCapacity;
    if (this.count < this.historyCapacity) this.count++;
  }

  public reset(): void {
    this.writeCursor = 0;
    this.count = 0;
    this.lastDrawCalls = 0;
    this.lastTriangles = 0;
    this.lastRenderTargetSwitches = 0;
    this.lastFramebufferCopies = 0;
    this.lastActiveRenderTargets = 0;
    this.geometryMemoryBytes = 0;
    this.textureMemoryBytes = 0;
    this.gpuValidFlags.fill(0);
    this.passMap.clear();
    this.passList.length = 0;
  }

  /** Copy ordered frame times (oldest -> newest) into `out` for HUD sparkline rendering. */
  public copyFrameTimeHistory(out: Float32Array): number {
    const n = Math.min(this.count, out.length);
    const start = (this.writeCursor - n + this.historyCapacity) % this.historyCapacity;
    for (let i = 0; i < n; i++) {
      out[i] = this.frameTimes[(start + i) % this.historyCapacity] ?? 0;
    }
    return n;
  }

  public getSummary(): FrameProfileSummary {
    const n = this.count;
    if (n === 0) {
      return {
        sampleCount: 0,
        fps: 0,
        avgFrameMs: 0,
        p95FrameMs: 0,
        maxFrameMs: 0,
        avgCpuUpdateMs: 0,
        avgPhysicsMs: 0,
        avgRenderSubmitMs: 0,
        avgGpuFrameMs: null,
        lastDrawCalls: 0,
        lastTriangles: 0,
        lastRenderTargetSwitches: 0,
        lastFramebufferCopies: 0,
        lastActiveRenderTargets: 0,
        geometryMemoryBytes: 0,
        textureMemoryBytes: 0,
        totalGpuMemoryBytes: 0,
        passSummaries: [],
      };
    }

    let sumFrame = 0;
    let sumCpu = 0;
    let sumPhys = 0;
    let sumRender = 0;
    let sumGpu = 0;
    let gpuSamples = 0;
    let maxFrame = 0;

    for (let i = 0; i < n; i++) {
      const f = this.frameTimes[i] ?? 0;
      sumFrame += f;
      sumCpu += this.cpuTimes[i] ?? 0;
      sumPhys += this.physicsTimes[i] ?? 0;
      sumRender += this.renderTimes[i] ?? 0;
      if ((this.gpuValidFlags[i] ?? 0) === 1) {
        sumGpu += this.gpuTimes[i] ?? 0;
        gpuSamples++;
      }
      if (f > maxFrame) maxFrame = f;
      this.sortScratch[i] = f;
    }

    const slice = this.sortScratch.subarray(0, n);
    slice.sort();
    const p95Idx = Math.min(n - 1, Math.floor(n * 0.95));
    const avgFrameMs = sumFrame / n;

    const passSummaries: PassProfileSummary[] = [];
    for (let i = 0; i < this.passList.length; i++) {
      const p = this.passList[i];
      if (!p) continue;
      passSummaries.push({
        name: p.name,
        avgCpuMs: p.emaCpuMs,
        avgGpuMs: p.emaGpuMs,
        lastDrawCalls: p.lastDrawCalls,
        lastTriangles: p.lastTriangles,
        executedFrames: p.executedFrames,
      });
    }

    return {
      sampleCount: n,
      fps: avgFrameMs > 1e-4 ? Math.min(999, 1000 / avgFrameMs) : 0,
      avgFrameMs,
      p95FrameMs: slice[p95Idx] ?? maxFrame,
      maxFrameMs: maxFrame,
      avgCpuUpdateMs: sumCpu / n,
      avgPhysicsMs: sumPhys / n,
      avgRenderSubmitMs: sumRender / n,
      avgGpuFrameMs: gpuSamples > 0 ? sumGpu / gpuSamples : null,
      lastDrawCalls: this.lastDrawCalls,
      lastTriangles: this.lastTriangles,
      lastRenderTargetSwitches: this.lastRenderTargetSwitches,
      lastFramebufferCopies: this.lastFramebufferCopies,
      lastActiveRenderTargets: this.lastActiveRenderTargets,
      geometryMemoryBytes: this.geometryMemoryBytes,
      textureMemoryBytes: this.textureMemoryBytes,
      totalGpuMemoryBytes: this.geometryMemoryBytes + this.textureMemoryBytes,
      passSummaries,
    };
  }

  /** Format a compact human-readable profiling breakdown for HUDs, diagnostics, or CI logs. */
  public formatReport(): string {
    const s = this.getSummary();
    const gpuStr = s.avgGpuFrameMs !== null ? `${s.avgGpuFrameMs.toFixed(2)}ms` : 'N/A';
    const vramMb = (s.totalGpuMemoryBytes / (1024 * 1024)).toFixed(2);
    const lines = [
      `FPS ${s.fps.toFixed(1)} | Frame ${s.avgFrameMs.toFixed(2)}ms (p95 ${s.p95FrameMs.toFixed(2)}ms) | GPU ${gpuStr}`,
      `Draws ${s.lastDrawCalls} | Tris ${s.lastTriangles} | RT Switches ${s.lastRenderTargetSwitches} | Copies ${s.lastFramebufferCopies} | RTs ${s.lastActiveRenderTargets} | VRAM ${vramMb}MB`,
    ];
    for (const p of s.passSummaries) {
      if (p.executedFrames === 0 && p.lastDrawCalls === 0) continue;
      const pGpu = p.avgGpuMs !== null ? ` / GPU ${p.avgGpuMs.toFixed(2)}ms` : '';
      lines.push(
        `  [${p.name}] CPU ${p.avgCpuMs.toFixed(2)}ms${pGpu} · ${p.lastDrawCalls} draws · ${p.lastTriangles} tris`,
      );
    }
    return lines.join('\n');
  }
}
