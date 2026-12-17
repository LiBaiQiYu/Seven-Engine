import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { checkP6Report } from './test-p6-lightweight.mjs';

test('archived Intel P6 lightweight evidence replays cleanly and rejects regressions', () => {
  const report = JSON.parse(
    readFileSync(
      new URL('../../docs/graphics/evidence/P6-lightweight-intel.json', import.meta.url),
      'utf8',
    ),
  );
  checkP6Report(report);

  // Counterexample 1: leaking terrain module into Core bundle must fail.
  const leaked = globalThis.structuredClone(report);
  leaked.bundles.entries.sevenCoreWebgl2Cube.leakedKeywords.push('terrain');
  assert.throws(() => checkP6Report(leaked), /leaked unrelated modules/);

  // Counterexample 2: compiling more than 1 program for minimal cube must fail.
  const extraProgs = globalThis.structuredClone(report);
  extraProgs.hardware.cube.coreWebgl2.compiledPrograms = 38;
  assert.throws(() => checkP6Report(extraProgs), /compile 1 WebGL2 program/);

  // Counterexample 3: Core diverging from Full on FM Radio must fail.
  const diverged = globalThis.structuredClone(report);
  diverged.hardware.radio.parity.coreGl2VsFullGl2.maxDiff = 2;
  assert.throws(() => checkP6Report(diverged), /FM Radio diverged/);
});
