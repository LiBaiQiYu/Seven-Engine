import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { buildMathGrid, evaluateMathOutputs, MATH_MODES } from './p4-compilers-model.ts';
import { checkP4Report } from './test-p4-compilers.mjs';

test('P4 math grid covers all 8 G001-G009 modes with finite Float64 references', () => {
  const grid = buildMathGrid();
  assert.equal(grid.height, MATH_MODES.length);
  assert.equal(grid.rgba.length, grid.width * grid.height * 4);
  for (let i = 0; i < grid.expected.length; i++) {
    assert.ok(Number.isFinite(grid.expected[i]), `non-finite reference at ${i}`);
  }
  const f32 = Float32Array.from(grid.expected);
  const res = evaluateMathOutputs(f32, grid.expected);
  assert.equal(res.nonFinite, 0);
  assert.ok(res.worstRel < 1e-6, `Float32 self-check rel error too high: ${res.worstRel}`);
});

test('archived NVIDIA RTX 4080 P4 compiler evaluation replays cleanly and rejects regressions', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P4-compilers-nvidia.json', import.meta.url),
      'utf8',
    ),
  );
  checkP4Report(report);

  // Counterexample: mutating Slang raw GLSL failure to ok=true must fail validation.
  const brokenNeg = globalThis.structuredClone(report);
  brokenNeg.browser.webgl2.negativeSlangRawGlsl.ok = true;
  assert.throws(() => checkP4Report(brokenNeg), /Slang raw GLSL must fail/);

  // Counterexample: excessive PBR pixel diff must fail validation.
  const brokenDiff = globalThis.structuredClone(report);
  brokenDiff.browser.webgl2.pbr['wgsl-naga'].vsHandwritten.maxAbsDiff = 12;
  assert.throws(() => checkP4Report(brokenDiff), /PBR diff too high/);
});
