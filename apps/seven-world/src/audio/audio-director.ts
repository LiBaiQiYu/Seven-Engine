import {
  AudioSystem,
  WebAudioBackend,
  type AudioBusId,
  type AudioDebugSnapshot,
  type AudioSpatialMode,
  type IAudioBackend,
} from '@ure/audio';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildSevenWorldReverbZones, createSevenWorldOcclusionQuery } from './acoustic-world';
import { AmbientDirector, type AmbientAnchorsBundle } from './ambient-director';
import { CombatAudioBridge } from './combat-audio-bridge';
import { MusicDirector } from './music-director';
import { buildSevenWorldAudioEvents } from './sfx-events';
import { registerAbilitySynthClips } from './sfx-synth-abilities';
import { registerCombatSynthClips } from './sfx-synth-combat';
import { registerEnvSynthClips } from './sfx-synth-env';
import { registerHeroSignatureSynthClips } from './sfx-synth-hero-sigs';
import { type CameraAudioPose, SevenWorldSpatialListener } from './spatial-listener';

export interface SevenWorldAudioOptions {
  readonly backend?: IAudioBackend | undefined;
  readonly spatialMode?: AudioSpatialMode | undefined;
  readonly headlessMusicStub?: boolean | undefined;
  readonly maxVoices?: number | undefined;
  readonly maxOneShots?: number | undefined;
}

/**
 * Unified Seven World MOBA Audio Director facade (Layer 5 / headless-testable with `MockAudioBackend`).
 * Owns strictly ONE `AudioSystem` (and thus strictly ONE browser `AudioContext`).
 */
export class SevenWorldAudioDirector {
  public readonly audio: AudioSystem;
  private readonly listener: SevenWorldSpatialListener;
  private readonly combatBridge: CombatAudioBridge;
  private readonly ambientDirector: AmbientDirector;
  private readonly musicDirector: MusicDirector;
  private readonly aliveStructures: { x: number; z: number; radius: number; alive: boolean }[] = [];
  private unlocked = false;
  private lastTickForStructureCache = -1;

  public constructor(map: CompiledMap, options: SevenWorldAudioOptions = {}) {
    const backend =
      options.backend ??
      new WebAudioBackend({
        initialMasterVolume: 0.78,
        initialSpatialMode: options.spatialMode ?? 'hrtf',
      });

    this.audio = new AudioSystem(backend, {
      maxVoices: options.maxVoices ?? 36,
      maxOneShots: options.maxOneShots ?? 32,
      cullGainThreshold: 0.004,
      spatialMode: options.spatialMode ?? 'hrtf',
      defaultReverbPreset: 'canyon',
      defaultReverbWet: 0.18,
    });
    this.audio.listener.speedOfSound = 95;

    // Register semantic event catalog + deterministic procedural synthesis banks
    this.audio.registerEvents(buildSevenWorldAudioEvents());
    const reg = (
      clipId: string,
      gen: Parameters<AudioSystem['registerProceduralGenerator']>[1],
    ): void => {
      this.audio.registerProceduralGenerator(clipId, gen);
    };
    registerCombatSynthClips(reg);
    registerAbilitySynthClips(reg);
    registerHeroSignatureSynthClips(reg);
    registerEnvSynthClips(reg);

    // Default MOBA mix balance (leaves headroom for combat cues & voice)
    this.audio.setBusVolume('master', 0.85);
    this.audio.setBusVolume('music', 0.42);
    this.audio.setBusVolume('combat', 0.96);
    this.audio.setBusVolume('sfx', 0.82);
    this.audio.setBusVolume('ambient', 0.56);
    this.audio.setBusVolume('ui', 0.78);
    this.audio.setBusVolume('voice', 0.9);

    // Acoustic reverb zones & low-cost occlusion query
    for (const z of buildSevenWorldReverbZones()) {
      this.audio.addReverbZone(z);
    }
    this.audio.setOcclusionQuery(createSevenWorldOcclusionQuery(map, () => this.aliveStructures));

    this.listener = new SevenWorldSpatialListener(map);
    this.combatBridge = new CombatAudioBridge(map);
    this.ambientDirector = new AmbientDirector();
    this.musicDirector = new MusicDirector();
    this.musicDirector.init(this.audio, { headlessStub: options.headlessMusicStub });
  }

