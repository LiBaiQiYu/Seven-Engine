import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { resolveChromeExecutable, runBrowserCheck } from './browser-check.mjs';
import {
  buildSmokeReport,
  classifySmokeError,
  evaluatePlaygroundSmoke,
  formatSmokeSummaryMarkdown,
} from './ci-browser-smoke-model.mjs';
import { runP11GraphicsSdk } from './graphics/test-p11-graphics-sdk.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLAYGROUND_STEPS = [null, 'csm', 'terrain', 'post', 'terrain', 'mesh'];

function buildPlaygroundRunner(expectWebGpu) {
  const expectedPanels = expectWebGpu ? 2 : 1;
  return `
async function runSmoke() {
  const stepsToRun = ${JSON.stringify(PLAYGROUND_STEPS)};
  const expectedPanels = ${expectedPanels};
  const consoleErrors = [];
  const origErr = console.error.bind(console);
  console.error = (...args) => {
    consoleErrors.push(args.map((a) => String(a)).join(' '));
    origErr(...args);
  };
  window.addEventListener('error', (e) => consoleErrors.push(String(e.error?.stack ?? e.message ?? e)));
  window.addEventListener('unhandledrejection', (e) => consoleErrors.push(String(e.reason?.stack ?? e.reason ?? e)));

  const results = [];
  let priorGl = null;
  let lastPanels = [];

  for (let idx = 0; idx < stepsToRun.length; idx++) {
    const toggle = stepsToRun[idx];
    const label = (idx + 1) + ':' + (toggle ?? 'initial-csm');
    if (toggle) {
      const input = document.getElementById(toggle);
      if (!input) throw new Error('Missing control ' + toggle);
      input.click();
    }
    for (;;) {
      await new Promise((r) => setTimeout(r, 50));
      const panels = [...document.querySelectorAll('article')];
      if (panels.some((p) => p.dataset.state === 'fail')) {
        results.push({ label, state: 'fail', detail: panels.map((p) => p.innerText).join(' / ') });
        return { steps: results, panels: panels.map((p) => p.innerText), consoleErrors };
      }
      if (panels.length === expectedPanels && panels.every((p) => p.dataset.state === 'pass')) {
        lastPanels = panels.map((p) => p.innerText);
        const meshChecked = Boolean(document.getElementById('mesh')?.checked);
        const checkLiveness = toggle === 'csm' || toggle === 'terrain' || toggle === 'post';
        const entry = {
          label,
          toggle,
          state: 'pass',
          panelCount: panels.length,
          meshChecked,
          checkLiveness,
        };
        if (meshChecked) {
          const sampleLists = panels.map((p) => (p.dataset.samples || '').split(',').filter(Boolean).map(Number));
          entry.sampleCount = sampleLists[0]?.length ?? 0;
          const canvases = panels.map((p) => p.querySelector('canvas'));
          const imgA = canvases[0].getContext('2d').getImageData(0, 0, canvases[0].width, canvases[0].height).data;
          let changed = 0;
          if (priorGl && priorGl.length === imgA.length) {
            for (let i = 0; i < imgA.length; i += 4) {
              if (
                Math.abs(imgA[i] - priorGl[i]) +
                  Math.abs(imgA[i + 1] - priorGl[i + 1]) +
                  Math.abs(imgA[i + 2] - priorGl[i + 2]) >
                5
              ) {
                changed++;
              }
            }
          }
          entry.changedPixels = priorGl ? changed : imgA.length / 4;
          priorGl = imgA;

          if (expectedPanels === 2) {
            const [a, b] = sampleLists;
            entry.maxMaterialDelta = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
            const imgB = canvases[1].getContext('2d').getImageData(0, 0, canvases[1].width, canvases[1].height).data;
            let misses = 0;
            for (let i = 0; i < imgA.length; i += 4) {
              if (
                Math.max(
                  Math.abs(imgA[i] - imgB[i]),
                  Math.abs(imgA[i + 1] - imgB[i + 1]),
                  Math.abs(imgA[i + 2] - imgB[i + 2]),
                ) > 10
              ) {
                misses++;
              }
            }
            entry.exceed10Pct = ((misses * 4) / imgA.length) * 100;
          }
        }
        results.push(entry);
        break;
      }
    }
  }
  return { steps: results, panels: lastPanels, consoleErrors };
}
runSmoke().then(
  (payload) => fetch('/__result/pass', { method: 'POST', body: JSON.stringify(payload) }),
  (err) => fetch('/__result/fail', { method: 'POST', body: String(err?.stack ?? err) }),
);
`;
}

