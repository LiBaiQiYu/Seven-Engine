import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const appPkg = new URL('../apps/the-seven-world/package.json', import.meta.url);
const appDir = dirname(fileURLToPath(appPkg));
const distDir = join(appDir, 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

function findChrome() {
  const chrome =
    process.env.CHROME_PATH ||
    [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
    ].find((p) => existsSync(p));
  if (!chrome) throw new Error('Set CHROME_PATH to a Chrome or Edge executable.');
  return chrome;
}

const PROBE_SCRIPT = `
(function () {
  const marks = {};
  const details = {};
  const errors = [];
  const recordError = (msg) => {
    if (errors.length < 10) errors.push(String(msg));
  };
  window.addEventListener('error', (e) => recordError(e.message || 'window.error'));
  window.addEventListener('unhandledrejection', (e) => recordError(e.reason || 'unhandledrejection'));

  function mergeIntervalUnion(entries) {
    const spans = entries
      .map((e) => [e.startTime, e.responseEnd])
      .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e >= s)
      .sort((a, b) => a[0] - b[0]);
    if (!spans.length) return { count: 0, unionMs: 0, firstStartMs: 0, lastEndMs: 0 };
    let unionMs = 0;
    let curStart = spans[0][0];
    let curEnd = spans[0][1];
    for (let i = 1; i < spans.length; i++) {
      const [s, e] = spans[i];
      if (s <= curEnd) {
        if (e > curEnd) curEnd = e;
      } else {
        unionMs += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    unionMs += curEnd - curStart;
    return {
      count: spans.length,
      unionMs: Number(unionMs.toFixed(2)),
      firstStartMs: Number(spans[0][0].toFixed(2)),
      lastEndMs: Number(curEnd.toFixed(2)),
    };
  }

  let finished = false;
  function send(status, payload) {
    if (finished) return;
    finished = true;
    fetch('/__result/' + status, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  function diff(a, b) {
    return typeof marks[a] === 'number' && typeof marks[b] === 'number'
      ? Number((marks[b] - marks[a]).toFixed(2))
      : null;
  }

  window.__URE_STARTUP_PROBE__ = {
    mark(stage, detail) {
      marks[stage] = performance.now();
      if (detail) details[stage] = detail;
      if (stage === 'firstFrame:submit') {
        const submitMs = marks['firstFrame:submit'];
        const info = detail || {};
        requestAnimationFrame(() => {
          const visibleMs = performance.now();
          const nav = performance.getEntriesByType('navigation')[0];
          const resources = performance.getEntriesByType('resource');
          const scriptRes = resources.filter(
            (r) =>
              r.initiatorType === 'script' ||
              r.initiatorType === 'link' ||
              /\\.(m?js|ts|css)(\\?|$)/i.test(r.name) ||
              r.name.includes('/@vite/'),
          );
          const assetRes = resources.filter((r) =>
            /\\.(glb|png|bin|json)(\\?|$)/i.test(r.name),
          );
          const query = new URLSearchParams(location.search);
          const requested = query.get('backend') || 'webgl2';
          const backend = String(info.backend || '');
          const nonEmpty =
            Number(info.drawCalls || 0) > 0 &&
            Number(info.triangles || 0) > 0 &&
            info.overlayHidden === true;
          const payload = {
            startedAt: new Date().toISOString(),
            userAgent: navigator.userAgent,
            requested,
            backend,
            label: String(info.label || ''),
            hardware: info.hardware ?? null,
            fallback: backend !== requested,
            nonEmpty,
            drawCalls: Number(info.drawCalls || 0),
            triangles: Number(info.triangles || 0),
            renderSubmitTimeMs: Number(Number(info.renderSubmitTimeMs || 0).toFixed(2)),
            firstFrameSubmitMs: Number(submitMs.toFixed(2)),
            firstVisibleFrameMs: Number(visibleMs.toFixed(2)),
            navigation: nav
              ? {
                  responseEndMs: Number(nav.responseEnd.toFixed(2)),
                  domInteractiveMs: Number(nav.domInteractive.toFixed(2)),
                  domContentLoadedMs: Number(nav.domContentLoadedEventEnd.toFixed(2)),
                }
              : null,
            resources: {
              scripts: mergeIntervalUnion(scriptRes),
              assets: mergeIntervalUnion(assetRes),
            },
            stagesMs: {
              toBootstrapStart:
                typeof marks['bootstrap:start'] === 'number'
                  ? Number(marks['bootstrap:start'].toFixed(2))
                  : null,
              sceneJson: diff('sceneJson:start', 'sceneJson:end'),
              backendAndCoreInit: diff('engineInit:start', 'gameInit:start'),
              terrain: diff('terrain:start', 'terrain:end'),
              buildings: diff('buildings:start', 'buildings:end'),
              waterAtmoAnim: diff('waterAtmoAnim:start', 'waterAtmoAnim:end'),
              vegetation: diff('vegetation:start', 'vegetation:end'),
              minions: diff('minions:start', 'minions:end'),
              hero: diff('hero:start', 'hero:end'),
              gameInitTotal: diff('gameInit:start', 'overlayHidden'),
              engineInitTotal: diff('engineInit:start', 'engineInit:end'),
              startToFirstSubmit: diff('engineStart:before', 'firstFrame:submit'),
              submitToVisibleRaf: Number((visibleMs - submitMs).toFixed(2)),
            },
            errors,
          };
          const ok = nonEmpty && errors.length === 0 && backend === requested;
          send(ok ? 'pass' : 'fail', payload);
        });
      }
    },
  };
})();
`;

async function startDevServer(onResult) {
  const require = createRequire(appPkg);
  const { createServer } = await import(pathToFileURL(require.resolve('vite')));
  const server = await createServer({
    root: appDir,
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false, hmr: false },
    plugins: [
      {
        name: 'ure-first-frame-probe',
        transformIndexHtml() {
          return [{ tag: 'script', children: PROBE_SCRIPT, injectTo: 'head-prepend' }];
        },
        configureServer(vite) {
          vite.middlewares.use('/__result', (req, res) => {
            let body = '';
            req.on('data', (chunk) => {
              body += chunk;
            });
            req.on('end', () => {
              res.end();
              onResult(req.url === '/pass', body);
            });
          });
        },
      },
    ],
  });
  await server.listen();
  return {
    baseUrl: server.resolvedUrls.local[0],
    close: () => server.close(),
  };
}

