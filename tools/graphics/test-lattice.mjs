import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';

function reference(x, y) {
  let h = (Math.imul(x, 0x9e3779b9) + Math.imul(y, 0x85ebca77)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 8) / 2 ** 24;
}

function check(data) {
  const { results } = JSON.parse(data);
  assert.deepEqual(
    results.map((r) => r.requested),
    ['webgl2', 'webgpu'],
  );
  for (const r of results) {
    assert.equal(r.error, undefined);
    assert.equal(r.actual, r.requested);
    assert.equal(r.quantity, 'lattice-hash');
    assert.ok(
      !r.fallback && !/unknown|swiftshader|llvmpipe|software|basic render|warp/i.test(r.device),
    );
    assert.equal(r.bits.length, 65536);
    const expected = new DataView(new ArrayBuffer(4));
    let i = 0;
    for (let y = -128; y < 128; y++) {
      for (let x = -128; x < 128; x++) {
        expected.setFloat32(0, reference(x, y));
        assert.equal(r.bits[i++], expected.getUint32(0), r.actual + ' at ' + x + ',' + y);
      }
    }
    console.log(r.actual, r.device, i, 'exact lattice samples');
  }
}

await runBrowserCheck(
  new URL('../../apps/playground/package.json', import.meta.url),
  'tests/lattice.html',
  '',
  120000,
  '1024,720',
  { onResult: check },
);
