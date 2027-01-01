#!/usr/bin/env node
/**
 * Real-browser Seven World benchmark & canonical 5-viewpoint screenshot capture.
 *
 * Uses `runBrowserCheck` with an injected `ForwardRenderer.prototype.renderFrame` hook so
 * WebGPU/WebGL2 drawing buffers are captured cleanly before swap-chain presentation.
 *
 *   node tools/bench-seven-world.mjs --tag before --backend webgpu --json dist/sw-bench-before-webgpu.json
 */

import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL, URLSearchParams } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const tag = getArg('--tag', 'run');
const backend = getArg('--backend', 'webgpu');
const quality = getArg('--quality', '');
const drsArg = getArg('--drs', '');
const warmMode = args.includes('--warm');
const overlay = getArg('--overlay', 'none');
const jsonPath = getArg('--json', '');
const defaultOut = path.join(
  'C:/Users/62507/.gemini/antigravity/brain/d1b821a3-6f2d-4cb2-a5d1-0ab306ea5550/seven-world-polish',
  tag,
);
const outDir = getArg('--out-dir', defaultOut);
const appUrl = new URL('../apps/seven-world/package.json', import.meta.url);
const packagesRoot = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');

const qs = new URLSearchParams({ debug: '1' });
if (backend === 'webgl2') qs.set('backend', 'webgl2');
if (quality) qs.set('quality', quality);
if (drsArg === '0' || drsArg === '1') qs.set('drs', drsArg);

const VIEWPOINTS = [
  { id: 'radiant_base', x: -112, z: 0, dayNight: 'day' },
  { id: 'mid_river_day', x: 0, z: 0, dayNight: 'day' },
  { id: 'dire_tower_lava', x: 58, z: 0, dayNight: 'day' },
  { id: 'brush_cliff_edge', x: -26, z: -7, dayNight: 'day' },
  { id: 'mid_river_night', x: 0, z: 0, dayNight: 'night' },
];

