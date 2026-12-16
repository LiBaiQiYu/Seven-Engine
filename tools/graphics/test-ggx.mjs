import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';
import { checkProbeRoute } from './ggx-contract.mjs';
import { analyze, limits, roughness, stride, samples } from './ggx-model.ts';

const contract = JSON.parse(
  readFileSync(new URL('../../docs/graphics/G001-ggx.contract.json', import.meta.url), 'utf8'),
);
const digest = (data) => createHash('sha256').update(data).digest('hex');

function evaluate(data) {
  const { browser, results, probeVersion, inputSha256 } = JSON.parse(data);
  assert.equal(probeVersion, 1, 'unknown probe version');
  assert.equal(
    inputSha256,
    digest(new Uint8Array(samples().pairs.buffer)),
    'sample inputs changed',
  );
  assert.deepEqual(roughness, contract.cpu.roughness);
  assert.deepEqual(
    results.map((r) => r.requested),
    contract.gpu.targets,
  );
  const outputs = new Map();
  const targets = results.map(({ bits, ...meta }) => {
    if (Object.hasOwn(meta, 'error')) return { requested: meta.requested, error: meta.error };
    assert.equal(checkProbeRoute(contract, meta), 'eligible-for-measurement');
    assert.ok(typeof meta.snippet === 'string' && meta.snippet.length > 0, 'missing shader source');
    assert.equal(bits.length, stride * roughness.length);
    assert.ok(bits.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff));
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
    experiment: 'G001',
    probeVersion,
    inputSha256,
    rawSha256: digest(data),
    browser,
    limits,
    targets,
    cross,
  };
}

function report(data) {
  const result = evaluate(data);
  // Only the pinned pre-fix capture may pass the historical diagnostic.
  const historical =
    process.argv[2] === '--replay' &&
    result.rawSha256 === 'fc3d33116458c7e90b6be6518a891aa4fa00268fc92f486eb51d2fbddbbe3995';
  const root = 'dist/graphics';
  mkdirSync(root, { recursive: true });
  const folder = mkdtempSync(join(root, 'G001-'));
  writeFileSync(join(folder, 'capture.json'), data);
  writeFileSync(join(folder, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(folder, result.browser);
  for (const t of result.targets) {
    console.log(
      t.requested,
      t.error ?? {
        device: t.device,
        hardware: t.hardware,
        count: t.count,
        legacy: t.matchesLegacy,
        standard: t.matchesStandard,
        peakAndArea: t.rows.find((r) => r.r === 0.2),
        worstLegacy: t.archive.relative,
        worstStandard: t.standard.relative,
      },
    );
    const matches = historical
      ? t.matchesLegacy && !t.matchesStandard
      : t.matchesStandard && !t.matchesLegacy;
    if (!t.hardware || !matches) process.exitCode = 1;
  }
  console.log('WebGPU vs WebGL2', result.cross);
  if (process.exitCode)
    console.error('G001 failed the selected model check. Review the raw capture.');
  else
    console.log(
      historical ? 'G001 historical clipping reproduced.' : 'G001 standard GGX diagnostic passed.',
    );
}

if (process.argv.length === 4 && process.argv[2] === '--replay')
  report(
    process.argv[3].endsWith('.gz')
      ? gunzipSync(readFileSync(process.argv[3])).toString('utf8')
      : readFileSync(process.argv[3], 'utf8'),
  );
else if (process.argv.length === 2)
  await runBrowserCheck(
    new URL('../../apps/playground/package.json', import.meta.url),
    'tests/ggx.html',
    '',
    120000,
    '1024,720',
    { onResult: report },
  );
else throw Error('Usage: pnpm test:ggx [--replay capture.json]');
