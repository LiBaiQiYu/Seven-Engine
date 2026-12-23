import { Vector3, clamp } from '@ure/math';
import { AudioSystem, type IAudioSource, type IAudioSystem } from '@ure/audio';
import type { BirdHandle } from '../bird';
import {
  FB_CLIPS,
  synthBillSnap,
  synthChirp,
  synthForestAmbience,
  synthGnatBuzz,
  synthPreenRustle,
  synthRuffle,
  synthWingFlick,
  synthWingHum,
} from './sound-clips';

export interface FeatherBirdSoundSnapshot {
  readonly enabled: boolean;
  readonly unlocked: boolean;
  readonly paused: boolean;
  readonly masterVolume: number;
  readonly ambienceVolume: number;
  readonly chirpsPlayed: number;
  readonly rustlesPlayed: number;
  readonly wingHumActive: boolean;
  readonly wingHumGain: number;
  readonly wingHumPitch: number;
  readonly gnatBuzzActive: boolean;
  readonly forestActive: boolean;
}

export interface FeatherBirdSound {
  unlock(): boolean;
  setEnabled(on: boolean): void;
  setVolume(volume: number): void;
  setAmbience(volume: number): void;
  setPaused(paused: boolean): void;
  update(
    dt: number,
    listenerPos: Vector3,
    listenerForward: Vector3,
    listenerUp: Vector3,
    bugPos?: Vector3 | null,
    bugVel?: Vector3 | null,
  ): void;
  getSnapshot(): FeatherBirdSoundSnapshot;
  dispose(): void;
}

export interface FeatherBirdSoundOptions {
  readonly initialEnabled?: boolean;
  readonly initialVolume?: number;
  readonly initialAmbience?: number;
}

/**
 * Spatial 3D soundscape controller for `feather-bird`, powered exclusively by `@ure/audio`
 * (ADR-0114): bus mixing, rear-hemisphere head shadow, air absorption, and flight Doppler.
 */
