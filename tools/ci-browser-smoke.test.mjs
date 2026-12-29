import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBrowserLaunchArgs, resolveChromeExecutable } from './browser-check.mjs';
import {
  buildSmokeReport,
  classifySmokeError,
  evaluatePlaygroundSmoke,
  formatSmokeSummaryMarkdown,
} from './ci-browser-smoke-model.mjs';

test('resolveChromeExecutable prefers CHROME_PATH and detects Linux/Windows fallbacks', () => {
  assert.equal(
    resolveChromeExecutable({ CHROME_PATH: '/custom/chrome' }, (p) => p === '/custom/chrome'),
    '/custom/chrome',
  );
  assert.equal(
    resolveChromeExecutable({ CHROME_PATH: '/missing/chrome' }, () => false),
    null,
  );
  assert.equal(
    resolveChromeExecutable({}, (p) => p === '/usr/bin/chromium'),
    '/usr/bin/chromium',
  );
  assert.equal(
    resolveChromeExecutable({}, () => false),
    null,
  );
});

test('buildBrowserLaunchArgs enables SwiftShader WebGL2/WebGPU and Linux CI sandbox flags', () => {
  const args = buildBrowserLaunchArgs({
    url: 'http://127.0.0.1:1234/parity.html',
    profile: '/tmp/profile',
    software: true,
    noSandbox: true,
    platform: 'linux',
  });
  assert.ok(args.includes('--headless=new'));
  assert.ok(args.includes('--use-gl=angle'));
  assert.ok(args.includes('--use-angle=swiftshader'));
  assert.ok(args.includes('--enable-unsafe-swiftshader'));
  assert.ok(args.includes('--enable-unsafe-webgpu'));
  assert.ok(args.includes('--enable-features=Vulkan'));
  assert.ok(args.includes('--no-sandbox'));
  assert.ok(args.includes('--disable-setuid-sandbox'));
  assert.equal(args.at(-1), 'http://127.0.0.1:1234/parity.html');
});

test('classifySmokeError separates environment limitations from true regressions', () => {
  assert.equal(
    classifySmokeError(new Error('Set CHROME_PATH to a Chrome or Edge executable.')),
    'env-limitation',
  );
  assert.equal(
    classifySmokeError(new Error('Browser closed: 1\nNo usable sandbox!')),
    'env-limitation',
  );
  assert.equal(
    classifySmokeError(new Error('Software WebGPU adapter unavailable: 没有可用的 WebGPU 适配器')),
    'env-limitation',
  );
  assert.equal(
    classifySmokeError(new Error('WGSL validation failed: invalid binding')),
    'regression',
  );
  assert.equal(
    classifySmokeError(new Error('Playground pixel mismatch 1.2500% > 0.5%')),
    'regression',
  );
});

test('evaluatePlaygroundSmoke validates dual-backend subset parity and catches frozen/drifted toggles', () => {
  const good = {
    consoleErrors: [],
    panels: ['WebGL2 pass', 'WebGPU pass'],
    steps: [
      {
        label: '1:initial-csm',
        state: 'pass',
        panelCount: 2,
        meshChecked: true,
        checkLiveness: false,
        sampleCount: 54,
        changedPixels: 1000,
        maxMaterialDelta: 3,
        exceed10Pct: 0.02,
      },
      {
        label: '2:csm',
        state: 'pass',
        panelCount: 2,
        meshChecked: true,
        checkLiveness: true,
        sampleCount: 54,
        changedPixels: 540,
        maxMaterialDelta: 4,
        exceed10Pct: 0.05,
      },
    ],
  };
  const evalOk = evaluatePlaygroundSmoke(good, { expectWebGpu: true });
  assert.equal(evalOk.maxMaterialDelta, 4);
  assert.equal(evalOk.worstStep, '2:csm');

  const frozen = globalThis.structuredClone(good);
  frozen.steps[1].changedPixels = 0;
  assert.throws(() => evaluatePlaygroundSmoke(frozen, { expectWebGpu: true }), /no visible effect/);

  const drifted = globalThis.structuredClone(good);
  drifted.steps[1].exceed10Pct = 0.85;
  assert.throws(() => evaluatePlaygroundSmoke(drifted, { expectWebGpu: true }), /pixel mismatch/);
});

test('buildSmokeReport never claims hardware GPU verification and formats Step Summary Markdown', () => {
  const report = buildSmokeReport({
    p11: {
      status: 'pass',
      result: {
        bundles: { dual: { gzipBytes: 80963 } },
        hardware: {
          autoBackend: 'webgpu',
          devices: { webgl2: 'ANGLE (Google, SwiftShader driver)', webgpu: 'google swiftshader' },
          parity: { webgpuVsWebgl2: { maxDiff: 7, exceed10Pct: 0 } },
        },
      },
    },
    playground: {
      status: 'pass',
      result: {
        mode: 'both',
        stepCount: 6,
        maxMaterialDelta: 4,
        worstExceed10Pct: 0.01,
        worstStep: '3:terrain',
        steps: [
          {
            label: '3:terrain',
            state: 'pass',
            changedPixels: 999,
            maxMaterialDelta: 4,
            exceed10Pct: 0.01,
          },
        ],
      },
    },
    chromeVersion: 'Google Chrome 159.0.0.0',
    platform: 'linux',
  });
  assert.equal(report.executionEnvironment, 'software-swiftshader');
  assert.equal(report.hardwareGpuVerified, false);
  assert.equal(report.failureClassification, 'none');

  const md = formatSmokeSummaryMarkdown(report);
  assert.ok(md.includes('software-swiftshader'));
  assert.ok(md.includes('device-coverage-matrix.md'));
  assert.ok(md.includes('3:terrain'));
  assert.ok(md.includes('PASS'));
});
