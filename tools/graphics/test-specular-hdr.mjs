import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';
import { HDR_CASES, ROUGHNESS_LEVELS } from './specular-hdr-reference.mjs';

export function checkHdrReport(report) {
  assert.equal(report.schemaVersion, 1);
  assert.ok(report.backends?.webgl2?.device && report.backends?.webgpu?.device);
  assert.equal(report.backends.webgl2.format, 'RGBA32F');
  assert.equal(report.backends.webgpu.format, 'rgba32float');

  // Verify CPU Float64 supersampled reference matches GPU 16x16 unfiltered SSAA on resolved spheres.
  assert.ok(Array.isArray(report.ssaaValidation) && report.ssaaValidation.length >= 2);
  for (const row of report.ssaaValidation) {
    assert.ok(row.ldrMaxAbs < 2.0, 'CPU ref vs GPU SSAA LDR mismatch: ' + row.ldrMaxAbs);
    assert.ok(row.hdrRmse < 5e-3, 'CPU ref vs GPU SSAA HDR RMSE mismatch: ' + row.hdrRmse);
  }

  assert.equal(report.cases.length, HDR_CASES.length);
  for (const [ci, entry] of report.cases.entries()) {
    assert.equal(entry.config.id, HDR_CASES[ci].id);
    assert.equal(entry.rows.length, ROUGHNESS_LEVELS.length);
    for (const [ri, row] of entry.rows.entries()) {
      assert.equal(row.roughness, ROUGHNESS_LEVELS[ri]);
      assert.ok(row.reference.meanFlux > 0, 'empty reference');
      for (const backend of ['webgl2', 'webgpu']) {
        for (const mode of ['unfiltered', 'filtered']) {
          const m = row[backend][mode];
          assert.ok(
            Number.isFinite(m.meanFlux) && m.meanFlux > 0,
            `${backend} ${mode} invalid flux`,
          );
          assert.ok(Number.isFinite(m.sigmaHdrMean) && m.sigmaHdrMean >= 0);
        }
      }
      // Cross-backend agreement in linear HDR and post-tonemap display.
      assert.ok(
        row.backendDiff.filtered.ldrMaxAbs <= 1.0,
        `backend mismatch on ${entry.config.id} r=${row.roughness}: ${row.backendDiff.filtered.ldrMaxAbs}`,
      );
      // Roughness >= sqrt(2 * f_max) = sqrt(0.2) ≈ 0.4472 must remain strictly untouched everywhere.
      if (row.roughness >= 0.5) {
        for (const backend of ['webgl2', 'webgpu']) {
          assert.ok(
            Math.abs(row[backend].filtered.fluxRatio - row[backend].unfiltered.fluxRatio) < 1e-6,
            `filter altered untouched roughness on ${entry.config.id} r=${row.roughness}`,
          );
        }
      }
      // Subpixel narrow highlights at mid/distant ranges must preserve the unfiltered aliasing
      // counterexample while confirming linear flux stabilization under the geometric filter.
      if (
        row.roughness === 0.04 &&
        ['mid-81', 'distant-81', 'distant-161', 'translate-81'].includes(entry.config.id)
      ) {
        for (const backend of ['webgl2', 'webgpu']) {
          assert.ok(
            row[backend].unfiltered.fluxRelErrorMax > 100,
            `missing unfiltered aliasing counterexample on ${entry.config.id}`,
          );
          assert.ok(
            row[backend].filtered.fluxRelErrorMax < 1.0,
            `filtered flux error too high on ${entry.config.id}`,
          );
          assert.ok(
            row[backend].filtered.fluxRatio >= 0.95 && row[backend].filtered.fluxRatio <= 1.2,
            `filtered mean flux out of bounds on ${entry.config.id}`,
          );
          assert.ok(
            row[backend].filtered.ldrPeakMaxStep <= 32,
            `filtered peak step too large on ${entry.config.id}`,
          );
        }
      }
    }
  }
  assert.ok(report.gpuCost?.webgl2 && report.gpuCost?.webgpu, 'missing GPU cost benchmark');
}

export function printSummary(report) {
  console.log('Backends:', report.backends);
  console.log('CPU Float64 Ref vs GPU 16x16 SSAA:', report.ssaaValidation);
  for (const entry of report.cases) {
    console.log('\n=== Case:', entry.config.id, JSON.stringify(entry.config), '===');
    for (const row of entry.rows) {
      const ref = row.reference;
      const unf = row.webgpu.unfiltered;
      const fil = row.webgpu.filtered;
      const diff = row.backendDiff.filtered;
      const v1 = row.sensitivity?.var1x;
      const v05 = row.sensitivity?.var05x;
      const fmt = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
      console.log(
        `r=${row.roughness.toFixed(2)} | ` +
          `fluxRatio unf=${fmt(unf.fluxRatio)} fil=${fmt(fil.fluxRatio)}` +
          (v1 ? ` 1v=${fmt(v1.fluxRatio)} 0.5v=${fmt(v05.fluxRatio)}` : '') +
          ` | fluxMaxErr unf=${fmt(unf.fluxRelErrorMax)} fil=${fmt(fil.fluxRelErrorMax)}` +
          (v1 ? ` 1v=${fmt(v1.fluxRelErrorMax)}` : '') +
          ` | sigEffRatio unf=${fmt(unf.sigmaHdrEffRatio)} fil=${fmt(fil.sigmaHdrEffRatio)}` +
          (v1 ? ` 1v=${fmt(v1.sigmaHdrEffRatio)}` : '') +
          ` | area50 ref=${fmt(ref.ldrArea50Mean, 1)} unf=${fmt(unf.ldrArea50Mean, 1)} fil=${fmt(fil.ldrArea50Mean, 1)}` +
          (v1 ? ` 1v=${fmt(v1.ldrArea50Mean, 1)}` : '') +
          ` | ldrRmse unf=${fmt(unf.ldrRmseMean, 2)} fil=${fmt(fil.ldrRmseMean, 2)}` +
          (v1 ? ` 1v=${fmt(v1.ldrRmseMean, 2)} 0.5v=${fmt(v05.ldrRmseMean, 2)}` : '') +
          ` | peakStep ref=${ref.ldrPeakMaxStep} unf=${unf.ldrPeakMaxStep} fil=${fil.ldrPeakMaxStep}` +
          (v1 ? ` 1v=${v1.ldrPeakMaxStep}` : '') +
          ` | gl-gpu ldrMax=${fmt(diff.ldrMaxAbs, 2)}`,
      );
    }
  }
  console.log('\nGPU Cost:', JSON.stringify(report.gpuCost, null, 2));
}

const isCli = process.argv[1]?.endsWith('test-specular-hdr.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw Error('Expected path after --replay');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkHdrReport(report);
    printSummary(report);
  } else {
    const saveIdx = process.argv.indexOf('--save');
    const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
    await runBrowserCheck(
      new URL('../../apps/playground/package.json', import.meta.url),
      'tests/specular-hdr.html',
      '',
      240000,
      '1024,720',
      {
        onResult(data) {
          const report = JSON.parse(data);
          mkdirSync('dist/graphics', { recursive: true });
          const dir = mkdtempSync('dist/graphics/G001-hdr-');
          writeFileSync(dir + '/report.json', JSON.stringify(report, null, 2) + '\n');
          if (savePath) writeFileSync(savePath, JSON.stringify(report, null, 2) + '\n');
          console.log('Saved report:', dir + '/report.json');
          checkHdrReport(report);
          printSummary(report);
        },
      },
    );
  }
}