const runner = `
import { ForwardRenderer } from '/@fs/${packagesRoot}renderer-core/src/index.ts';

const WARM_MODE = ${JSON.stringify(warmMode)};
const VIEWPOINTS = ${JSON.stringify(VIEWPOINTS)};
const pageStart = performance.now();
const consoleErrors = [];
const webgpuErrors = [];
const initLogs = [];
let initCompleteMs = null;
let totalCreateMs = null;
let firstNonBlackMs = null;
let iblMs = null;
let iblSource = null;
let texBakeMs = null;
let texCacheHits = null;
let texCacheTotal = null;
let texWorkers = null;

const origInfo = console.info.bind(console);
console.info = (...items) => {
  const txt = items.map(String).join(' ');
  if (txt.includes('[SevenWorld]')) {
    initLogs.push(txt);
    const mInit = txt.match(/init complete in (\\d+)ms/);
    if (mInit) initCompleteMs = Number(mInit[1]);
    const mCreate = txt.match(/total ArenaRenderer\\.create: (\\d+)ms/);
    if (mCreate) totalCreateMs = Number(mCreate[1]);
    const mIbl = txt.match(/ibl=(\\d+)ms\\[([^\\]]+)\\]/);
    if (mIbl) {
      iblMs = Number(mIbl[1]);
      iblSource = mIbl[2];
    }
    const mTex = txt.match(/texBake=(\\d+)ms\\[hits=(\\d+)\\/(\\d+), workers=(\\d+)\\]/);
    if (mTex) {
      texBakeMs = Number(mTex[1]);
      texCacheHits = Number(mTex[2]);
      texCacheTotal = Number(mTex[3]);
      texWorkers = Number(mTex[4]);
    }
  }
  origInfo(...items);
};

const origError = console.error.bind(console);
console.error = (...items) => {
  const txt = items.map(String).join(' ');
  consoleErrors.push(txt);
  if (txt.includes('[SevenWorld WebGPU]')) webgpuErrors.push(txt);
  origError(...items);
};

const send = (status, body) => fetch('/__result/' + status, { method: 'POST', body });
const fail = (err) => send('fail', String(err && err.stack ? err.stack : err));
addEventListener('error', (e) => consoleErrors.push('window.error: ' + e.message));
addEventListener('unhandledrejection', (e) => consoleErrors.push('unhandledrejection: ' + String(e.reason)));

const origRenderFrame = ForwardRenderer.prototype.renderFrame;
let lastFrameStats = null;
let captureRequest = null;
let captureResult = null;
let firstFrameSeen = false;
const sampleCanvas = document.createElement('canvas');
sampleCanvas.width = 16;
sampleCanvas.height = 16;
const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

ForwardRenderer.prototype.renderFrame = function (...renderArgs) {
  const res = origRenderFrame.apply(this, renderArgs);
  lastFrameStats = {
    triangles: res.triangles,
    drawCalls: res.drawCalls,
    lines: res.lines,
    shadowDrawCalls: res.shadowDrawCalls,
    submittedObjects: res.submittedObjects,
    culledObjects: res.culledObjects,
    renderSubmitTimeMs: Number((res.renderSubmitTimeMs ?? 0).toFixed(3)),
    gpuFrameTimeMs: res.gpuFrameTimeMs ?? null,
    lodSelections: res.lodSelections ?? 0,
  };
  const canvas = document.getElementById('viewport-canvas');
  if (!firstFrameSeen && canvas && canvas.width > 0 && canvas.height > 0) {
    try {
      sampleCtx.drawImage(canvas, 0, 0, 16, 16);
      const px = sampleCtx.getImageData(0, 0, 16, 16).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
      if (sum > 200) {
        firstFrameSeen = true;
        firstNonBlackMs = Math.round(performance.now() - pageStart);
      }
    } catch {
      // Ignore transient capture errors during context setup.
    }
  }
  if (captureRequest && canvas && canvas.width > 0 && canvas.height > 0) {
    captureResult = canvas.toDataURL('image/png');
    captureRequest = null;
  }
  return res;
};

const raf = () => new Promise((r) => requestAnimationFrame(r));

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx];
}

async function run() {
  const deadline = performance.now() + 90000;
  while (!window.__sevenWorldDebug && performance.now() < deadline) {
    await raf();
  }
  if (!window.__sevenWorldDebug) throw new Error('Timed out waiting for __sevenWorldDebug');
  const { renderer } = window.__sevenWorldDebug;

  if (WARM_MODE && !sessionStorage.getItem('sw_bench_warm_pass')) {
    for (let i = 0; i < 6; i++) await raf();
    const coldMetrics = {
      initCompleteMs,
      totalCreateMs,
      firstNonBlackMs,
      iblMs,
      iblSource,
      texBakeMs,
      texCacheHits,
      texCacheTotal,
      texWorkers,
      initLogs,
      consoleErrors,
      webgpuErrors,
    };
    sessionStorage.setItem('sw_bench_cold_metrics', JSON.stringify(coldMetrics));
    sessionStorage.setItem('sw_bench_warm_pass', '1');
    location.reload();
    return;
  }
  let coldStartup = null;
  if (WARM_MODE) {
    try {
      coldStartup = JSON.parse(sessionStorage.getItem('sw_bench_cold_metrics') || 'null');
    } catch {
      coldStartup = null;
    }
    sessionStorage.removeItem('sw_bench_warm_pass');
    sessionStorage.removeItem('sw_bench_cold_metrics');
  }

  // Hide the boot loader once scene is ready so screenshots show the unobstructed viewport.
  for (let i = 0; i < 30; i++) await raf();
  const loader = document.getElementById('sw-loader');
  if (loader) {
    loader.style.display = 'none';
  }
  for (let i = 0; i < 10; i++) await raf();
  if (typeof renderer.resetHitchTelemetry === 'function') {
    renderer.resetHitchTelemetry();
  }

  const views = [];
  let panMaxFrameMs = 0;
  let panHitch33 = 0;
  let panHitch50 = 0;
  if (typeof renderer.setOverlayMode === 'function') {
    renderer.setOverlayMode(${JSON.stringify(overlay)});
  }
  for (const vp of VIEWPOINTS) {
    renderer.setDayNightMode(vp.dayNight);
    if (typeof renderer.focusCamera === 'function') {
      renderer.focusCamera(vp.x, vp.z);
    } else {
      const y = renderer.cameraController.target.y;
      renderer.cameraController.focusOn({ x: vp.x, y, z: vp.z });
    }
    // Let camera settle, CSM cascades update, and shaders stabilize while counting real pan frames.
    let panPrev = performance.now();
    for (let i = 0; i < 24; i++) {
      await raf();
      const now = performance.now();
      const frameDt = now - panPrev;
      panPrev = now;
      // Skip i === 0 (directly follows previous viewpoint's synchronous toDataURL PNG encode).
      if (i >= 1) {
        if (frameDt > panMaxFrameMs) panMaxFrameMs = frameDt;
        if (frameDt > 33.4) panHitch33++;
        if (frameDt > 50.0) panHitch50++;
      }
    }

    const deltas = [];
    const submitTimes = [];
    const gpuTimes = [];
    let prev = performance.now();
    for (let i = 0; i < 40; i++) {
      await raf();
      const now = performance.now();
      const frameDt = now - prev;
      deltas.push(frameDt);
      prev = now;
      if (frameDt > panMaxFrameMs) panMaxFrameMs = frameDt;
      if (frameDt > 33.4) panHitch33++;
      if (frameDt > 50.0) panHitch50++;
      if (lastFrameStats) {
        submitTimes.push(lastFrameStats.renderSubmitTimeMs);
        if (lastFrameStats.gpuFrameTimeMs !== null) gpuTimes.push(lastFrameStats.gpuFrameTimeMs);
      }
    }

    const sortedDt = [...deltas].sort((a, b) => a - b);
    const avgDt = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
    const medDt = percentile(sortedDt, 0.5);
    const p95Dt = percentile(sortedDt, 0.95);
    const sortedSub = [...submitTimes].sort((a, b) => a - b);
    const avgGpu =
      gpuTimes.length > 0 ? gpuTimes.reduce((a, b) => a + b, 0) / gpuTimes.length : null;

    captureResult = null;
    captureRequest = vp.id;
    let tries = 0;
    while (captureResult === null && tries < 20) {
      await raf();
      tries++;
    }
    const pngDataUrl = captureResult;
    const stats = renderer.getRenderStats();
    const diag =
      typeof renderer.getPerfDiagnostics === 'function' ? renderer.getPerfDiagnostics() : null;

    views.push({
      id: vp.id,
      dayNight: vp.dayNight,
      x: vp.x,
      z: vp.z,
      fpsAvg: Number((1000 / Math.max(0.01, avgDt)).toFixed(1)),
      fpsHud: stats.fps,
      frameMsMedian: Number(medDt.toFixed(2)),
      frameMsP95: Number(p95Dt.toFixed(2)),
      submitMsMedian: Number(percentile(sortedSub, 0.5).toFixed(3)),
      gpuFrameMsAvg: avgGpu !== null ? Number(avgGpu.toFixed(3)) : null,
      triangles: lastFrameStats ? lastFrameStats.triangles : stats.triangles,
      drawCalls: lastFrameStats ? lastFrameStats.drawCalls : stats.drawCalls,
      shadowDrawCalls: lastFrameStats ? lastFrameStats.shadowDrawCalls : null,
      submittedObjects: lastFrameStats ? lastFrameStats.submittedObjects : null,
      culledObjects: lastFrameStats ? lastFrameStats.culledObjects : null,
      lines: lastFrameStats ? lastFrameStats.lines : stats.lines,
      diagnostics: diag,
      pngDataUrl,
    });
  }

  const finalDiag =
    typeof renderer.getPerfDiagnostics === 'function' ? renderer.getPerfDiagnostics() : null;
  await send(
    'pass',
    JSON.stringify({
      backendId: renderer.backendId,
      backendLabel: renderer.backendLabel,
      canvasWidth: renderer.canvas.width,
      canvasHeight: renderer.canvas.height,
      qualityTier:
        typeof renderer.getQualityTier === 'function' ? renderer.getQualityTier() : 'legacy',
      initCompleteMs,
      totalCreateMs,
      firstNonBlackMs,
      iblMs,
      iblSource,
      texBakeMs,
      texCacheHits,
      texCacheTotal,
      texWorkers,
      coldStartup,
      hitchCount33ms: finalDiag ? finalDiag.hitchCount33ms : null,
      hitchCount50ms: finalDiag ? finalDiag.hitchCount50ms : null,
      maxFrameMs: finalDiag ? finalDiag.maxFrameMs : null,
      panHitch33,
      panHitch50,
      panMaxFrameMs: Number(panMaxFrameMs.toFixed(2)),
      initLogs,
      consoleErrors,
      webgpuErrors,
      views,
    }),
  );
}

run().catch(fail);
`;

