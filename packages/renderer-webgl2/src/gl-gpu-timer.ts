/**
 * Non-blocking WebGL2 Hardware GPU Pass Timer using `EXT_disjoint_timer_query_webgl2` (ADR-0019).
 *
 * Uses a pooled ring of `WebGLQuery` objects and polls only `QUERY_RESULT_AVAILABLE` from
 * previously completed frames so the CPU/GPU pipeline NEVER stalls. Gracefully degrades to
 * `supported = false` when the extension is unavailable or disabled by browser privacy policy.
 */

interface ExtDisjointTimerQueryWebGL2 {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

interface PendingPassQuery {
  readonly query: WebGLQuery;
  readonly passName: string;
  readonly frameId: number;
}

export class GlGpuTimer {
  private ext: ExtDisjointTimerQueryWebGL2 | null = null;
  private readonly freeQueries: WebGLQuery[] = [];
  private readonly pendingQueries: PendingPassQuery[] = [];
  private readonly latestPassMs = new Map<string, number>();
  private readonly frameAccumMs = new Map<string, number>();

  private activeQuery: WebGLQuery | null = null;
  private activePassName: string | null = null;
  private currentFrameId = 0;
  private lastResolvedFrameId = -1;
  private lastFrameTotalMs: number | null = null;
  private readonly maxPendingQueries = 64;

  public get supported(): boolean {
    return this.ext !== null;
  }

  public initialize(gl: WebGL2RenderingContext): boolean {
    if (
      typeof gl.getExtension !== 'function' ||
      typeof gl.createQuery !== 'function' ||
      typeof gl.beginQuery !== 'function' ||
      typeof gl.endQuery !== 'function' ||
      typeof gl.getQueryParameter !== 'function'
    ) {
      this.ext = null;
      return false;
    }
    const raw = gl.getExtension(
      'EXT_disjoint_timer_query_webgl2',
    ) as Partial<ExtDisjointTimerQueryWebGL2> | null;
    if (
      raw &&
      typeof raw.TIME_ELAPSED_EXT === 'number' &&
      typeof raw.GPU_DISJOINT_EXT === 'number'
    ) {
      this.ext = {
        TIME_ELAPSED_EXT: raw.TIME_ELAPSED_EXT,
        GPU_DISJOINT_EXT: raw.GPU_DISJOINT_EXT,
      };
      return true;
    }
    this.ext = null;
    return false;
  }

  /** Poll completed queries from prior frames without blocking and advance frame ID. */
  public beginFrame(gl: WebGL2RenderingContext): void {
    this.currentFrameId++;
    const ext = this.ext;
    if (!ext) return;

    const disjoint = Boolean(gl.getParameter(ext.GPU_DISJOINT_EXT));
    if (disjoint) {
      // Discard in-flight timings corrupted by GPU frequency scaling / thermal throttling
      while (this.pendingQueries.length > 0) {
        const p = this.pendingQueries.shift();
        if (p) this.freeQueries.push(p.query);
      }
      return;
    }

    let resolvedFrame = -1;
    let i = 0;
    while (i < this.pendingQueries.length) {
      const entry = this.pendingQueries[i];
      if (!entry) break;
      const available = Boolean(gl.getQueryParameter(entry.query, gl.QUERY_RESULT_AVAILABLE));
      if (!available) break;

      const ns = Number(gl.getQueryParameter(entry.query, gl.QUERY_RESULT) ?? 0);
      const ms = Math.max(0, ns * 1e-6);

      if (resolvedFrame !== entry.frameId) {
        if (resolvedFrame >= 0) this.commitResolvedFrame(resolvedFrame);
        this.frameAccumMs.clear();
        resolvedFrame = entry.frameId;
      }
      this.frameAccumMs.set(entry.passName, (this.frameAccumMs.get(entry.passName) ?? 0) + ms);

      this.freeQueries.push(entry.query);
      i++;
    }

    if (i > 0) {
      this.pendingQueries.splice(0, i);
      if (resolvedFrame >= 0) {
        this.commitResolvedFrame(resolvedFrame);
      }
    }
  }

  public beginPass(gl: WebGL2RenderingContext, passName: string): void {
    const ext = this.ext;
    if (!ext || this.activeQuery !== null) return;
    if (this.pendingQueries.length >= this.maxPendingQueries) return;

    const query = this.freeQueries.pop() ?? gl.createQuery();
    if (!query) return;

    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.activeQuery = query;
    this.activePassName = passName;
  }

  public endPass(gl: WebGL2RenderingContext): void {
    const ext = this.ext;
    if (!ext || !this.activeQuery || !this.activePassName) return;

    gl.endQuery(ext.TIME_ELAPSED_EXT);
    this.pendingQueries.push({
      query: this.activeQuery,
      passName: this.activePassName,
      frameId: this.currentFrameId,
    });
    this.activeQuery = null;
    this.activePassName = null;
  }

  public getPassTimings(): ReadonlyMap<string, number> | null {
    return this.ext ? this.latestPassMs : null;
  }

  public getLastFrameTimeMs(): number | null {
    return this.ext ? this.lastFrameTotalMs : null;
  }

  public clearWithoutDelete(): void {
    this.ext = null;
    this.freeQueries.length = 0;
    this.pendingQueries.length = 0;
    this.latestPassMs.clear();
    this.frameAccumMs.clear();
    this.activeQuery = null;
    this.activePassName = null;
    this.lastFrameTotalMs = null;
    this.lastResolvedFrameId = -1;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl && typeof gl.deleteQuery === 'function') {
      if (this.activeQuery) {
        if (this.ext) gl.endQuery(this.ext.TIME_ELAPSED_EXT);
        gl.deleteQuery(this.activeQuery);
      }
      for (const q of this.freeQueries) gl.deleteQuery(q);
      for (const p of this.pendingQueries) gl.deleteQuery(p.query);
    }
    this.clearWithoutDelete();
  }

  private commitResolvedFrame(frameId: number): void {
    if (frameId < this.lastResolvedFrameId) return;
    this.lastResolvedFrameId = frameId;
    this.latestPassMs.clear();
    let total = 0;
    for (const [name, ms] of this.frameAccumMs.entries()) {
      this.latestPassMs.set(name, ms);
      total += ms;
    }
    this.lastFrameTotalMs = total;
  }
}
