import type { AudioSystem, MusicStateId } from '@ure/audio';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { THEME_BEATS_PER_BAR, THEME_BPM, THEME_TOTAL_BARS, type MusicStemId } from './music-score';

const STEM_CLIPS: Readonly<Record<MusicStemId, string>> = {
  normal: 'sw:music.stem.normal',
  tension: 'sw:music.stem.tension',
  combat: 'sw:music.stem.combat',
  intense: 'sw:music.stem.intense',
};

export interface MusicSampleRateHints {
  readonly deviceMemory?: number | undefined;
  readonly hardwareConcurrency?: number | undefined;
}

/**
 * Hardware-aware BGM synthesis sample rate selector:
 * - Low-memory / low-core devices (`<= 4 GB` or `<= 4 cores`): `22050 Hz` (~88 MB PCM, -33%)
 * - Default desktop devices: `24000 Hz` (~96 MB PCM, -25% RAM & Worker startup CPU)
 */
export function resolveMusicSampleRate(hints?: MusicSampleRateHints): number {
  let mem = hints?.deviceMemory;
  let cores = hints?.hardwareConcurrency;
  if (!hints) {
    const nav = (globalThis as { navigator?: unknown }).navigator;
    if (nav && typeof nav === 'object') {
      const rec = nav as { deviceMemory?: unknown; hardwareConcurrency?: unknown };
      if (typeof rec.deviceMemory === 'number') mem = rec.deviceMemory;
      if (typeof rec.hardwareConcurrency === 'number') cores = rec.hardwareConcurrency;
    }
  }
  if ((mem !== undefined && mem <= 4) || (cores !== undefined && cores <= 4)) {
    return 22050;
  }
  return 24000;
}

const STINGER_CLIPS: Readonly<Record<'victory' | 'defeat', string>> = {
  victory: 'sw:music.stinger.victory',
  defeat: 'sw:music.stinger.defeat',
};

/**
 * Adaptive Music Director for Seven World:
 * - Synthesizes the 4 phase-locked orchestral stems of "Rift of Tides" off-thread via Web Worker
 *   (zero frame stutter!), or registers lightweight placeholder stems in headless Node tests.
 * - Evaluates live combat intensity every frame and drives `AudioSystem.music` cleanly across
 *   `normal -> tension -> combat -> intense -> victory / defeat`.
 */
export class MusicDirector {
  private worker: Worker | null = null;
  private initialized = false;
  private ready = false;
  private pendingStart = false;
  private lastMatchState: string = 'playing';