mkdirSync(outDir, { recursive: true });
await runBrowserCheck(appUrl.href, `index.html?${qs.toString()}`, runner, 180000, '1440,900', {
  onResult(raw) {
    const data = JSON.parse(raw);
    const savedViews = [];
    for (const v of data.views) {
      const { pngDataUrl, ...metrics } = v;
      let file = null;
      if (pngDataUrl && pngDataUrl.startsWith('data:image/png;base64,')) {
        const buf = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
        file = path.join(outDir, `${v.id}.png`);
        writeFileSync(file, buf);
      }
      savedViews.push({ ...metrics, screenshot: file });
    }
    const report = {
      tag,
      requestedBackend: backend,
      requestedQuality: quality || 'default',
      backendId: data.backendId,
      backendLabel: data.backendLabel,
      canvasWidth: data.canvasWidth,
      canvasHeight: data.canvasHeight,
      qualityTier: data.qualityTier,
      initCompleteMs: data.initCompleteMs,
      totalCreateMs: data.totalCreateMs,
      firstNonBlackMs: data.firstNonBlackMs,
      iblMs: data.iblMs,
      iblSource: data.iblSource,
      texBakeMs: data.texBakeMs,
      texCacheHits: data.texCacheHits,
      texCacheTotal: data.texCacheTotal,
      texWorkers: data.texWorkers,
      coldStartup: data.coldStartup,
      hitchCount33ms: data.hitchCount33ms,
      hitchCount50ms: data.hitchCount50ms,
      maxFrameMs: data.maxFrameMs,
      panHitch33: data.panHitch33,
      panHitch50: data.panHitch50,
      panMaxFrameMs: data.panMaxFrameMs,
      initLogs: data.initLogs,
      consoleErrors: data.consoleErrors,
      webgpuErrors: data.webgpuErrors,
      views: savedViews,
    };
    if (jsonPath) {
      mkdirSync(path.dirname(path.resolve(jsonPath)), { recursive: true });
      writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    }
    console.log(
      `=== Seven World Bench [${tag}] (${data.backendLabel}, ${data.canvasWidth}x${data.canvasHeight}, quality=${data.qualityTier}) ===`,
    );
    if (data.coldStartup) {
      const c = data.coldStartup;
      console.log(
        `Cold Startup: initComplete=${c.initCompleteMs}ms | totalCreate=${c.totalCreateMs}ms | ibl=${c.iblMs}ms[${c.iblSource}] | texBake=${c.texBakeMs}ms[hits=${c.texCacheHits}/${c.texCacheTotal}, workers=${c.texWorkers}]`,
      );
      console.log(
        `Warm Reload:  initComplete=${data.initCompleteMs}ms | totalCreate=${data.totalCreateMs}ms | ibl=${data.iblMs}ms[${data.iblSource}] | texBake=${data.texBakeMs}ms[hits=${data.texCacheHits}/${data.texCacheTotal}, workers=${data.texWorkers}]`,
      );
    }
    console.log(
      `Startup: initComplete=${data.initCompleteMs}ms | totalCreate=${data.totalCreateMs}ms | firstNonBlack=${data.firstNonBlackMs}ms | panHitch33=${data.panHitch33} panHitch50=${data.panHitch50} panMax=${data.panMaxFrameMs}ms (raw incl. toDataURL: h33=${data.hitchCount33ms} h50=${data.hitchCount50ms} max=${data.maxFrameMs}ms)`,
    );
    if (data.initLogs.length > 0) {
      for (const line of data.initLogs) console.log(`  ${line}`);
    }
    for (const v of savedViews) {
      console.log(
        `  ${v.id.padEnd(18)} fps=${String(v.fpsAvg).padStart(5)} | med=${String(v.frameMsMedian).padStart(5)}ms p95=${String(v.frameMsP95).padStart(5)}ms | sub=${String(v.submitMsMedian).padStart(5)}ms gpu=${v.gpuFrameMsAvg ?? 'n/a'}ms | dc=${v.drawCalls} (sh=${v.shadowDrawCalls}) tris=${v.triangles} culled=${v.culledObjects}`,
      );
    }
    if (data.consoleErrors.length > 0 || data.webgpuErrors.length > 0) {
      console.log('Errors:', {
        consoleErrors: data.consoleErrors,
        webgpuErrors: data.webgpuErrors,
      });
    }
    console.log(`Screenshots saved to: ${outDir}`);
  },
});
