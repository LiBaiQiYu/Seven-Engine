// G001 revision 1. Research checks only. No engine or shader imports.
import assert from 'node:assert/strict';

export function checkGgxContract(contract) {
  const { schemaVersion, id, revision, model, inputs, output, reference, cpu, gpu } = contract;
  assert.equal(schemaVersion, 1, 'unsupported schemaVersion');
  assert.equal(id, 'G001');
  assert.equal(revision, 1, 'unsupported G001 revision');
  assert.equal(model, 'isotropic-ggx-ndf');
  assert.deepEqual(inputs, {
    r: { meaning: 'perceptual-roughness', unit: '1', range: [0.04, 1] },
    x: { meaning: 'clamped-N-dot-H', unit: '1', range: [0, 1] },
  });
  assert.deepEqual(output, { quantity: 'D', unit: 'sr^-1', finite: true, min: 0 });
  assert.deepEqual(reference, { precision: 'float64', alpha: 'r^2', projectedIntegral: 1 });
  assert.equal(cpu.precision, 'float32');
  assert.equal(cpu.samplesPerRoughness, 8192);
  assert.equal(cpu.relativeErrorBelow, 1e-5, 'review CPU error budget separately');
  assert.equal(cpu.integralErrorBelow, 1e-3, 'review CPU integral budget separately');
  assert.deepEqual(
    cpu.roughness,
    [0.04, 0.042, 0.1, 0.2, 0.25, 0.274, 0.275, 0.29, 0.31, 0.5, 1],
    'G001 v1 sample set changed',
  );
  assert.deepEqual(
    contract.counterexample,
    {
      source: 'cff6d56',
      r: 0.2,
      peak: 16,
      projectedIntegral: 0.4859379610956195,
    },
    'archived counterexample changed',
  );
  assert.deepEqual(
    gpu,
    {
      targets: ['webgl2', 'webgpu'],
      readback: ['float32', 'float32-bits'],
      onMissing: 'unsupported',
      tolerance: null,
    },
    'G001 v1 has no GPU error budget',
  );
}

// Compare the archived CLI report with analytical identities independent of the candidate.
export function checkGgxBaseline(contract, report) {
  checkGgxContract(contract);
  const { cpu, reference, counterexample } = contract;
  assert.equal(report.mode, 'CPU');
  assert.equal(report.source, counterexample.source);
  assert.equal(report.samples, cpu.samplesPerRoughness);
  assert.deepEqual(
    report.rows.map((row) => row.r),
    cpu.roughness,
    'sample set changed',
  );
  let lastPeak = Infinity;
  for (const row of report.rows) {
    const { r, standardPeak, candidatePeak, candidateIntegral, maxRelativeError } = row;
    for (const key of ['standardPeak', 'candidatePeak', 'currentPeak', 'currentIntegral']) {
      assert.ok(Number.isFinite(row[key]) && row[key] >= 0, 'invalid ' + key + ' at r=' + r);
    }
    const peak = 1 / (Math.PI * r ** 4);
    assert.ok(Math.abs(standardPeak / peak - 1) < 1e-9, 'analytical peak at r=' + r);
    assert.ok(candidatePeak < lastPeak && candidatePeak > 0, 'peak trend at r=' + r);
    assert.ok(Math.abs(candidatePeak / peak - 1) < cpu.relativeErrorBelow, 'peak at r=' + r);
    assert.ok(
      Number.isFinite(maxRelativeError) &&
        maxRelativeError >= 0 &&
        maxRelativeError < cpu.relativeErrorBelow,
      'pointwise error at r=' + r,
    );
    assert.ok(
      Number.isFinite(candidateIntegral) &&
        Math.abs(candidateIntegral - reference.projectedIntegral) < cpu.integralErrorBelow,
      'projected integral at r=' + r,
    );
    lastPeak = candidatePeak;
  }
  const old = report.rows.find((row) => row.r === counterexample.r);
  assert.ok(
    old &&
      Math.abs(old.currentPeak - counterexample.peak) < 1e-10 &&
      Math.abs(old.currentIntegral - counterexample.projectedIntegral) < 1e-10 &&
      Math.abs(old.currentIntegral - reference.projectedIntegral) > cpu.integralErrorBelow,
    'lost historical counterexample',
  );
}

// Only qualify the capture route. Metadata alone cannot prove accuracy or device execution.
export function checkProbeRoute(contract, probe) {
  checkGgxContract(contract);
  const { gpu } = contract;
  if (!gpu.targets.includes(probe.requested)) return 'unknown-target';
  if (probe.actual !== probe.requested) return 'backend-mismatch';
  if (probe.source !== 'production') return 'unverified-source';
  if (probe.quantity !== 'linear-D') return 'wrong-quantity';
  if (!gpu.readback.includes(probe.readback)) return gpu.onMissing;
  return 'eligible-for-measurement';
}
