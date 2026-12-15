import { Engine, type ViewportMetrics } from '@ure/core';
import { RENDERER_TOKEN } from '@ure/renderer-core';

// Only injected by the device harness. No change to the game's entry point.
function describeViewport(vp: ViewportMetrics) {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.append(el);
  const style = getComputedStyle(el);
  const cssInsets = [
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
  ].map((v) => parseFloat(v));
  el.remove();
  return {
    logical: [vp.logicalWidth, vp.logicalHeight],
    safe: [vp.safeWidth, vp.safeHeight],
    physical: [vp.physicalWidth, vp.physicalHeight],
    dpr: vp.devicePixelRatio,
    effectiveDpr: vp.effectiveDpr,
    scale: vp.renderScale,
    orientation: vp.orientation,
    cssInsets,
    engineInsets: vp.safeArea,
  };
}

function adapter(backend: string) {
  if (backend === 'webgpu') return document.getElementById('backend')?.title || null;
  const gl = document.querySelector<HTMLCanvasElement>('#viewport')?.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
}

function summary(data: Float64Array) {
  if (!data.length) return null;
  const sorted = data.slice().sort();
  const percentile = (q: number) => Number(sorted[Math.ceil(sorted.length * q) - 1]?.toFixed(3));
  return {
    count: data.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: percentile(1),
  };
}

export function measure(seconds: number) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 900)
    throw Error('Expected 1–900 seconds');
  const warmup = 60;
  const capacity = seconds * 360 + 1;
  const intervals = new Float64Array(capacity),
    cpu = new Float64Array(capacity),
    gpu = new Float64Array(capacity);
  const query = new URLSearchParams(location.search);
  const requested = query.get('backend') ?? 'webgl2';
  const errors: string[] = [];
  const recordError = (message: string) => {
    if (errors.length < 8) errors.push(message);
  };
  window.addEventListener('error', (e) => recordError(e.message));
  window.addEventListener('unhandledrejection', (e) => recordError(String(e.reason)));
  const start = Engine.prototype.start;
  return new Promise((resolve, reject) => {
    Engine.prototype.start = function () {
      Engine.prototype.start = start;
      const renderer = this.resolve(RENDERER_TOKEN);
      const backend = renderer.backend.backendId;
      const profile = this.getQualityProfile();
      const initial = this.getViewport();
      const viewport = describeViewport(initial);
      const hardware = adapter(backend);
      const tick = this.tick;
      let frames = 0,
        count = 0,
        readbacks = 0,
        elapsed = 0,
        over = 0,
        long = 0,
        peakBytes = 0,
        empty = 0;
      let firstFrameMs = 0;
      const startedAt = new Date().toISOString();
      const changed = () => {
        if (document.hidden) stop('Backgrounded during measurement');
      };
      const stop = (reason?: string) => {
        this.tick = tick;
        document.removeEventListener('visibilitychange', changed);
        if (reason) reject(Error(reason));
      };
      document.addEventListener('visibilitychange', changed);
      this.tick = function (dt) {
        const result = tick.call(this, dt);
        const vp = this.getViewport();
        if (
          document.hidden ||
          vp.logicalWidth !== initial.logicalWidth ||
          vp.logicalHeight !== initial.logicalHeight ||
          vp.safeArea.top !== initial.safeArea.top ||
          vp.safeArea.right !== initial.safeArea.right ||
          vp.safeArea.bottom !== initial.safeArea.bottom ||
          vp.safeArea.left !== initial.safeArea.left ||
          vp.devicePixelRatio !== initial.devicePixelRatio
        ) {
          stop('Visibility, viewport or DPR changed. Restart in a stable orientation.');
          return result;
        }
        frames++;
        if (frames === 1) firstFrameMs = Math.round(performance.now());
        if (frames <= warmup) return result;
        const stats = renderer.stats;
        const ms = result.rawDeltaTime * 1000;
        intervals[count] = ms;
        cpu[count] = stats.renderSubmitTimeMs;
        if (stats.gpuFrameTimeMs !== null && stats.gpuTimingSupported)
          gpu[readbacks++] = stats.gpuFrameTimeMs;
        if (ms > profile.targetFrameTimeMs) over++;
        if (ms > 50) long++;
        if (stats.drawCalls === 0) empty++;
        peakBytes = Math.max(peakBytes, stats.geometryMemoryBytes + stats.textureMemoryBytes);
        elapsed += ms;
        count++;
        if (elapsed >= seconds * 1000) {
          stop();
          const data = intervals.subarray(0, count);
          const label = document.getElementById('backend')?.textContent;
          resolve({
            startedAt,
            userAgent: navigator.userAgent,
            requested,
            backend,
            label,
            hardware,
            quality: profile.tier,
            targetMs: profile.targetFrameTimeMs,
            viewport,
            finalViewport: describeViewport(vp),
            firstFrameMs,
            warmup,
            elapsedMs: Math.round(elapsed),
            intervalsMs: summary(data),
            first300: summary(data.subarray(0, 300)),
            last300: summary(data.subarray(-300)),
            overBudget: over,
            above50ms: long,
            cpuSubmitMs: summary(cpu.subarray(0, count)),
            gpuPassMs: summary(gpu.subarray(0, readbacks)),
            peakGeometryAndTextureBytes: peakBytes,
            emptyFrames: empty,
            errors,
          });
        } else if (count >= capacity) stop('Frame sample buffer full');
        return result;
      };
      start.call(this);
    };
  });
}
