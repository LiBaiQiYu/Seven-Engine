import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { runBrowserCheck } from '../browser-check.mjs';
import { analyze, limits, samples, totalCount } from './srgb-model.ts';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G006-srgb.contract.json', import.meta.url), 'utf8'),
);
const digest = (data) => createHash('sha256').update(data).digest('hex');

export function evaluateSrgbCapture(data) {
  const { browser, results, probeVersion, inputSha256 } = JSON.parse(data);
  assert.equal(probeVersion, 1, 'unknown probe version');
  assert.equal(
    inputSha256,
    digest(new Uint8Array(samples().pairs.buffer)),
    'G006 sample inputs changed',
  );
  assert.deepEqual(
    results.map((r) => r.requested),
    contract.gpu.targets,
  );
  const outputs = new Map();
  const targets = results.map(({ bits, ...meta }) => {
    if (Object.hasOwn(meta, 'error')) return { requested: meta.requested, error: meta.error };
    assert.equal(meta.actual, meta.requested, 'backend mismatch');
    assert.ok(!meta.fallback, 'fallback forbidden');
    assert.equal(meta.quantity, 'iec-srgb');
    assert.ok(contract.gpu.readback.includes(meta.readback), 'lossy readback');
    assert.equal(bits.length, totalCount);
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
    experiment: 'G006',
    probeVersion,
    inputSha256,
    rawSha256: digest(data),
    browser,
    limits,
    targets,
    cross,
  };
}

const isCli = process.argv[1]?.endsWith('test-srgb.mjs');
if (isCli) {
  const legacy = process.argv.includes('--legacy');
  const replayIdx = process.argv.indexOf('--replay');
  const saveIdx = process.argv.indexOf('--save');
  const savePath = saveIdx !== -1 ? process.argv[saveIdx + 1] : null;
  const saveReportIdx = process.argv.indexOf('--save-report');
  const saveReportPath = saveReportIdx !== -1 ? process.argv[saveReportIdx + 1] : null;

  const handle = (data) => {
    const result = evaluateSrgbCapture(data);
    const root = 'dist/graphics';
    mkdirSync(root, { recursive: true });
    const folder = mkdtempSync(join(root, legacy ? 'G006-legacy-' : 'G006-'));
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
          endpointsOk: t.endpointsOk,
          thresholdsOk: t.thresholdsOk,
          nonFinite: t.nonFinite,
          outOfRange: t.outOfRange,
          nonMonotonic: t.nonMonotonic,
          encode: t.encode,
          decode: t.decode,
          roundtrip: t.roundtrip,
          keyPoints: t.keyPoints,
        },
      );
      if (!t.hardware || (!legacy && !t.matchesStandard)) process.exitCode = 1;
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
      legacy ? 'tests/srgb.html?legacy=1' : 'tests/srgb.html',
      '',
      120000,
      '1024,720',
      { onResult: handle },
    );
  }
}