  public init(audio: AudioSystem, options?: { readonly headlessStub?: boolean | undefined }): void {
    if (this.initialized) return;
    this.initialized = true;

    audio.music.configure({
      bpm: THEME_BPM,
      beatsPerBar: THEME_BEATS_PER_BAR,
      totalBars: THEME_TOTAL_BARS,
      upgradeDelaySec: 0.28,
      downgradeHoldSec: 4.5,
      defaultFadeSec: 1.35,
      stingerFadeOutSec: 0.9,
      layers: [
        {
          id: 'normal',
          clipId: STEM_CLIPS.normal,
          gainsByState: { normal: 0.85, tension: 0.82, combat: 0.72, intense: 0.65 },
        },
        {
          id: 'tension',
          clipId: STEM_CLIPS.tension,
          gainsByState: { normal: 0, tension: 0.75, combat: 0.8, intense: 0.85 },
        },
        {
          id: 'combat',
          clipId: STEM_CLIPS.combat,
          gainsByState: { normal: 0, tension: 0, combat: 0.85, intense: 0.9 },
        },
        {
          id: 'intense',
          clipId: STEM_CLIPS.intense,
          gainsByState: { normal: 0, tension: 0, combat: 0, intense: 0.92 },
        },
      ],
      stingers: {
        victory: STINGER_CLIPS.victory,
        defeat: STINGER_CLIPS.defeat,
      },
    });

    if (options?.headlessStub || typeof Worker !== 'function') {
      // Headless Node/Vitest or environments without Web Worker: register tiny deterministic stubs.
      const stub = new Float32Array(256);
      for (const id of Object.values(STEM_CLIPS)) audio.registerPcmClip(id, [stub, stub], 22050);
      for (const id of Object.values(STINGER_CLIPS)) audio.registerPcmClip(id, [stub, stub], 22050);
      this.ready = true;
      return;
    }

    // Real browser: synthesize orchestral stems completely off the main thread!
    const sampleRate = resolveMusicSampleRate();
    try {
      this.worker = new Worker(new URL('./music-worker.ts', import.meta.url), { type: 'module' });
      const received = new Set<string>();
      this.worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as {
          kind?: string;
          id?: string;
          sampleRate?: number;
          left?: Float32Array;
          right?: Float32Array;
        };
        if (msg.kind === 'stem-ready' && msg.id && msg.left && msg.right) {
          const clipId = STEM_CLIPS[msg.id as MusicStemId];
          if (clipId) {
            audio.registerPcmClip(clipId, [msg.left, msg.right], msg.sampleRate ?? sampleRate);
            received.add(msg.id);
          }
        } else if (msg.kind === 'stinger-ready' && msg.id && msg.left && msg.right) {
          const clipId = STINGER_CLIPS[msg.id as 'victory' | 'defeat'];
          if (clipId) {
            audio.registerPcmClip(clipId, [msg.left, msg.right], msg.sampleRate ?? sampleRate);
          }
        } else if (msg.kind === 'done') {
          this.ready = received.size >= 4;
          if (this.ready && this.pendingStart) {
            this.pendingStart = false;
            audio.music.start('normal');
          }
          this.worker?.terminate();
          this.worker = null;
        }
      };
      this.worker.postMessage({ kind: 'render-all', sampleRate });
    } catch {
      this.worker = null;
    }
  }

  public start(audio: AudioSystem): void {
    if (this.ready) {
      audio.music.start('normal');
    } else {
      this.pendingStart = true;
    }
  }

  public update(audio: AudioSystem, snapshot: SimWorldSnapshot): void {
    // Match victory / defeat stingers
    if (snapshot.matchState !== this.lastMatchState) {
      this.lastMatchState = snapshot.matchState;
      if (snapshot.matchState === 'blue-victory' || snapshot.matchState === 'red-victory') {
        const playerWon =
          (snapshot.matchState === 'blue-victory' && snapshot.activeTeam === 'blue') ||
          (snapshot.matchState === 'red-victory' && snapshot.activeTeam === 'red');
        audio.music.requestState(playerWon ? 'victory' : 'defeat', true);
        return;
      }
      if (snapshot.matchState === 'playing' && this.ready) {
        audio.music.start('normal');
      }
    }

    if (!this.ready) return;
    const state = this.evaluateDesiredState(snapshot);
    audio.music.requestState(state);
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.initialized = false;
    this.ready = false;
    this.pendingStart = false;
  }

  private evaluateDesiredState(snapshot: SimWorldSnapshot): MusicStateId {
    if (snapshot.matchState === 'blue-victory' || snapshot.matchState === 'red-victory') {
      const won =
        (snapshot.matchState === 'blue-victory' && snapshot.activeTeam === 'blue') ||
        (snapshot.matchState === 'red-victory' && snapshot.activeTeam === 'red');
      return won ? 'victory' : 'defeat';
    }

    const player = snapshot.units.find((u) => u.isPlayer);
    if (!player) return 'normal';

    let nearbyEnemies = 0;
    let combatEventsInTick = 0;
    let heroDamageOrKill = false;
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.isHero || u.team === player.team) continue;
      if (Math.hypot(u.x - player.x, u.z - player.z) <= 26) nearbyEnemies++;
    }
    for (let i = 0; i < snapshot.combatEvents.length; i++) {
      const ev = snapshot.combatEvents[i];
      if (!ev) continue;
      if (ev.kind === 'damage' || ev.kind === 'aoeDetonate' || ev.kind === 'wallSlam')
        combatEventsInTick++;
      if (ev.kind === 'death' || ev.kind === 'structureDestroyed' || ev.kind === 'runeCaptured')
        heroDamageOrKill = true;
    }

    const lowHp = player.alive && player.hp / Math.max(1, player.maxHp) < 0.35;
    if (
      snapshot.overloadActive ||
      (nearbyEnemies >= 2 && combatEventsInTick >= 2) ||
      heroDamageOrKill
    ) {
      return 'intense';
    }
    if (combatEventsInTick >= 1 || lowHp) return 'combat';
    if (nearbyEnemies >= 1 || snapshot.tidalRune.state === 'active') return 'tension';
    return 'normal';
  }
}
