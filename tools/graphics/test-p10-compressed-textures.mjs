import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { replaySelectionLedger } from '../../packages/renderer-core/src/candidate-selector.ts';
import { runBrowserCheck } from '../browser-check.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

function restoreNonFinite(ledger) {
  return {
    ...ledger,
    evaluations: ledger.evaluations.map((e) => ({
      ...e,
      primaryError: e.primaryError === null ? Number.POSITIVE_INFINITY : e.primaryError,
      costMs: e.costMs === null ? Number.POSITIVE_INFINITY : e.costMs,
      score: e.score === null ? Number.POSITIVE_INFINITY : e.score,
    })),
  };
}

export function checkP10Report(report) {
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.texture.vramCompressionRatio, 4);
  assert.equal(report.texture.bc7Bytes * 4, report.texture.rgba8Bytes);
  assert.ok(report.texture.ktx2Bytes > report.texture.bc7Bytes, 'Expected KTX2 header + payload');

  for (const key of ['webgl2', 'webgpu']) {
    const dev = report.devices?.[key]?.device;
    assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
  }
  assert.deepEqual(report.validationErrors.webgpuRgba8, []);
  assert.deepEqual(report.validationErrors.webgpuBc7, []);

  // Replay all 3 P8 SelectionLedgers offline
  const gpuL = restoreNonFinite(report.ledgers.webgpu);
  const gl2L = restoreNonFinite(report.ledgers.webgl2);
  const fbL = restoreNonFinite(report.ledgers.uncompressedFallback);
  replaySelectionLedger(gpuL);
  replaySelectionLedger(gl2L);
  replaySelectionLedger(fbL);

  assert.equal(gpuL.selectedId, 'bc7');
  assert.equal(gl2L.selectedId, 'bc7');
  assert.equal(fbL.selectedId, 'rgba8');
  assert.equal(fbL.evaluations.filter((e) => e.status === 'rejected-capability').length, 3);

  for (const [name, diff] of Object.entries(report.parity)) {
    assert.ok(diff && diff.activePixels > 1000, `Empty render in ${name}`);
    assert.ok(
      diff.maxDiff <= 1,
      `BC7 parity diverged in ${name}: maxDiff=${diff.maxDiff} (exceed10Pct=${diff.exceed10Pct})`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const replayIdx = args.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = args[replayIdx + 1];
    if (!file) throw new Error('Missing --replay path');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP10Report(report);
    console.log('P10 replay OK:', {
      webgl2: report.devices.webgl2.device,
      webgpu: report.devices.webgpu.device,
      vramRatio: report.texture.vramCompressionRatio,
      parity: report.parity,
    });
    return;
  }

  const outIdx = args.indexOf('--out');
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  let report = null;
  await runBrowserCheck(
    new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
    'tests/p10-compressed-textures.html',
    'P10 · Compressed Textures (BC7 / ASTC / ETC2)',
    90000,
    '1280,800',
    {
      onResult(raw) {
        report = JSON.parse(raw);
      },
    },
  );
  if (!report) throw new Error('Missing P10 browser result');
  checkP10Report(report);

  const distDir = join(ROOT, 'dist', 'graphics');
  mkdirSync(distDir, { recursive: true });
  const dest = outPath || join(distDir, `P10-compressed-textures-${Date.now()}.json`);
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('P10 hardware evaluation passed! Saved to:', dest);
  console.log(JSON.stringify({ texture: report.texture, parity: report.parity }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
