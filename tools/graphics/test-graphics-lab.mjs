import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';

const EXPECTED_SAMPLES = [
  'encoding-greyscale',
  'pbr-sphere-metallic',
  'pbr-sphere-dielectric',
  'roughness-ladder',
];
const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;

export function checkLabReport(report) {
  assert.equal(report.schemaVersion, 1);
  for (const key of ['cpu', 'three', 'webgl2', 'webgpu']) {
    const meta = report.backends?.[key];
    assert.ok(meta && meta.available === true, `Backend unavailable: ${key}`);
    assert.equal(meta.fallback, false, `Backend fell back: ${key}`);
    if (key !== 'cpu') {
      assert.ok(
        meta.device && !SOFTWARE_RE.test(meta.device),
        `Software device for ${key}: ${meta.device}`,
      );
    }
  }
  assert.equal(report.samples.length, EXPECTED_SAMPLES.length);
  for (const [i, sample] of report.samples.entries()) {
    assert.equal(sample.id, EXPECTED_SAMPLES[i]);
    assert.equal(sample.width, 256);
    assert.equal(sample.height, 256);
    for (const pair of ['gl2-gpu', 'gl2-cpu', 'gpu-cpu', 'three-cpu', 'gl2-three']) {
      const m = sample.metrics?.[pair];
      assert.ok(m && m.activePixels > 1000, `Empty sample ${sample.id} (${pair})`);
      assert.ok(Number.isFinite(m.mae) && Number.isFinite(m.rmse) && Number.isFinite(m.psnrDb));
    }
    // Seven WebGL2 vs Seven WebGPU must satisfy dual-backend parity on every canonical sample.
    const parity = sample.metrics['gl2-gpu'];
    assert.ok(
      parity.exceed10Pct <= 0.5,
      `${sample.id}: WebGL2 vs WebGPU exceed10Pct=${parity.exceed10Pct}`,
    );
    assert.ok(parity.maxDiff <= 10, `${sample.id}: WebGL2 vs WebGPU maxDiff=${parity.maxDiff}`);

    // Distinguishability / parity on encoding-greyscale:
    // - Legacy pre-G006 archives (cpuEncoding='gamma22') isolate Seven gamma 2.2 vs Three.js sRGB.
    // - Post-G006 captures (cpuEncoding='srgb') verify Seven matches Three.js piecewise sRGB.
    if (sample.id === 'encoding-greyscale') {
      assert.ok(sample.threeVsCpuSrgb, 'missing Three.js vs CPU sRGB check');
      if (sample.cpuEncoding === 'srgb') {
        assert.ok(
          sample.metrics['gl2-three'].maxDiff <= 1,
          `expected Seven sRGB to match Three.js sRGB <= 1/255, got ${sample.metrics['gl2-three'].maxDiff}`,
        );
        assert.equal(sample.metrics['gl2-three'].exceed10Count, 0);
        assert.ok(
          Math.abs(sample.metrics['gl2-cpu'].mae - sample.threeVsCpuSrgb.mae) < 0.05,
          'expected Seven and Three.js to match CPU piecewise sRGB identically',
        );
      } else {
        assert.ok(
          sample.metrics['gl2-cpu'].mae < sample.metrics['three-cpu'].mae,
          'expected Seven to match CPU gamma 2.2 closer than Three.js sRGB',
        );
        assert.ok(
          sample.threeVsCpuSrgb.mae < sample.metrics['three-cpu'].mae,
          'expected Three.js to match CPU sRGB closer than CPU gamma 2.2',
        );
        assert.ok(
          sample.metrics['gl2-three'].maxDiff >= 6,
          'expected measurable gamma 2.2 vs sRGB difference between Seven and Three.js',
        );
      }
    }
  }
}

export function printLabSummary(report) {
  console.log('Backends:', report.backends);
  for (const s of report.samples) {
    console.log(`\n=== ${s.id} (${s.width}x${s.height}, toneMapping=${s.toneMapping}) ===`);
    for (const pair of ['gl2-gpu', 'gl2-cpu', 'gpu-cpu', 'three-cpu', 'gl2-three']) {
      const m = s.metrics[pair];
      console.log(
        `  ${pair.padEnd(10)} MAE=${m.mae.toFixed(3)} RMSE=${m.rmse.toFixed(3)} ` +
          `max=${String(m.maxDiff).padStart(3)} >10=${m.exceed10Pct.toFixed(3)}% PSNR=${m.psnrDb.toFixed(2)}dB`,
      );
    }
    if (s.threeVsCpuSrgb) {
      const m = s.threeVsCpuSrgb;
      console.log(
        `  three-srgb MAE=${m.mae.toFixed(3)} RMSE=${m.rmse.toFixed(3)} ` +
          `max=${String(m.maxDiff).padStart(3)} >10=${m.exceed10Pct.toFixed(3)}% PSNR=${m.psnrDb.toFixed(2)}dB`,
      );
    }
  }
}

const isCli = process.argv[1]?.endsWith('test-graphics-lab.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw Error('Expected path after --replay');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    checkLabReport(report);
    printLabSummary(report);
  } else {
    const saveIdx = process.argv.indexOf('--save');
    const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
    await runBrowserCheck(
      new URL('../../apps/examples/studio-compare/package.json', import.meta.url),
      'lab.html?capture=1',
      '',
      120000,
      '1280,800',
      {
        onResult(data) {
          const report = JSON.parse(data);
          mkdirSync('dist/graphics', { recursive: true });
          const dir = mkdtempSync('dist/graphics/P2-lab-');
          for (const sample of report.samples) {
            if (typeof sample.strip === 'string' && sample.strip.includes(',')) {
              writeFileSync(`${dir}/${sample.id}.png`, sample.strip.split(',')[1], 'base64');
            }
            delete sample.strip;
          }
          writeFileSync(`${dir}/report.json`, JSON.stringify(report, null, 2) + '\n');
          if (savePath) writeFileSync(savePath, JSON.stringify(report, null, 2) + '\n');
          console.log('Saved P2 Lab capture:', dir);
          checkLabReport(report);
          printLabSummary(report);
        },
      },
    );
  }
}
