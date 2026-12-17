import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';
import { buildGraphicsBundles } from '../build-graphics-bundle.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;
const THREE_R180_GZIP_BYTES = 117674;

export function checkP11Report(report) {
  assert.equal(report.schemaVersion, 1);

  // 1. Standalone JS bundle size budgets (full un-tree-shaken library, >2x smaller than Three.js r180 minimal cube)
  const b = report.bundles;
  assert.ok(
    b?.dual?.gzipBytes > 0 && b.dual.gzipBytes <= 55000,
    `Dual bundle too large: ${b?.dual?.gzipBytes}`,
  );
  assert.ok(
    b?.webgl2?.gzipBytes > 0 && b.webgl2.gzipBytes <= 40000,
    `WebGL2 bundle too large: ${b?.webgl2?.gzipBytes}`,
  );
  assert.ok(
    b?.webgpu?.gzipBytes > 0 && b.webgpu.gzipBytes <= 44000,
    `WebGPU bundle too large: ${b?.webgpu?.gzipBytes}`,
  );
  assert.ok(
    b.dual.gzipBytes < THREE_R180_GZIP_BYTES / 2,
    'Dual bundle should be >2x smaller than Three.js r180',
  );

  // 2. Real hardware plain-JS execution & zero WebGPU validation errors
  const hw = report.hardware;
  assert.equal(hw.autoBackend, 'webgpu');
  assert.equal(hw.autoFallbackUsed, false);
  assert.equal(hw.drawCalls.webgpu, 2);
  assert.equal(hw.drawCalls.webgl2, 2);
  assert.deepEqual(hw.validationErrors.auto, []);
  assert.deepEqual(hw.validationErrors.webgpu, []);
  for (const key of ['webgl2', 'webgpu']) {
    const dev = hw.devices?.[key];
    assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
  }
  assert.ok(
    hw.parity.webgpuVsWebgl2.exceed10Pct <= 0.5,
    `Parity exceeded 0.5%: ${hw.parity.webgpuVsWebgl2.exceed10Pct}`,
  );
  assert.ok(
    hw.parity.webgpuVsWebgl2.maxDiff <= 10,
    `Plain-JS dual-backend maxDiff too high: ${hw.parity.webgpuVsWebgl2.maxDiff}`,
  );
  assert.equal(hw.parity.autoVsWebgpu.maxDiff, 0);
}

async function main() {
  const args = process.argv.slice(2);
  const replayIdx = args.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = args[replayIdx + 1];
    if (!file) throw new Error('Missing --replay path');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP11Report(report);
    console.log('P11 replay OK:', {
      bundles: report.bundles,
      devices: report.hardware.devices,
      parity: report.hardware.parity,
    });
    return;
  }

  const outIdx = args.indexOf('--out');
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  const bundles = await buildGraphicsBundles();

  let hardware = null;
  await runBrowserCheck(
    new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
    'tests/p11-graphics-js.html',
    'P11 · Seven Graphics Plain-JS Standalone SDK',
    90000,
    '1280,800',
    {
      onResult(raw) {
        hardware = JSON.parse(raw);
      },
    },
  );
  if (!hardware) throw new Error('Missing P11 browser result');

  const report = {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    bundles,
    hardware,
  };
  checkP11Report(report);

  const distDir = join(ROOT, 'dist', 'graphics');
  mkdirSync(distDir, { recursive: true });
  const dest = outPath || join(distDir, `P11-graphics-sdk-${Date.now()}.json`);
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('P11 standalone JS SDK evaluation passed! Saved to:', dest);
  console.log(JSON.stringify({ bundles: report.bundles, parity: report.hardware.parity }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
