import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { replaySelectionLedger } from '../../packages/renderer-core/src/candidate-selector.ts';
import { runBrowserCheck } from '../browser-check.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

export const P8_EXPECTED_POLICY = {
  maxPrimaryError: 0.02,
  maxNamedErrors: { whiteFurnaceError: 0.01 },
  maxCostMs: 5000,
};

function restoreNonFinite(ledger) {
  // JSON serializes Infinity as null; normalize rejected/failed-runtime sentinel fields for replay.
  return {
    ...ledger,
    evaluations: ledger.evaluations.map((e) => ({
      ...e,
      primaryError: e.primaryError === null ? Number.POSITIVE_INFINITY : e.primaryError,
      costMs: e.costMs === null ? Number.POSITIVE_INFINITY : e.costMs,
      score: e.score === null ? Number.POSITIVE_INFINITY : e.score,
      namedErrors: Object.fromEntries(
        Object.entries(e.namedErrors ?? {}).map(([k, v]) => [
          k,
          v === null ? Number.POSITIVE_INFINITY : v,
        ]),
      ),
    })),
  };
}

export function checkP8Report(report) {
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.seed, 20261217);
  assert.deepEqual(
    report.validationErrors,
    [],
    `WebGPU validation errors: ${report.validationErrors}`,
  );

  for (const key of ['webgl2', 'webgpu']) {
    const dev = report.devices?.[key]?.device;
    assert.ok(dev && !SOFTWARE_RE.test(dev), `Software/missing device for ${key}: ${dev}`);
  }

  // 1. Replay all 3 ledgers offline with strict policy enforcement
  const optimal = restoreNonFinite(report.ledgers.webgpuOptimal);
  const gl2Gate = restoreNonFinite(report.ledgers.webgl2CapabilityGate);
  const rollback = restoreNonFinite(report.ledgers.rollbackToLkg);

  replaySelectionLedger(optimal, P8_EXPECTED_POLICY);
  replaySelectionLedger(gl2Gate, P8_EXPECTED_POLICY);
  replaySelectionLedger(rollback, P8_EXPECTED_POLICY);

  // 2. Scenario 1: WebGPU Compute wins over CPU LKG, fast-bad fails correctness, subgroups rejected-capability
  assert.equal(optimal.selectedId, 'webgpu-compute-ibl-v1');
  assert.equal(optimal.rolledBack, false);
  assert.equal(
    optimal.evaluations.find((e) => e.candidateId === 'webgpu-compute-ibl-fast-bad-v1')?.status,
    'failed-correctness',
  );
  assert.equal(
    optimal.evaluations.find((e) => e.candidateId === 'webgpu-subgroup-ibl-v1')?.status,
    'rejected-capability',
  );
  assert.ok(
    report.timings.speedupVsCpu > 2.0,
    `Expected WebGPU Compute speedup > 2x over CPU, got ${report.timings.speedupVsCpu}`,
  );

  // 3. Scenario 2: WebGL2 rejects all WebGPU compute candidates cleanly and selects CPU LKG
  assert.equal(gl2Gate.selectedId, 'cpu-ibl-baker-v1');
  assert.equal(gl2Gate.rolledBack, false);
  assert.equal(gl2Gate.evaluations.filter((e) => e.status === 'rejected-capability').length, 3);

  // 4. Scenario 3: Rollback restores CPU LKG when new candidates fail runtime/correctness
  assert.equal(rollback.selectedId, 'cpu-ibl-baker-v1');
  assert.equal(rollback.rolledBack, true);
  assert.deepEqual(rollback.rolledBackFrom, [
    'webgpu-compute-ibl-v1',
    'webgpu-compute-ibl-fast-bad-v1',
  ]);
}

async function main() {
  const args = process.argv.slice(2);
  const replayIdx = args.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = args[replayIdx + 1];
    if (!file) throw new Error('Missing --replay path');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkP8Report(report);
    console.log('P8 replay OK:', {
      webgl2: report.devices.webgl2.device,
      webgpu: report.devices.webgpu.device,
      timings: report.timings,
      selected: {
        webgpuOptimal: report.ledgers.webgpuOptimal.selectedId,
        webgl2Gate: report.ledgers.webgl2CapabilityGate.selectedId,
        rollback: `${report.ledgers.rollbackToLkg.selectedId} (rolledBack=${report.ledgers.rollbackToLkg.rolledBack})`,
      },
    });
    return;
  }

  const outIdx = args.indexOf('--out');
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  let report = null;
  await runBrowserCheck(
    new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
    'tests/p8-capability-selection.html',
    'P8 · Capability-Gated Candidate Selection & Rollback',
    90000,
    '1280,800',
    {
      onResult(raw) {
        report = JSON.parse(raw);
      },
    },
  );
  if (!report) throw new Error('Missing P8 browser result');
  checkP8Report(report);

  const distDir = join(ROOT, 'dist', 'graphics');
  mkdirSync(distDir, { recursive: true });
  const dest = outPath || join(distDir, `P8-capability-selection-${Date.now()}.json`);
  writeFileSync(dest, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('P8 hardware evaluation passed! Saved to:', dest);
  console.log(JSON.stringify({ devices: report.devices, timings: report.timings }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
