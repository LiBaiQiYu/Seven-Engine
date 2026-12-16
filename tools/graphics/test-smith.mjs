import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { runBrowserCheck } from '../browser-check.mjs';
import { analyze, limits, roughnessValues, samples, stride } from './smith-model.ts';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G003-smith.contract.json', import.meta.url), 'utf8'),
);
const digest = (data) => createHash('sha256').update(data).digest('hex');

export function evaluateSmithCapture(data) {
  const { browser, results, probeVersion, inputSha256 } = JSON.parse(data);
  assert.equal(probeVersion, 1, 'unknown probe version');
  assert.equal(
    inputSha256,
    digest(new Uint8Array(samples().pairs.buffer)),
    'G003 sample inputs changed',
  );
  assert.deepEqual(roughnessValues, contract.cpu.roughness);
  assert.deepEqual(
    results.map((r) => r.requested),
    contract.gpu.targets,
  );
  const outputs = new Map();
  const targets = results.map(({ bits, ...meta }) => {
    if (Object.hasOwn(meta, 'error')) return { requested: meta.requested, error: meta.error };
    assert.equal(meta.actual, meta.requested, 'backend mismatch');
    assert.ok(!meta.fallback, 'fallback forbidden');
    assert.equal(meta.quantity, 'smith-V');
    assert.ok(contract.gpu.readback.includes(meta.readback), 'lossy readback');
    assert.equal(bits.length, stride * roughnessValues.length);
    const array = new Float32Array(Uint32Array.from(bits).buffer);
    outputs.set(meta.actual, array);
    const hardware =
      !!meta.device &&
      !meta.fallback &&
      !/unknown|swiftshader|llvmpipe|software|basic render|warp/i.test(meta.device);
    return { ...meta, hardware, sha256: digest(new Uint8Array(array.buffer)), ...analyze(array) };
  });
  let cross = null;
  if (outputs.size === 2) cross = analyze(outputs.get('webgpu'), outputs.get('webgl2')).cross;
  return {
    experiment: 'G003',
    probeVersion,
    inputSha256,
    rawSha256: digest(data),
    browser,
    limits,
    targets,
    cross,
  };
}

const isCli = process.argv[1]?.endsWith('test-smith.mjs');
if (isCli) {
  const replayIdx = process.argv.indexOf('--replay');
  const legacy = process.argv.includes('--legacy');
  const saveIdx = process.argv.indexOf('--save');
  const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
  const saveReportIdx = process.argv.indexOf('--save-report');
  const saveReportPath = saveReportIdx !== -1 ? process.argv[saveReportIdx + 1] : null;

  const handle = (data) => {
    const result = evaluateSmithCapture(data);
    const root = 'dist/graphics';
    mkdirSync(root, { recursive: true });
    const folder = mkdtempSync(join(root, 'G003-'));
    writeFileSync(join(folder, 'capture.json'), data);
    writeFileSync(join(folder, 'report.json'), JSON.stringify(result, null, 2) + '\n');
    if (savePath) {
      writeFileSync(savePath, savePath.endsWith('.gz') ? gzipSync(data) : data);
    }
    if (saveReportPath) {
      writeFileSync(saveReportPath, JSON.stringify(result, null, 2) + '\n');
    }
    console.log(folder, result.browser);
    for (const t of result.targets) {
      console.log(
        t.requested,
        t.error ?? {
          device: t.device,
          hardware: t.hardware,
          count: t.count,
          matchesStandard: t.matchesStandard,
          matchesLegacy: t.matchesLegacy,
          normalOk: t.normalOk,
          reciprocal: t.reciprocal,
          g2OverOne: t.g2OverOne,
          brassRow: t.rows.find((r) => r.r === 0.29),
          grazingRow: t.rows.find((r) => r.r === 0.5),
          worstStandard: t.standard.relative,
          worstLegacy: t.archive.relative,
        },
      );
      const ok = legacy
        ? t.matchesLegacy && !t.matchesStandard
        : t.matchesStandard && !t.matchesLegacy;
      if (!t.hardware || !ok) process.exitCode = 1;
    }
    console.log('WebGPU vs WebGL2', result.cross);
  };

  if (replayIdx !== -1) {
    const file = process.argv[replayIdx + 1];
    if (!file) throw Error('Expected path after --replay');
    const raw = file.endsWith('.gz')
      ? gunzipSync(readFileSync(file)).toString('utf8')
      : readFileSync(file, 'utf8');
    handle(raw);
  } else {
    await runBrowserCheck(
      new URL('../../apps/playground/package.json', import.meta.url),
      'tests/smith.html' + (legacy ? '?legacy=1' : ''),
      '',
      120000,
      '1024,720',
      { onResult: handle },
    );
  }
}