  public setAmbientAnchors(bundle: AmbientAnchorsBundle): void {
    this.ambientDirector.setAnchors(bundle);
  }

  public unlock(): boolean {
    const ok = this.audio.unlock();
    if (ok && !this.unlocked) {
      this.unlocked = true;
      this.ambientDirector.start(this.audio);
      this.musicDirector.start(this.audio);
    }
    return ok;
  }

  public isMuted(): boolean {
    return this.audio.muted;
  }

  public setMuted(muted: boolean): void {
    this.audio.muted = muted;
  }

  public toggleMute(): boolean {
    this.audio.muted = !this.audio.muted;
    return this.audio.muted;
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    this.audio.setBusVolume(bus, volume);
  }

  public getBusVolume(bus: AudioBusId): number {
    return this.audio.getBusVolume(bus);
  }

  public setSpatialMode(mode: AudioSpatialMode): void {
    this.audio.setSpatialMode(mode);
  }

  public getSpatialMode(): AudioSpatialMode {
    return this.audio.getSpatialMode();
  }

  public suspend(): void {
    this.audio.suspend();
  }

  public resume(): void {
    this.audio.resumeContext();
  }

  public playUiOrder(kind: 'move' | 'attack'): void {
    if (!this.unlocked || this.audio.muted) return;
    this.audio.triggerEvent(kind === 'attack' ? 'ui.order.attack' : 'ui.order.move');
  }

  public playUiShop(kind: 'buy' | 'sell'): void {
    if (!this.unlocked || this.audio.muted) return;
    this.audio.triggerEvent(kind === 'buy' ? 'ui.shop.buy' : 'ui.shop.sell');
  }

  public playUiClick(): void {
    if (!this.unlocked || this.audio.muted) return;
    this.audio.triggerEvent('ui.click');
  }

  public playAbilityDenied(): void {
    if (!this.unlocked || this.audio.muted) return;
    this.audio.triggerEvent('ui.ability.denied');
  }

  public playUiDraft(kind: 'pick' | 'reroll' | 'augment'): void {
    if (!this.unlocked || this.audio.muted) return;
    this.audio.triggerEvent(
      kind === 'pick' ? 'ui.draft.pick' : kind === 'reroll' ? 'ui.draft.reroll' : 'ui.augment.pick',
    );
  }

  public resetMatch(): void {
    this.combatBridge.reset(this.audio);
  }

  public update(
    snapshot: SimWorldSnapshot,
    dt: number,
    cameraPose: CameraAudioPose,
    nightFactor = 0,
  ): void {
    if (snapshot.tick !== this.lastTickForStructureCache) {
      this.lastTickForStructureCache = snapshot.tick;
      const src = snapshot.structures;
      this.aliveStructures.length = src.length;
      for (let i = 0; i < src.length; i++) {
        const st = src[i];
        if (!st) continue;
        let slot = this.aliveStructures[i];
        if (!slot) {
          slot = { x: st.def.x, z: st.def.z, radius: st.def.radius, alive: st.alive };
          this.aliveStructures[i] = slot;
        } else {
          slot.x = st.def.x;
          slot.z = st.def.z;
          slot.radius = st.def.radius;
          slot.alive = st.alive;
        }
      }
    }

    // Spatial audio listener is driven strictly by the camera pose (never hero/unit position).
    this.listener.update(this.audio, cameraPose, dt);

    if (this.unlocked) {
      this.combatBridge.process(this.audio, snapshot);
      this.ambientDirector.update(
        this.audio,
        snapshot,
        dt,
        nightFactor,
        this.audio.mixer.getSnapshot().combatEnergy,
      );
      this.musicDirector.update(this.audio, snapshot);
    }

    this.audio.update(dt);
  }

  public getDebugSnapshot(): AudioDebugSnapshot {
    return this.audio.getDebugSnapshot();
  }

  public dispose(): void {
    this.combatBridge.reset(this.audio);
    this.ambientDirector.dispose(this.audio);
    this.musicDirector.dispose();
    this.audio.dispose();
    this.unlocked = false;
  }
}
