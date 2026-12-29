import { ARAM_3V3_MODE, ARAM_5V5_MODE } from '../data/game-mode';
import { ARENA_V1_BLUEPRINT } from '../data/map-blueprint';
import { compileMap } from './map-compiler';
import { SIM_HZ, SimWorld } from './sim-world';

/** Headless batch AI-vs-AI match runner & tuning report generator (Layer 2: zero DOM). */

export interface BatchOptions {
  readonly matches: number;
  readonly teamSize: 3 | 5;
  readonly maxMatchSec: number;
  readonly baseSeed: number;
}

export interface StatCounter {
  picks: number;
  wins: number;
  decidedPicks?: number;
}

export interface BatchReport {
  readonly matchesRequested: number;
  readonly matchesCompleted: number;
  readonly teamSize: 3 | 5;
  readonly blueWins: number;
  readonly redWins: number;
  readonly timeouts: number;
  readonly avgDurationSec: number;
  readonly minDurationSec: number;
  readonly maxDurationSec: number;
  readonly medianDurationSec: number;
  readonly p95DurationSec: number;
  readonly avgFirstTowerFallSec: number;
  readonly shallowDamageShare: number;
  readonly avgWallSlamsPerMatch: number;
  readonly avgRunesCapturedPerMatch: number;
  readonly avgShallowFightsPerMatch: number;
  readonly heroStats: Readonly<Record<string, StatCounter>>;
  readonly augmentStats: Readonly<Record<string, StatCounter>>;
  readonly itemStats: Readonly<Record<string, StatCounter>>;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx] ?? 0;
}

export function runHeadlessBatch(options: BatchOptions): BatchReport {
  const map = compileMap(ARENA_V1_BLUEPRINT);
  const mode = options.teamSize === 5 ? ARAM_5V5_MODE : ARAM_3V3_MODE;
  const maxTicks = Math.max(1, Math.floor(options.maxMatchSec * SIM_HZ));

  let blueWins = 0;
  let redWins = 0;
  let timeouts = 0;
  let totalDurationSec = 0;
  let minDurationSec = Infinity;
  let maxDurationSec = 0;
  let totalRunes = 0;
  let totalShallowEvents = 0;
  let totalDamageEvents = 0;
  let totalWallSlams = 0;
  let firstTowerFallSum = 0;
  let firstTowerFallCount = 0;
  const durations: number[] = [];

  const heroStats: Record<string, StatCounter> = {};
  const augmentStats: Record<string, StatCounter> = {};
  const itemStats: Record<string, StatCounter> = {};

  for (let m = 0; m < options.matches; m++) {
    const world = new SimWorld(map, 'blue', options.baseSeed + m * 7919, {
      matchLoop: true,
      mode,
      aiHeroes: true,
      aiAllHeroes: true,
      enableAugments: true,
    });

    let shallowHits = 0;
    let matchFirstTowerSec: number | null = null;
    let lastSnap = world.getSnapshot();
    for (let t = 0; t < maxTicks; t++) {
      lastSnap = world.step();
      for (let i = 0; i < lastSnap.combatEvents.length; i++) {
        const ev = lastSnap.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'damage') {
          totalDamageEvents++;
          if (map.sampleAt(ev.x, ev.z).zone === 'river') {
            shallowHits++;
          }
        } else if (ev.kind === 'wallSlam') {
          totalWallSlams++;
        } else if (ev.kind === 'structureDestroyed' && matchFirstTowerSec === null) {
          matchFirstTowerSec = lastSnap.simTimeSec;
        }
      }
      if (lastSnap.matchState !== 'playing') break;
    }

    const dur = lastSnap.simTimeSec;
    durations.push(dur);
    totalDurationSec += dur;
    if (dur < minDurationSec) minDurationSec = dur;
    if (dur > maxDurationSec) maxDurationSec = dur;
    if (matchFirstTowerSec !== null) {
      firstTowerFallSum += matchFirstTowerSec;
      firstTowerFallCount++;
    }
    totalRunes += world.getRunesCapturedCount();
    totalShallowEvents += shallowHits;

    const winnerTeam =
      lastSnap.matchState === 'blue-victory'
        ? 'blue'
        : lastSnap.matchState === 'red-victory'
          ? 'red'
          : null;
    if (winnerTeam === 'blue') blueWins++;
    else if (winnerTeam === 'red') redWins++;
    else timeouts++;

    for (const u of lastSnap.units) {
      if (!u.isHero) continue;
      const decided = winnerTeam !== null;
      const won = decided && u.team === winnerTeam;
      if (u.heroId) {
        const hs = heroStats[u.heroId] ?? { picks: 0, wins: 0, decidedPicks: 0 };
        hs.picks++;
        if (decided) hs.decidedPicks = (hs.decidedPicks ?? 0) + 1;
        if (won) hs.wins++;
        heroStats[u.heroId] = hs;
      }
      for (const augId of u.augmentIds) {
        const as = augmentStats[augId] ?? { picks: 0, wins: 0, decidedPicks: 0 };
        as.picks++;
        if (decided) as.decidedPicks = (as.decidedPicks ?? 0) + 1;
        if (won) as.wins++;
        augmentStats[augId] = as;
      }
      const simUnit = world.getUnit(u.id);
      if (simUnit?.economy) {
        for (const slot of simUnit.economy.slots) {
          const is = itemStats[slot.item.id] ?? { picks: 0, wins: 0, decidedPicks: 0 };
          is.picks++;
          if (decided) is.decidedPicks = (is.decidedPicks ?? 0) + 1;
          if (won) is.wins++;
          itemStats[slot.item.id] = is;
        }
      }
    }
  }

  durations.sort((a, b) => a - b);
  const n = Math.max(1, options.matches);
  return {
    matchesRequested: options.matches,
    matchesCompleted: options.matches,
    teamSize: options.teamSize,
    blueWins,
    redWins,
    timeouts,
    avgDurationSec: Number((totalDurationSec / n).toFixed(2)),
    minDurationSec: Number((minDurationSec === Infinity ? 0 : minDurationSec).toFixed(2)),
    maxDurationSec: Number(maxDurationSec.toFixed(2)),
    medianDurationSec: Number(percentile(durations, 0.5).toFixed(2)),
    p95DurationSec: Number(percentile(durations, 0.95).toFixed(2)),
    avgFirstTowerFallSec: Number(
      (firstTowerFallCount > 0 ? firstTowerFallSum / firstTowerFallCount : 0).toFixed(2),
    ),
    shallowDamageShare: Number(
      (totalDamageEvents > 0 ? totalShallowEvents / totalDamageEvents : 0).toFixed(4),
    ),
    avgWallSlamsPerMatch: Number((totalWallSlams / n).toFixed(2)),
    avgRunesCapturedPerMatch: Number((totalRunes / n).toFixed(2)),
    avgShallowFightsPerMatch: Number((totalShallowEvents / n).toFixed(2)),
    heroStats,
    augmentStats,
    itemStats,
  };
}
