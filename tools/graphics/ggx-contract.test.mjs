import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { checkGgxBaseline, checkGgxContract, checkProbeRoute } from './ggx-contract.mjs';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G001-ggx.contract.json', import.meta.url), 'utf8'),
);
const baseline = fileURLToPath(new URL('./ggx-baseline.mjs', import.meta.url));
const report = JSON.parse(
  execFileSync(process.execPath, [baseline, '--json'], { encoding: 'utf8' }),
);

test('G001 v1 replays the CPU reference, Float32 candidate and historical counterexample', () => {
  checkGgxBaseline(contract, report);
});

test('reject unknown versions, different units and changed domains', () => {
  for (const change of [
    { schemaVersion: 2 },
    { revision: 2 },
    { output: { ...contract.output, unit: 'sr' } },
    { inputs: { ...contract.inputs, r: { ...contract.inputs.r, range: [0, 1] } } },
    { reference: { ...contract.reference, precision: 'float32' } },
  ])
    assert.throws(() => checkGgxContract({ ...contract, ...change }), assert.AssertionError);
});

test('reject relaxed error budgets and CPU thresholds used as GPU evidence', () => {
  const cpu = { ...contract.cpu, relativeErrorBelow: 1 };
  assert.throws(() => checkGgxContract({ ...contract, cpu }), /CPU error budget/);
  const gpu = { ...contract.gpu, tolerance: contract.cpu.relativeErrorBelow };
  assert.throws(() => checkGgxContract({ ...contract, gpu }), /GPU error budget/);
});

test('keep both sides of the clipping boundary even when report and manifest drift together', () => {
  const roughness = contract.cpu.roughness.map((r) => (r === 0.274 ? 0.27 : r));
  const cpu = { ...contract.cpu, roughness };
  const rows = report.rows.map((row, i) => ({ ...row, r: roughness[i] }));
  assert.throws(() => checkGgxBaseline({ ...contract, cpu }, { ...report, rows }), /sample set/);
});

test('reject numeric strings and missing values outside the counterexample row', () => {
  const [first, ...rest] = report.rows;
  for (const change of [
    { candidatePeak: String(first.candidatePeak) },
    { currentIntegral: null },
    { currentPeak: -1 },
    { standardPeak: Infinity },
  ]) {
    const rows = [{ ...first, ...change }, ...rest];
    assert.throws(() => checkGgxBaseline(contract, { ...report, rows }), /invalid/);
  }
});

test('detect missing samples, a common wrong peak, and loss of the old failure', () => {
  const replaceRow = (change) => ({
    ...report,
    rows: report.rows.map((row) => (row.r === 0.2 ? { ...row, ...change } : row)),
  });
  assert.throws(
    () => checkGgxBaseline(contract, { ...report, rows: report.rows.slice(1) }),
    /sample set/,
  );
  assert.throws(
    () => checkGgxBaseline(contract, replaceRow({ standardPeak: 16, candidatePeak: 16 })),
    /analytical peak/,
  );
  assert.throws(
    () => checkGgxBaseline(contract, replaceRow({ currentIntegral: 1 })),
    /counterexample/,
  );
  assert.throws(
    () => checkGgxBaseline(contract, replaceRow({ candidateIntegral: 0.49 })),
    /projected integral/,
  );
  assert.throws(
    () => checkGgxBaseline(contract, replaceRow({ maxRelativeError: null })),
    /pointwise error/,
  );
});

test('synthetic route metadata can permit measurement only', () => {
  for (const target of ['webgl2', 'webgpu']) {
    for (const readback of ['float32', 'float32-bits']) {
      const route = {
        requested: target,
        actual: target,
        source: 'production',
        quantity: 'linear-D',
        readback,
      };
      assert.equal(checkProbeRoute(contract, route), 'eligible-for-measurement');
    }
  }
});

test('reject silent fallback, mock results, display color and lossy or missing readback', () => {
  const route = {
    requested: 'webgpu',
    actual: 'webgpu',
    source: 'production',
    quantity: 'linear-D',
    readback: 'float32',
  };
  const check = (change) => checkProbeRoute(contract, { ...route, ...change });
  assert.equal(check({ requested: 'other', actual: 'other' }), 'unknown-target');
  assert.equal(check({ actual: 'webgl2' }), 'backend-mismatch');
  assert.equal(check({ source: 'mock' }), 'unverified-source');
  assert.equal(check({ quantity: 'sRGB' }), 'wrong-quantity');
  for (const readback of ['float16', 'rgba8', null]) {
    assert.equal(check({ readback }), 'unsupported');
  }
});