async function startProdServer(onResult) {
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error(
      'Missing apps/the-seven-world/dist/index.html. Run pnpm game:seven-world:build first.',
    );
  }
  const rawHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  const injectedHtml = rawHtml.replace('<head>', `<head><script>${PROBE_SCRIPT}</script>`);
  const server = createHttpServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/__result/')) {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        res.statusCode = 200;
        res.end();
        onResult(reqUrl.pathname === '/__result/pass', body);
      });
      return;
    }
    if (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(injectedHtml);
      return;
    }
    const rel = reqUrl.pathname.replace(/^\/+/, '');
    const filePath = resolve(distDir, rel);
    if (!filePath.startsWith(distDir) || !existsSync(filePath)) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    const ext = extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.end(readFileSync(filePath));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/`,
    close: () => new Promise((r) => server.close(r)),
  };
}

async function runSinglePage(chrome, baseUrl, backend, profileDir, pendingSlot, timeoutMs = 45000) {
  const { promise, resolve, reject } = Promise.withResolvers();
  pendingSlot.resolve = resolve;
  pendingSlot.reject = reject;
  const url = new URL(`index.html?backend=${backend}`, baseUrl).href;
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=' + profileDir,
      '--window-size=1440,900',
      url,
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  let timer;
  try {
    browser.on('error', reject);
    browser.once('exit', (code) => reject(new Error('Browser closed early: ' + code)));
    timer = setTimeout(
      () => reject(new Error('Timed out waiting for first frame: ' + url)),
      timeoutMs,
    );
    const raw = await promise;
    return JSON.parse(raw);
  } finally {
    clearTimeout(timer);
    pendingSlot.resolve = null;
    pendingSlot.reject = null;
    if (browser.exitCode === null && browser.pid) {
      await new Promise((done) => {
        browser.once('exit', done);
        browser.kill();
      });
    }
  }
}

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function summarizeGroup(runs) {
  const pick = (fn) => runs.map(fn).filter((v) => typeof v === 'number');
  const med = (arr) => (arr.length ? Number(median(arr).toFixed(1)) : null);
  return {
    count: runs.length,
    firstFrameSubmitMs: {
      median: med(pick((r) => r.firstFrameSubmitMs)),
      min: Math.min(...pick((r) => r.firstFrameSubmitMs)),
      max: Math.max(...pick((r) => r.firstFrameSubmitMs)),
    },
    firstVisibleFrameMs: {
      median: med(pick((r) => r.firstVisibleFrameMs)),
      min: Math.min(...pick((r) => r.firstVisibleFrameMs)),
      max: Math.max(...pick((r) => r.firstVisibleFrameMs)),
    },
    stagesMedianMs: {
      toBootstrapStart: med(pick((r) => r.stagesMs.toBootstrapStart)),
      sceneJson: med(pick((r) => r.stagesMs.sceneJson)),
      backendAndCoreInit: med(pick((r) => r.stagesMs.backendAndCoreInit)),
      terrain: med(pick((r) => r.stagesMs.terrain)),
      buildings: med(pick((r) => r.stagesMs.buildings)),
      waterAtmoAnim: med(pick((r) => r.stagesMs.waterAtmoAnim)),
      vegetation: med(pick((r) => r.stagesMs.vegetation)),
      minions: med(pick((r) => r.stagesMs.minions)),
      hero: med(pick((r) => r.stagesMs.hero)),
      startToFirstSubmit: med(pick((r) => r.stagesMs.startToFirstSubmit)),
      renderSubmitTimeMs: med(pick((r) => r.renderSubmitTimeMs)),
      scriptsUnionMs: med(pick((r) => r.resources.scripts.unionMs)),
      assetsUnionMs: med(pick((r) => r.resources.assets.unionMs)),
    },
    fallbacks: runs.filter((r) => r.fallback).length,
    errors: runs.reduce((acc, r) => acc + r.errors.length, 0),
  };
}

const chrome = findChrome();
const rounds = Number(process.env.URE_FIRST_FRAME_ROUNDS || 5);
const outArgIdx = process.argv.indexOf('--out');
const outPath =
  outArgIdx !== -1 && process.argv[outArgIdx + 1]
    ? resolve(root, process.argv[outArgIdx + 1])
    : null;

const allRuns = [];
const summary = {};

for (const mode of ['dev', 'prod']) {
  const pendingSlot = { resolve: null, reject: null };
  const onResult = (ok, body) => {
    if (ok) pendingSlot.resolve?.(body);
    else pendingSlot.reject?.(new Error(body));
  };
  const srv = mode === 'dev' ? await startDevServer(onResult) : await startProdServer(onResult);
  const warmProfiles = {
    webgl2: mkdtempSync(join(tmpdir(), `ure-ff-warm-${mode}-webgl2-`)),
    webgpu: mkdtempSync(join(tmpdir(), `ure-ff-warm-${mode}-webgpu-`)),
  };

  try {
    for (const cache of ['cold', 'warm']) {
      if (cache === 'warm') {
        // Populate HTTP + GPU shader disk cache once per backend before timed warm rounds.
        for (const b of ['webgl2', 'webgpu']) {
          await runSinglePage(chrome, srv.baseUrl, b, warmProfiles[b], pendingSlot);
        }
      }
      for (let round = 1; round <= rounds; round++) {
        // Swap backend startup order every round to eliminate order bias.
        const order = round % 2 === 1 ? ['webgl2', 'webgpu'] : ['webgpu', 'webgl2'];
        for (const [orderIdx, backend] of order.entries()) {
          const profile =
            cache === 'cold'
              ? mkdtempSync(join(tmpdir(), `ure-ff-cold-${mode}-${backend}-`))
              : warmProfiles[backend];
          try {
            const sample = await runSinglePage(chrome, srv.baseUrl, backend, profile, pendingSlot);
            const record = {
              mode,
              cache,
              round,
              orderInRound: orderIdx + 1,
              pairOrder: order.join('->'),
              ...sample,
            };
            allRuns.push(record);
            console.log(
              `[${mode}/${cache}] r${round} #${orderIdx + 1} ${backend} -> submit=${record.firstFrameSubmitMs}ms visible=${record.firstVisibleFrameMs}ms (bootstrap=${record.stagesMs.toBootstrapStart}ms, backendInit=${record.stagesMs.backendAndCoreInit}ms, terrain=${record.stagesMs.terrain}ms, buildings=${record.stagesMs.buildings}ms, firstSubmit=${record.stagesMs.startToFirstSubmit}ms)`,
            );
          } finally {
            if (cache === 'cold') {
              rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
            }
          }
        }
      }
    }
  } finally {
    await srv.close();
    rmSync(warmProfiles.webgl2, { recursive: true, force: true, maxRetries: 5 });
    rmSync(warmProfiles.webgpu, { recursive: true, force: true, maxRetries: 5 });
  }
}

for (const mode of ['dev', 'prod']) {
  for (const cache of ['cold', 'warm']) {
    for (const backend of ['webgl2', 'webgpu']) {
      const key = `${mode}_${cache}_${backend}`;
      summary[key] = summarizeGroup(
        allRuns.filter((r) => r.mode === mode && r.cache === cache && r.backend === backend),
      );
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  viewport: '1440x900',
  dpr: 1,
  roundsPerCell: rounds,
  totalRuns: allRuns.length,
  summary,
  runs: allRuns,
};

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));

if (outPath) {
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Saved report to', outPath);
}
