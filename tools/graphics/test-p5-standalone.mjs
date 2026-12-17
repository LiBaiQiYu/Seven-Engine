import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';

const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

export function checkP5Report(report) {
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.stillLife, 'fm-radio');
  assert.equal(report.triangleCount, 69872);

  // Real hardware check (no software fallback masquerading as real GPU)
  for (const key of ['webgl2', 'webgpu']) {
    const info = report.backends?.[key];
    assert.ok(info && info.device, `Missing device info for ${key}`);
    assert.ok(
      !SOFTWARE_RE.test(info.device),
      `Software device rejected for ${key}: ${info.device}`,
    );
    assert.equal(info.disposeOk, true, `${key} dispose contract failed`);
  }
  assert.deepEqual(
    report.backends.webgpu.validationErrors,
    [],
    `WebGPU validation errors: ${report.backends.webgpu.validationErrors?.join('; ')}`,
  );

  // 1. Standalone WebGL2 must be bit-exact vs legacy Engine WebGL2
  const vsEngine = report.comparisons?.standaloneGl2VsEngineGl2;
  assert.ok(vsEngine && vsEngine.activePixels > 10000, 'Empty FM radio render');
  assert.equal(
    vsEngine.maxDiff,
    0,
    `Standalone WebGL2 diverged from Engine WebGL2: maxDiff=${vsEngine.maxDiff}`,
  );
  assert.equal(vsEngine.exceed10Count, 0);

  // 2. Standalone WebGPU vs Standalone WebGL2 dual-backend parity on 69,872-tri FM radio
  const dual = report.comparisons?.standaloneGpuVsStandaloneGl2;
  assert.ok(dual && dual.activePixels > 10000, 'Empty WebGPU FM radio render');
  assert.ok(
    dual.exceed10Pct <= 0.5,
    `FM radio WebGPU vs WebGL2 exceed10Pct=${dual.exceed10Pct} (> 0.5%)`,
  );

  // 3. WebGL2 context loss & restore parity (bit-exact after resource rebuild)
  const glRec = report.comparisons?.webgl2AfterContextRestoreVsPreLoss;
  assert.ok(glRec, 'Missing WebGL2 context restore check');
  assert.equal(
    glRec.maxDiff,
    0,
    `WebGL2 post-restore diverged from pre-loss: maxDiff=${glRec.maxDiff}`,
  );
  assert.ok(
    report.backends.webgl2.states.includes('lost') &&
      report.backends.webgl2.states.includes('ready') &&
      report.backends.webgl2.states.includes('disposed'),
    `Unexpected WebGL2 lifecycle states: ${report.backends.webgl2.states}`,
  );

  // 4. WebGPU device loss & automatic recovery parity (bit-exact after fresh GPUDevice rebuild)
  const gpuRec = report.comparisons?.webgpuAfterDeviceRecoverVsPreLoss;
  assert.ok(gpuRec, 'Missing WebGPU device recovery check');
  assert.equal(
    gpuRec.maxDiff,
    0,
    `WebGPU post-recovery diverged from pre-loss: maxDiff=${gpuRec.maxDiff}`,
  );
  assert.deepEqual(
    report.backends.webgpu.states,
    ['lost', 'recovering', 'ready', 'disposed'],
    `Unexpected WebGPU recovery state sequence: ${report.backends.webgpu.states}`,
  );

  // 5. Ordered fallback on same canvas (WebGPU denied -> WebGL2)
  const fb = report.fallback;
  assert.ok(fb, 'Missing fallback check');
  assert.equal(fb.backendId, 'webgl2');
  assert.equal(fb.fallbackUsed, true);
  assert.equal(fb.disposeOk, true);
  assert.equal(fb.attempts.length, 2);
  assert.equal(fb.attempts[0].id, 'webgpu');
  assert.equal(fb.attempts[0].ok, false);
  assert.equal(fb.attempts[1].id, 'webgl2');
  assert.equal(fb.attempts[1].ok, true);
  assert.equal(
    fb.vsStandaloneWebgl2.maxDiff,
    0,
    `Same-canvas fallback diverged from direct WebGL2: maxDiff=${fb.vsStandaloneWebgl2.maxDiff}`,
  );
}

export function printP5Summary(report) {
  console.log('P5 Standalone Graphics Verification — FM Radio (69,872 tris)');
  console.log('  WebGL2 device:', report.backends.webgl2.device);
  console.log('  WebGPU device:', report.backends.webgpu.device);
  const c = report.comparisons;
  console.log(
    `  Standalone GL2 vs Engine GL2 : maxDiff=${c.standaloneGl2VsEngineGl2.maxDiff}/255 exceed10=${c.standaloneGl2VsEngineGl2.exceed10Pct.toFixed(4)}%`,
  );
  console.log(
    `  Standalone GPU vs GL2        : maxDiff=${c.standaloneGpuVsStandaloneGl2.maxDiff}/255 MAE=${c.standaloneGpuVsStandaloneGl2.mae.toFixed(4)} exceed10=${c.standaloneGpuVsStandaloneGl2.exceed10Pct.toFixed(4)}%`,
  );
  console.log(
    `  WebGL2 restore vs pre-loss   : maxDiff=${c.webgl2AfterContextRestoreVsPreLoss.maxDiff}/255 states=[${report.backends.webgl2.states.join(' -> ')}]`,
  );
  console.log(
    `  WebGPU recover vs pre-loss   : maxDiff=${c.webgpuAfterDeviceRecoverVsPreLoss.maxDiff}/255 states=[${report.backends.webgpu.states.join(' -> ')}]`,
  );
  console.log(
    `  Same-canvas fallback (GPU->GL2): fallbackUsed=${report.fallback.fallbackUsed} maxDiff=${report.fallback.vsStandaloneWebgl2.maxDiff}/255`,
  );
}

const isCli = process.argv[1]?.endsWith('test-p5-standalone.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw new Error('Expected path after --replay');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP5Report(report);
    printP5Summary(report);
  } else {
    const saveIdx = process.argv.indexOf('--save');
    const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
    await runBrowserCheck(
      new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
      'tests/p5-standalone.html',
      '',
      120000,
      '1280,800',
      {
        onResult(data) {
          const report = JSON.parse(data);
          mkdirSync('dist/graphics', { recursive: true });
          const dir = mkdtempSync('dist/graphics/P5-standalone-');
          writeFileSync(`${dir}/report.json`, JSON.stringify(report, null, 2) + '\n');
          if (savePath) writeFileSync(savePath, JSON.stringify(report, null, 2) + '\n');
          console.log('Saved P5 capture:', dir);
          checkP5Report(report);
          printP5Summary(report);
        },
      },
    );
  }
}
