import { runHeadlessBatch } from '../apps/seven-world/src/sim/batch-runner';

const matches = Number(process.argv[2] ?? '30');
const teamSize: 3 | 5 = process.argv[3] === '5' ? 5 : 3;
const maxMatchSec = Number(process.argv[4] ?? '1200');
const baseSeed = Number(process.argv[5] ?? '20261226');

const t0 = Date.now();
const report = runHeadlessBatch({ matches, teamSize, maxMatchSec, baseSeed });
const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);

console.log(
  `=== Seven World Headless Batch (${report.matchesCompleted} x ${report.teamSize}v${report.teamSize}, max ${maxMatchSec}s) ===`,
);
console.log(`Elapsed: ${elapsedSec}s`);
console.log(`Wins: Blue ${report.blueWins} | Red ${report.redWins} | Timeouts ${report.timeouts}`);
console.log(
  `Duration (s): avg=${report.avgDurationSec} | median=${report.medianDurationSec} | p95=${report.p95DurationSec} | min=${report.minDurationSec} | max=${report.maxDurationSec}`,
);
console.log(
  `Pacing: avgFirstTower=${report.avgFirstTowerFallSec}s | avgRunes=${report.avgRunesCapturedPerMatch} | shallowDmgShare=${(report.shallowDamageShare * 100).toFixed(1)}% | avgWallSlams=${report.avgWallSlamsPerMatch}`,
);

const fmtStats = (rec: Readonly<Record<string, { picks: number; wins: number }>>) =>
  Object.entries(rec)
    .sort((a, b) => b[1].picks - a[1].picks)
    .map(
      ([id, s]) =>
        `  ${id}: ${s.wins}/${s.picks} (${((s.wins / Math.max(1, s.picks)) * 100).toFixed(1)}%)`,
    );

console.log('\nHeroes:');
for (const line of fmtStats(report.heroStats)) console.log(line);

console.log('\nItems:');
for (const line of fmtStats(report.itemStats)) console.log(line);

console.log('\nAugments (top 12 by picks):');
for (const line of fmtStats(report.augmentStats).slice(0, 12)) console.log(line);