function getArgValue(args, flag, fallback) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

function probeChromeVersion(chromePath) {
  try {
    return execFileSync(chromePath, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
  } catch {
    return chromePath;
  }
}

function writeOutputs(report, outPath, summaryPath) {
  const md = formatSmokeSummaryMarkdown(report);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  mkdirSync(dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, md, 'utf8');
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n', 'utf8');
  }
  console.log(md);
}

async function main() {
  const args = process.argv.slice(2);
  const requireWebGpu = args.includes('--require-webgpu');
  const timeout = Number(getArgValue(args, '--timeout', '120000')) || 120000;
  const outPath = getArgValue(
    args,
    '--out',
    join(ROOT, 'dist', 'ci-smoke', 'swiftshader-smoke-report.json'),
  );
  const summaryPath = getArgValue(
    args,
    '--summary',
    join(ROOT, 'dist', 'ci-smoke', 'swiftshader-smoke-summary.md'),
  );

  const chromePath = resolveChromeExecutable();
  if (!chromePath) {
    const err = 'Set CHROME_PATH to a Chrome or Edge executable.';
    const report = buildSmokeReport({
      p11: { status: 'env-limitation', error: err },
      playground: { status: 'env-limitation', error: err },
      chromeVersion: null,
      requireWebGpu,
    });
    writeOutputs(report, outPath, summaryPath);
    process.exit(2);
  }
  const chromeVersion = probeChromeVersion(chromePath);

  let p11Outcome;
  let webGpuReady = false;
  try {
    const result = await runP11GraphicsSdk({ software: true, requireWebGpu, timeout });
    webGpuReady = !result.hardware.webgpuUnavailableReason;
    p11Outcome = { status: 'pass', result };
  } catch (err) {
    p11Outcome = { status: classifySmokeError(err), error: String(err?.message ?? err) };
  }

  let playgroundOutcome;
  if (
    p11Outcome.status === 'env-limitation' &&
    /Browser closed|sandbox|display/i.test(p11Outcome.error ?? '')
  ) {
    playgroundOutcome = {
      status: 'env-limitation',
      error: `Skipped after browser launch failure: ${p11Outcome.error}`,
    };
  } else {
    const expectWebGpu = webGpuReady || requireWebGpu;
    const page = expectWebGpu ? 'parity.html?mode=both' : 'parity.html?mode=gl';
    let payload = null;
    try {
      await runBrowserCheck(
        new URL('../apps/playground/package.json', import.meta.url),
        page,
        buildPlaygroundRunner(expectWebGpu),
        timeout,
        '1440,900',
        {
          software: true,
          onResult(raw) {
            payload = JSON.parse(raw);
          },
        },
      );
      playgroundOutcome = {
        status: 'pass',
        result: evaluatePlaygroundSmoke(payload, { expectWebGpu }),
      };
    } catch (err) {
      playgroundOutcome = { status: classifySmokeError(err), error: String(err?.message ?? err) };
    }
  }

  const report = buildSmokeReport({
    p11: p11Outcome,
    playground: playgroundOutcome,
    chromeVersion,
    requireWebGpu,
  });
  writeOutputs(report, outPath, summaryPath);

  if (report.failureClassification === 'regression') process.exit(1);
  if (report.failureClassification === 'env-limitation') process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