export function createFeatherBirdSound(
  audio: IAudioSystem,
  bird: BirdHandle,
  options: FeatherBirdSoundOptions = {},
): FeatherBirdSound {
  // Register pure deterministic PCM clip generators (zero external audio files).
  audio.registerProceduralGenerator(FB_CLIPS.forest, synthForestAmbience);
  audio.registerProceduralGenerator(FB_CLIPS.chirps[0], (sr) => synthChirp(sr, 0));
  audio.registerProceduralGenerator(FB_CLIPS.chirps[1], (sr) => synthChirp(sr, 1));
  audio.registerProceduralGenerator(FB_CLIPS.chirps[2], (sr) => synthChirp(sr, 2));
  audio.registerProceduralGenerator(FB_CLIPS.wingHum, synthWingHum);
  audio.registerProceduralGenerator(FB_CLIPS.wingFlick, synthWingFlick);
  audio.registerProceduralGenerator(FB_CLIPS.ruffle, synthRuffle);
  audio.registerProceduralGenerator(FB_CLIPS.preen, synthPreenRustle);
  audio.registerProceduralGenerator(FB_CLIPS.billSnap, synthBillSnap);
  audio.registerProceduralGenerator(FB_CLIPS.gnatBuzz, synthGnatBuzz);

  // Scene scale is 1 unit ≈ 10 cm, so lower speedOfSound yields natural audible Doppler in flight.
  if (audio instanceof AudioSystem) {
    audio.listener.speedOfSound = 42;
  }

  let enabled = options.initialEnabled ?? true;
  let masterVol = clamp(options.initialVolume ?? 0.75, 0, 1);
  let ambienceVol = clamp(options.initialAmbience ?? 0.55, 0, 1);
  let paused = false;
  let unlocked = false;
  let disposed = false;

  audio.masterVolume = masterVol;
  audio.muted = !enabled;
  audio.setBusVolume('ambient', ambienceVol * 0.42);
  audio.setBusVolume('voice', 0.95);
  audio.setBusVolume('sfx', 0.85);
  audio.setBusVolume('ui', 0.7);

  const forestSrc: IAudioSource = audio.createSource({
    id: 'fb.forest',
    clipId: FB_CLIPS.forest,
    spatial: false,
    bus: 'ambient',
    loop: true,
    volume: 0.75,
  });
  const wingHumSrc: IAudioSource = audio.createSource({
    id: 'fb.wing-hum',
    clipId: FB_CLIPS.wingHum,
    spatial: true,
    bus: 'sfx',
    loop: true,
    volume: 0.001,
    refDistance: 1.4,
    maxDistance: 14,
    dopplerFactor: 1,
    airAbsorption: 0.72,
  });
  const gnatSrc: IAudioSource = audio.createSource({
    id: 'fb.gnat-buzz',
    clipId: FB_CLIPS.gnatBuzz,
    spatial: true,
    bus: 'sfx',
    loop: true,
    volume: 0.001,
    refDistance: 0.9,
    maxDistance: 9,
    dopplerFactor: 1,
    airAbsorption: 0.8,
  });

  // Pre-allocated scratch vectors (zero allocations per frame).
  const headPos = new Vector3();
  const billPos = new Vector3();
  const prevRoot = new Vector3().copy(bird.rootPosition);
  const birdVel = new Vector3();
  const prevListener = new Vector3();
  const listenerVel = new Vector3();
  let hasPrevListener = false;

  let prevJaw = 0;
  let chirpCooldown = 0;
  let preenCooldown = 0.15;
  let hopBusyPrev = false;
  let wingHumLevel = 0;
  let gnatLevel = 0;
  let chirpSeq = 0;
  let chirpsPlayed = 0;
  let rustlesPlayed = 0;

  const playOneShot = (
    clipId: string,
    pos: Vector3,
    bus: 'sfx' | 'voice',
    volume: number,
    pitch: number,
    dopplerFactor = 0.25,
    airAbsorption = 0.72,
  ): void => {
    if (!enabled || paused || !unlocked || disposed) return;
    audio.playOneShot({
      clipId,
      position: pos,
      velocity: birdVel,
      bus,
      volume,
      pitch,
      refDistance: 1.5,
      maxDistance: 16,
      dopplerFactor,
      airAbsorption,
    });
  };

  bird.mind.on('startle', (e) => {
    bird.headPosition(headPos);
    playOneShot(
      FB_CLIPS.wingFlick,
      headPos,
      'sfx',
      0.32 + e.strength * 0.28,
      0.95 + bird.mind.rng() * 0.18,
      0.4,
      0.65,
    );
    rustlesPlayed++;
  });
  bird.mind.on('ruffle', (e) => {
    bird.headPosition(headPos);
    const clip = e.kind === 'throat' ? FB_CLIPS.wingFlick : FB_CLIPS.ruffle;
    const vol = e.kind === 'throat' ? 0.22 : e.kind === 'shake' ? 0.56 : 0.42;
    playOneShot(clip, headPos, 'sfx', vol, 0.92 + bird.mind.rng() * 0.16, 0.15, 0.7);
    rustlesPlayed++;
  });
  bird.mind.on('strike', () => {
    bird.billTip(billPos);
    playOneShot(FB_CLIPS.billSnap, billPos, 'sfx', 0.36, 0.95 + bird.mind.rng() * 0.12, 0.2, 0.75);
  });
  bird.mind.on('ate', () => {
    bird.billTip(billPos);
    playOneShot(
      FB_CLIPS.chirps[chirpSeq++ % 3] ?? FB_CLIPS.chirps[0],
      billPos,
      'voice',
      0.16,
      1.16 + bird.mind.rng() * 0.08,
      0.25,
      0.7,
    );
    chirpsPlayed++;
  });

  const syncForest = (): void => {
    if (enabled && !paused && unlocked && !disposed) {
      if (forestSrc.state === 'stopped') forestSrc.play();
      else if (forestSrc.state === 'paused') forestSrc.resume();
    } else if (forestSrc.state === 'playing') {
      forestSrc.pause();
    }
  };

  return {
    unlock(): boolean {
      if (disposed) return false;
      const ok = audio.unlock();
      if (ok) {
        unlocked = true;
        syncForest();
      }
      return ok;
    },
    setEnabled(on: boolean): void {
      enabled = on;
      audio.muted = !on;
      if (!on) {
        if (wingHumSrc.state === 'playing') wingHumSrc.stop();
        if (gnatSrc.state === 'playing') gnatSrc.stop();
      }
      syncForest();
    },
    setVolume(volume: number): void {
      masterVol = clamp(volume, 0, 1);
      audio.masterVolume = masterVol;
    },
    setAmbience(volume: number): void {
      ambienceVol = clamp(volume, 0, 1);
      audio.setBusVolume('ambient', ambienceVol * 0.42);
    },
    setPaused(on: boolean): void {
      paused = on;
      if (on) {
        if (wingHumSrc.state === 'playing') wingHumSrc.pause();
        if (gnatSrc.state === 'playing') gnatSrc.pause();
      } else {
        if (wingHumSrc.state === 'paused') wingHumSrc.resume();
        if (gnatSrc.state === 'paused') gnatSrc.resume();
      }
      syncForest();
    },
    update(dt, listenerPos, listenerForward, listenerUp, bugPos, bugVel): void {
      if (disposed) return;
      const safeDt = Math.max(dt, 0);

      // Compute bird & listener velocities for Doppler shift.
      if (safeDt > 1e-4) {
        birdVel.subVectors(bird.rootPosition, prevRoot).scale(1 / safeDt);
        // Clamp teleport/reset spikes.
        if (birdVel.lengthSq() > 900) birdVel.set(0, 0, 0);
        if (hasPrevListener) {
          listenerVel.subVectors(listenerPos, prevListener).scale(1 / safeDt);
          if (listenerVel.lengthSq() > 400) listenerVel.set(0, 0, 0);
        } else {
          listenerVel.set(0, 0, 0);
          hasPrevListener = true;
        }
      } else {
        birdVel.set(0, 0, 0);
        listenerVel.set(0, 0, 0);
      }
      prevRoot.copy(bird.rootPosition);
      prevListener.copy(listenerPos);

      audio.setListenerTransform(listenerPos, listenerForward, listenerUp, listenerVel);
      if (!unlocked || !enabled || paused) {
        audio.update();
        return;
      }

      bird.headPosition(headPos);
      bird.billTip(billPos);

      // --- 1. Song syllable chirps synchronized to jaw/gorget pumping ---
      chirpCooldown = Math.max(0, chirpCooldown - safeDt);
      const jawNow = bird.pose.jaw;
      if (bird.singing && jawNow > 0.14 && jawNow > prevJaw + 0.025 && chirpCooldown <= 0) {
        const clip = FB_CLIPS.chirps[chirpSeq++ % 3] ?? FB_CLIPS.chirps[0];
        playOneShot(
          clip,
          billPos,
          'voice',
          clamp(0.24 + jawNow * 0.45, 0.22, 0.52),
          0.94 + bird.mind.rng() * 0.14,
          0.35,
          0.74,
        );
        chirpCooldown = 0.052;
        chirpsPlayed++;
      }
      prevJaw = jawNow;

      // --- 2. Preening feather-barb rustles ---
      if (bird.preening && safeDt > 0) {
        preenCooldown -= safeDt;
        if (preenCooldown <= 0) {
          playOneShot(
            FB_CLIPS.preen,
            billPos,
            'sfx',
            0.2 + bird.mind.rng() * 0.14,
            0.9 + bird.mind.rng() * 0.24,
            0.15,
            0.72,
          );
          preenCooldown = 0.28 + bird.mind.rng() * 0.22;
          rustlesPlayed++;
        }
      } else {
        preenCooldown = 0.14;
      }

      // --- 3. Hop soft wing flick ---
      const hopLayer = bird.layers.find((l) => l.name === 'hop') as { busy?: boolean } | undefined;
      const hopBusy = Boolean(hopLayer?.busy);
      if (hopBusy && !hopBusyPrev) {
        playOneShot(
          FB_CLIPS.wingFlick,
          headPos,
          'sfx',
          0.24,
          1.08 + bird.mind.rng() * 0.12,
          0.3,
          0.7,
        );
        rustlesPlayed++;
      }
      hopBusyPrev = hopBusy;

      // --- 4. Continuous hummingbird wing-beat hum with flight Doppler ---
      const spread = Math.max(bird.pose.wing.L.spread, bird.pose.wing.R.spread);
      const speed = birdVel.length();
      const targetWing =
        bird.fleeing || spread > 0.25 || !bird.perched
          ? bird.away
            ? 0.08
            : clamp(0.28 + spread * 0.28 + speed * 0.045, 0.22, 0.88)
          : 0;
      const wingRate = targetWing > wingHumLevel ? 14 : 6;
      wingHumLevel += (targetWing - wingHumLevel) * (1 - Math.exp(-safeDt * wingRate));
      wingHumSrc.position.copy(headPos);
      wingHumSrc.velocity.copy(birdVel);
      wingHumSrc.volume = wingHumLevel;
      wingHumSrc.pitch = clamp(0.92 + spread * 0.12 + Math.min(speed, 12) * 0.016, 0.85, 1.32);
      if (wingHumLevel > 0.015) {
        if (wingHumSrc.state === 'stopped') wingHumSrc.play();
        else if (wingHumSrc.state === 'paused') wingHumSrc.resume();
      } else if (wingHumSrc.state === 'playing') {
        wingHumSrc.stop();
      }

      // --- 5. Active gnat / fly spatial wing buzz ---
      if (bugPos) {
        gnatLevel += (0.28 - gnatLevel) * (1 - Math.exp(-safeDt * 10));
        gnatSrc.position.copy(bugPos);
        if (bugVel) gnatSrc.velocity.copy(bugVel);
        else gnatSrc.velocity.set(0, 0, 0);
        gnatSrc.volume = gnatLevel;
        if (gnatSrc.state === 'stopped') gnatSrc.play();
        else if (gnatSrc.state === 'paused') gnatSrc.resume();
      } else {
        gnatLevel += (0 - gnatLevel) * (1 - Math.exp(-safeDt * 8));
        gnatSrc.volume = gnatLevel;
        if (gnatLevel < 0.01 && gnatSrc.state === 'playing') gnatSrc.stop();
      }

      audio.update();
    },
    getSnapshot(): FeatherBirdSoundSnapshot {
      return {
        enabled,
        unlocked,
        paused,
        masterVolume: masterVol,
        ambienceVolume: ambienceVol,
        chirpsPlayed,
        rustlesPlayed,
        wingHumActive: wingHumSrc.state === 'playing',
        wingHumGain: wingHumSrc.effectiveGain,
        wingHumPitch: wingHumSrc.effectivePitch,
        gnatBuzzActive: gnatSrc.state === 'playing',
        forestActive: forestSrc.state === 'playing',
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      forestSrc.stop();
      wingHumSrc.stop();
      gnatSrc.stop();
    },
  };
}
