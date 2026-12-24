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
  readonly avgRunesCapturedPerMatch: number;
  readonly avgShallowFightsPerMatch: number;
  readonly heroStats: Readonly<Record<string, StatCounter>>;
  readonly augmentStats: Readonly<Record<string, StatCounter>>;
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

  const heroStats: Record<string, StatCounter> = {};
  const augmentStats: Record<string, StatCounter> = {};

  for (let m = 0; m < options.matches; m++) {
    const world = new SimWorld(map, 'blue', options.baseSeed + m * 7919, {
      matchLoop: true,
      mode,
      aiHeroes: true,
      aiAllHeroes: true,
      enableAugments: true,
    });

    let shallowHits = 0;
    let lastSnap = world.getSnapshot();
    for (let t = 0; t < maxTicks; t++) {
      lastSnap = world.step();
      if (t % 15 === 0) {
        for (let i = 0; i < lastSnap.combatEvents.length; i++) {
          const ev = lastSnap.combatEvents[i];
          if (ev && ev.kind === 'damage' && map.sampleAt(ev.x, ev.z).zone === 'river') {
            shallowHits++;
          }
        }
      }
      if (lastSnap.matchState !== 'playing') break;
    }

    const dur = lastSnap.simTimeSec;
    totalDurationSec += dur;
    if (dur < minDurationSec) minDurationSec = dur;
    if (dur > maxDurationSec) maxDurationSec = dur;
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
      const won = winnerTeam !== null && u.team === winnerTeam;
      if (u.heroId) {
        const hs = heroStats[u.heroId] ?? { picks: 0, wins: 0 };
        hs.picks++;
        if (won) hs.wins++;
        heroStats[u.heroId] = hs;
      }
      for (const augId of u.augmentIds) {
        const as = augmentStats[augId] ?? { picks: 0, wins: 0 };
        as.picks++;
        if (won) as.wins++;
        augmentStats[augId] = as;
      }
    }
  }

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
    avgRunesCapturedPerMatch: Number((totalRunes / n).toFixed(2)),
    avgShallowFightsPerMatch: Number((totalShallowEvents / n).toFixed(2)),
    heroStats,
    augmentStats,
  };
}
