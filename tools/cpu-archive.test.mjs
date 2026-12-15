import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { order, summarize } from './cpu-report.mjs';

const read = (path) =>
  readFileSync(new URL('../docs/' + path, import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/);
const table = read('development/ure-0005-cpu.md').filter((line) => /^\|\s*\d+\s*\|/.test(line));
const column = (value) => value.toFixed(2);
for (const [file, size, offset] of [
  ['samples', 27, 0],
  ['retest', 2, 27],
]) {
  test('URE-0005 ' + file + ' reproduces each published row', () => {
    const rows = read('performance/ure-0005-' + file + '.csv').slice(1);
    assert.equal(rows.length, order.length * size);
    const cases = new Map();
    for (const line of rows) {
      const match =
        /^(\d{2}[AB]),(\d+),"((?:[^"]|"")*)",([^,]+),([^,]+),([^,]+),([^,]+),(\d+)$/.exec(line);
      assert.ok(match, line);
      const [, run, id, key, hz, mean, p99, rme, samples] = match;
      const entry = cases.get(id) ?? { key, values: [] };
      assert.equal(key, entry.key);
      const i = entry.values.length;
      assert.equal(run, String(i + 1).padStart(2, '0') + order[i]);
      assert.ok(
        [mean, p99, rme, samples].every((x) => Number.isFinite(Number(x)) && Number(x) >= 0),
      );
      assert.ok(Number(samples) > 0 && Math.abs(Number(hz) * Number(mean) - 1000) < 0.01);
      entry.values.push(Number(hz));
      cases.set(id, entry);
    }
    assert.equal(cases.size, size);
    for (let i = 0; i < size; i++) {
      const id = String(i + 1);
      const { key, values } = cases.get(id);
      const r = summarize(values);
      const cells = table[offset + i]
        .split('|')
        .slice(1, -1)
        .map((x) => x.trim());
      const note =
        [r.noisy ? '待验' : '', r.alert ? '越线' : '', r.repeats >= 3 ? '重复' : '']
          .filter(Boolean)
          .join('、') || '未越线';
      assert.deepEqual(cells, [
        id,
        key.split(' > ').at(-1),
        ...[r.A, r.B, r.delta, r.cost, r.aa].map(column),
        column(r.MADa) + ' / ' + column(r.MADb),
        String(r.repeats),
        note,
      ]);
    }
  });
}
