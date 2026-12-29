import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';
import { buildGraphicsBundles } from '../build-graphics-bundle.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;
const THREE_R180_GZIP_BYTES = 117674;

/** Legacy P11 v1 contract validator kept intact for archived evidence replay. */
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

/**
 * Live P11 v2 contract validator for post-0.1.0-alpha bundles on either real hardware
 * (`allowSoftware: false`) or SwiftShader software rendering (`allowSoftware: true`).
 * Never allows software runs to claim hardware GPU verification.
 */
export function checkP11LiveReport(
  report,
  { allowSoftware = false, requireWebGpu = !allowSoftware } = {},
) {
  assert.equal(report.schemaVersion, 2);

  // 1. Honest 0.1.0-alpha standalone JS bundle size budgets (post-ADR-0110..0138 growth).
  const b = report.bundles;
  assert.ok(
    b?.dual?.gzipBytes > 0 && b.dual.gzipBytes <= 95000,
    `Dual bundle too large: ${b?.dual?.gzipBytes}`,
  );
  assert.ok(
    b?.webgl2?.gzipBytes > 0 && b.webgl2.gzipBytes <= 50000,
    `WebGL2 bundle too large: ${b?.webgl2?.gzipBytes}`,
  );
  assert.ok(
    b?.webgpu?.gzipBytes > 0 && b.webgpu.gzipBytes <= 55000,
    `WebGPU bundle too large: ${b?.webgpu?.gzipBytes}`,
  );
  assert.ok(
    b.dual.gzipBytes < THREE_R180_GZIP_BYTES,
    'Dual bundle should remain smaller than Three.js r180',
  );
  assert.ok(
    b.webgl2.gzipBytes < THREE_R180_GZIP_BYTES / 2,
    'WebGL2 single-backend bundle should be >2x smaller than Three.js r180',
  );
  assert.ok(
    b.webgpu.gzipBytes < THREE_R180_GZIP_BYTES / 2,
    'WebGPU single-backend bundle should be >2x smaller than Three.js r180',
  );

  // 2. Plain-JS execution checks (distinguishing hardware vs software honestly).
  const run = report.hardware;
  assert.ok(run && typeof run === 'object', 'Missing P11 execution payload');
  assert.deepEqual(run.consoleErrors ?? [], []);
  assert.equal(run.drawCalls?.webgl2, 2);
  assert.ok(
    (run.uniqueColors?.webgl2 ?? 0) >= 20,
    `WebGL2 canvas appears blank/flat: uniqueColors=${run.uniqueColors?.webgl2}`,
  );

  if (!allowSoftware) {
    assert.equal(run.executionEnvironment, 'hardware');
    assert.equal(run.hardwareGpuVerified, true);
    assert.equal(run.autoBackend, 'webgpu');
    assert.equal(run.autoFallbackUsed, false);
    assert.equal(run.drawCalls?.webgpu, 2);
    assert.ok(
      (run.uniqueColors?.webgpu ?? 0) >= 20,
      `WebGPU canvas appears blank/flat: uniqueColors=${run.uniqueColors?.webgpu}`,
    );
    assert.deepEqual(run.validationErrors?.auto, []);
    assert.deepEqual(run.validationErrors?.webgpu, []);
    for (const key of ['webgl2', 'webgpu']) {
      const dev = run.devices?.[key];
      assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
    }
    assert.ok(
      run.parity?.webgpuVsWebgl2?.exceed10Pct <= 0.5,
      `Parity exceeded 0.5%: ${run.parity?.webgpuVsWebgl2?.exceed10Pct}`,
    );
    assert.ok(
      run.parity?.webgpuVsWebgl2?.maxDiff <= 10,
      `Plain-JS dual-backend maxDiff too high: ${run.parity?.webgpuVsWebgl2?.maxDiff}`,
    );
    assert.equal(run.parity?.autoVsWebgpu?.maxDiff, 0);
    return;
  }

  assert.equal(run.executionEnvironment, 'software-swiftshader');
  assert.equal(run.hardwareGpuVerified, false);
  if (run.webgpuUnavailableReason) {
    if (requireWebGpu) {
      throw new Error(`Software WebGPU adapter unavailable: ${run.webgpuUnavailableReason}`);
    }
    assert.equal(run.autoBackend, 'webgl2');
    assert.equal(run.autoFallbackUsed, true);
    assert.equal(run.parity?.autoVsWebgl2?.maxDiff, 0);
    return;
  }

  assert.equal(run.drawCalls?.webgpu, 2);
  assert.ok(
    (run.uniqueColors?.webgpu ?? 0) >= 20,
    `Software WebGPU canvas appears blank/flat: uniqueColors=${run.uniqueColors?.webgpu}`,
  );
  assert.deepEqual(run.validationErrors?.auto, []);
  assert.deepEqual(run.validationErrors?.webgpu, []);
  assert.ok(
    run.parity?.webgpuVsWebgl2?.exceed10Pct <= 0.5,
    `Software parity exceeded 0.5%: ${run.parity?.webgpuVsWebgl2?.exceed10Pct}`,
  );
  assert.ok(
    run.parity?.webgpuVsWebgl2?.maxDiff <= 12,
    `Software dual-backend maxDiff too high: ${run.parity?.webgpuVsWebgl2?.maxDiff}`,
  );
  assert.equal(run.parity?.autoVsWebgpu?.maxDiff, 0);
}

/** Build the standalone SDK bundles and run the P11 browser harness. */
export async function runP11GraphicsSdk({
  software = false,
  requireWebGpu = !software,
  timeout = 90000,
} = {}) {
  const bundles = await buildGraphicsBundles();
  let hardware = null;
  const page = software ? 'tests/p11-graphics-js.html?software=1' : 'tests/p11-graphics-js.html';
  await runBrowserCheck(
    new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
    page,
    '',
    timeout,
    '1280,800',
    {
      software,
      onResult(raw) {
        hardware = JSON.parse(raw);
      },
    },
  );
  if (!hardware) throw new Error('Missing P11 browser result');

  const report = {
    schemaVersion: 2,
    timestamp: new Date().toISOString(),
    bundles,
    hardware,
  };
  checkP11LiveReport(report, { allowSoftware: software, requireWebGpu });
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const software = args.includes('--software') || process.env.URE_BROWSER_SOFTWARE === '1';
  const requireWebGpu = args.includes('--require-webgpu') || !software;
  const replayIdx = args.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = args[replayIdx + 1];
    if (!file) throw new Error('Missing --replay path');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (report.schemaVersion === 2) {
      checkP11LiveReport(report, { allowSoftware: software, requireWebGpu });
    } else {
      checkP11Report(report);
    }
    console.log('P11 replay OK:', {
      schemaVersion: report.schemaVersion,
      bundles: report.bundles,
      devices: report.hardware.devices,
      parity: report.hardware.parity,
    });
    return;
  }

  const outIdx = args.indexOf('--out');
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  const report = await runP11GraphicsSdk({ software, requireWebGpu });

  const distDir = join(ROOT, 'dist', 'graphics');
  mkdirSync(distDir, { recursive: true });
  const suffix = software ? 'swiftshader' : 'hardware';
  const dest = outPath || join(distDir, `P11-graphics-sdk-${suffix}-${Date.now()}.json`);
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`P11 standalone JS SDK (${suffix}) passed! Saved to:`, dest);
  console.log(
    JSON.stringify(
      {
        bundles: report.bundles,
        devices: report.hardware.devices,
        parity: report.hardware.parity,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
