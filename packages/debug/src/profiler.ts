/**
 * Low-overhead 120-frame ring-buffer performance profiler (URE-TD-001 §18.3, ADR-0010).
 * Records frame time, CPU/Physics/Render timings, draw calls, triangles, and GPU memory estimates.
 */

export interface FrameProfileSample {
  readonly frameTimeMs: number;
  readonly cpuUpdateMs?: number | undefined;
  readonly physicsMs?: number | undefined;
  readonly renderSubmitMs?: number | undefined;
  readonly drawCalls?: number | undefined;
  readonly triangles?: number | undefined;
  readonly geometryMemoryBytes?: number | undefined;
  readonly textureMemoryBytes?: number | undefined;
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
  readonly lastDrawCalls: number;
  readonly lastTriangles: number;
  readonly geometryMemoryBytes: number;
  readonly textureMemoryBytes: number;
  readonly totalGpuMemoryBytes: number;
}

export class FrameProfiler {
  public readonly historyCapacity: number;
  private readonly frameTimes: Float32Array;
  private readonly cpuTimes: Float32Array;
  private readonly physicsTimes: Float32Array;
  private readonly renderTimes: Float32Array;
  private readonly sortScratch: Float32Array;

  private writeCursor = 0;
  private count = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private geometryMemoryBytes = 0;
  private textureMemoryBytes = 0;

  public constructor(historyCapacity: number = 120) {
    this.historyCapacity = Math.max(8, Math.floor(historyCapacity));
    this.frameTimes = new Float32Array(this.historyCapacity);
    this.cpuTimes = new Float32Array(this.historyCapacity);
    this.physicsTimes = new Float32Array(this.historyCapacity);
    this.renderTimes = new Float32Array(this.historyCapacity);
    this.sortScratch = new Float32Array(this.historyCapacity);
  }

  public record(sample: FrameProfileSample): void {
    const idx = this.writeCursor;
    this.frameTimes[idx] = Math.max(0, sample.frameTimeMs);
    this.cpuTimes[idx] = Math.max(0, sample.cpuUpdateMs ?? 0);
    this.physicsTimes[idx] = Math.max(0, sample.physicsMs ?? 0);
    this.renderTimes[idx] = Math.max(0, sample.renderSubmitMs ?? 0);

    this.lastDrawCalls = sample.drawCalls ?? this.lastDrawCalls;
    this.lastTriangles = sample.triangles ?? this.lastTriangles;
    this.geometryMemoryBytes = sample.geometryMemoryBytes ?? this.geometryMemoryBytes;
    this.textureMemoryBytes = sample.textureMemoryBytes ?? this.textureMemoryBytes;

    this.writeCursor = (idx + 1) % this.historyCapacity;
    if (this.count < this.historyCapacity) this.count++;
  }

  public reset(): void {
    this.writeCursor = 0;
    this.count = 0;
    this.lastDrawCalls = 0;
    this.lastTriangles = 0;
    this.geometryMemoryBytes = 0;
    this.textureMemoryBytes = 0;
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
        lastDrawCalls: 0,
        lastTriangles: 0,
        geometryMemoryBytes: 0,
        textureMemoryBytes: 0,
        totalGpuMemoryBytes: 0,
      };
    }

    let sumFrame = 0;
    let sumCpu = 0;
    let sumPhys = 0;
    let sumRender = 0;
    let maxFrame = 0;

    for (let i = 0; i < n; i++) {
      const f = this.frameTimes[i] ?? 0;
      sumFrame += f;
      sumCpu += this.cpuTimes[i] ?? 0;
      sumPhys += this.physicsTimes[i] ?? 0;
      sumRender += this.renderTimes[i] ?? 0;
      if (f > maxFrame) maxFrame = f;
      this.sortScratch[i] = f;
    }

    const slice = this.sortScratch.subarray(0, n);
    slice.sort();
    const p95Idx = Math.min(n - 1, Math.floor(n * 0.95));
    const avgFrameMs = sumFrame / n;

    return {
      sampleCount: n,
      fps: avgFrameMs > 1e-4 ? Math.min(999, 1000 / avgFrameMs) : 0,
      avgFrameMs,
      p95FrameMs: slice[p95Idx] ?? maxFrame,
      maxFrameMs: maxFrame,
      avgCpuUpdateMs: sumCpu / n,
      avgPhysicsMs: sumPhys / n,
      avgRenderSubmitMs: sumRender / n,
      lastDrawCalls: this.lastDrawCalls,
      lastTriangles: this.lastTriangles,
      geometryMemoryBytes: this.geometryMemoryBytes,
      textureMemoryBytes: this.textureMemoryBytes,
      totalGpuMemoryBytes: this.geometryMemoryBytes + this.textureMemoryBytes,
    };
  }
}
