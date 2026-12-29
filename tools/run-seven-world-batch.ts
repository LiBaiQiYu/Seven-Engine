import fs from 'node:fs';
import path from 'node:path';
import { runHeadlessBatch } from '../apps/seven-world/src/sim/batch-runner';

const rawArgs = process.argv.slice(2);
let jsonOut: string | null = null;
const posArgs: string[] = [];
for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--json' && rawArgs[i + 1]) {
    jsonOut = rawArgs[++i] ?? null;
  } else if (arg) {
    posArgs.push(arg);
  }
}

const matches = Number(posArgs[0] ?? '30');
const teamSize: 3 | 5 = posArgs[1] === '5' ? 5 : 3;
const maxMatchSec = Number(posArgs[2] ?? '1200');
const baseSeed = Number(posArgs[3] ?? '20261226');

const t0 = Date.now();
const report = runHeadlessBatch({ matches, teamSize, maxMatchSec, baseSeed });
const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
const decided = report.blueWins + report.redWins;
const blueDecidedPct = decided > 0 ? ((report.blueWins / decided) * 100).toFixed(1) : 'N/A';

console.log(
  `=== Seven World Headless Batch (${report.matchesCompleted} x ${report.teamSize}v${report.teamSize}, max ${maxMatchSec}s, seed=${baseSeed}) ===`,
);
console.log(`Elapsed: ${elapsedSec}s`);
console.log(
  `Wins: Blue ${report.blueWins} | Red ${report.redWins} | Timeouts ${report.timeouts} (blueShareOfDecided=${blueDecidedPct}%)`,
);
console.log(
  `Duration (s): avg=${report.avgDurationSec} | median=${report.medianDurationSec} | p95=${report.p95DurationSec} | min=${report.minDurationSec} | max=${report.maxDurationSec}`,
);
console.log(
  `Pacing: avgFirstTower=${report.avgFirstTowerFallSec}s | avgRunes=${report.avgRunesCapturedPerMatch} | shallowDmgShare=${(report.shallowDamageShare * 100).toFixed(1)}% | avgWallSlams=${report.avgWallSlamsPerMatch}`,
);

const fmtStats = (
  rec: Readonly<Record<string, { picks: number; wins: number; decidedPicks?: number }>>,
) =>
  Object.entries(rec)
    .sort((a, b) => b[1].picks - a[1].picks)
    .map(([id, s]) => {
      const allPct = ((s.wins / Math.max(1, s.picks)) * 100).toFixed(1);
      const decPct =
        s.decidedPicks && s.decidedPicks > 0
          ? `${((s.wins / s.decidedPicks) * 100).toFixed(1)}% dec`
          : 'N/A dec';
      return `  ${id}: ${s.wins}/${s.picks} (${allPct}% all | ${decPct}, nDec=${s.decidedPicks ?? 0})`;
    });

console.log('\nHeroes:');
for (const line of fmtStats(report.heroStats)) console.log(line);

console.log('\nItems:');
for (const line of fmtStats(report.itemStats)) console.log(line);

console.log('\nAugments (top 12 by picks):');
for (const line of fmtStats(report.augmentStats).slice(0, 12)) console.log(line);

if (jsonOut) {
  const absOut = path.resolve(jsonOut);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(
    absOut,
    JSON.stringify({ ...report, baseSeed, maxMatchSec, elapsedSec: Number(elapsedSec) }, null, 2) +
      '\n',
    'utf8',
  );
  console.log(`\nWrote JSON report: ${absOut}`);
}
