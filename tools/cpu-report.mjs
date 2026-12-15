import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const order = ['A', 'A', 'A', 'B', 'B', 'A', 'A', 'B', 'B', 'A', 'A', 'B'];
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const change = (a, b) => (100 * (b - a)) / a;
const spread = (values) => {
  const mid = median(values);
  return median(values.map((value) => Math.abs(change(mid, value))));
};

export function summarize(values) {
  if (values.length !== order.length || !values.every((x) => Number.isFinite(x) && x > 0))
    throw Error('Invalid throughput series');
  const a = [],
    b = [];
  for (let i = 2; i < values.length; i += 2) {
    const j = order[i] === 'A' ? 0 : 1;
    a.push(values[i + j]);
    b.push(values[i + 1 - j]);
  }
  const A = median(a),
    B = median(b);
  const aa = Math.abs(change(values[0], values[1]));
  const paired = a.map((v, i) => change(v, b[i]));
  const delta = change(A, B),
    cost = change(B, A);
  const MADa = spread(a),
    MADb = spread(b);
  const noisy = Math.max(aa, MADa, MADb) > 5;
  const repeats = paired.filter((v) => v <= -5).length;
  const alert = delta <= -5 || cost >= 5;
  return { A, B, delta, cost, aa, MADa, MADb, repeats, noisy, alert, paired };
}

function pairedMedians(values) {
  const a = [],
    b = [];
  for (let i = 2; i < values.length; i += 2) {
    const j = order[i] === 'A' ? 0 : 1;
    a.push(values[i + j]);
    b.push(values[i + 1 - j]);
  }
  return { A: median(a), B: median(b) };
}

export function collect(readRun) {
  const series = new Map();
  const raw = ['run,case,name,hz,mean_ms,p99_ms,rme_percent,samples'];
  for (const [index, label] of order.entries()) {
    const run = String(index + 1).padStart(2, '0') + label;
    const report = readRun(run);
    const seen = new Set();
    for (const file of report.files)
      for (const group of file.groups)
        for (const result of group.benchmarks) {
          const { name, hz, mean, p99, rme, sampleCount } = result;
          const key = group.fullName + ' > ' + name;
          if (seen.has(key)) throw Error('Duplicate ' + key);
          seen.add(key);
          if (!index)
            series.set(key, { id: series.size + 1, name, values: [], means: [], p99s: [] });
          const row = series.get(key);
          if (!row || !(mean > 0 && sampleCount > 0 && p99 >= 0 && Number.isFinite(rme)))
            throw Error('Invalid or unexpected result ' + key);
          row.values.push(hz);
          row.means.push(mean);
          row.p99s.push(p99);
          raw.push(
            [
              run,
              row.id,
              '"' + key.replaceAll('"', '""') + '"',
              hz,
              mean,
              p99,
              rme,
              sampleCount,
            ].join(','),
          );
        }
    if (!series.size || seen.size !== series.size) throw Error('Missing results in ' + run);
  }
  const rows = Array.from(series.values(), (r) => {
    const meanMed = pairedMedians(r.means);
    const p99Med = pairedMedians(r.p99s);
    return {
      ...r,
      ...summarize(r.values),
      meanA: meanMed.A,
      meanB: meanMed.B,
      p99A: p99Med.A,
      p99B: p99Med.B,
    };
  });
  return { rows, csv: raw.join('\n') + '\n' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw Error('Pass the capture directory printed by compare-cpu.mjs');
  if (existsSync(join(dir, 'invalid-power'))) throw Error('Power state changed during measurement');
  const { rows, csv } = collect((run) =>
    JSON.parse(readFileSync(join(dir, run + '.json'), 'utf8')),
  );
  writeFileSync(join(dir, 'samples.csv'), csv);
  const table = [
    '| 编号 | 项目 | A 次/秒 | B 次/秒 | A 均值 ms | B 均值 ms | A P99 ms | B P99 ms | 吞吐 Δ% | 耗时 Δ% | A/A % | MAD A/B % | 下降组数 | 判读 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  ];
  for (const r of rows) {
    const note =
      [r.noisy ? '待验' : '', r.alert ? '越线' : '', r.repeats >= 3 ? '重复' : '']
        .filter(Boolean)
        .join('、') || '未越线';
    table.push(
      [
        '',
        r.id,
        r.name.replaceAll('|', '\\|'),
        r.A.toFixed(2),
        r.B.toFixed(2),
        r.meanA.toFixed(4),
        r.meanB.toFixed(4),
        r.p99A.toFixed(4),
        r.p99B.toFixed(4),
        r.delta.toFixed(2),
        r.cost.toFixed(2),
        r.aa.toFixed(2),
        r.MADa.toFixed(2) + ' / ' + r.MADb.toFixed(2),
        r.repeats,
        note,
        '',
      ].join('|'),
    );
  }
  writeFileSync(join(dir, 'summary.md'), table.join('\n') + '\n');
  console.log(
    rows.length +
      ' cases, ' +
      rows.filter((r) => r.noisy).length +
      ' noisy, ' +
      rows.filter((r) => r.alert).length +
      ' flagged',
  );
}
