import { clamp } from '@ure/math';
import type { IAudioBackend, MusicDebugState, MusicStateId, MusicTrackConfig } from './contracts';

const MUSIC_INTENSITY: Readonly<Record<MusicStateId, number>> = {
  silent: 0,
  normal: 1,
  tension: 2,
  combat: 3,
  intense: 4,
  victory: 5,
  defeat: 5,
};

/**
 * Adaptive Dynamic Music engine (ADR-0139):
 * - Phase-locked multi-stem layering (`normal` / `tension` / `combat` / `intense`)
 * - Also works seamlessly as a single-track crossfade engine when given 1 layer per state
 * - Bar/beat quantization with anti-thrashing hysteresis so combat transitions feel musical
 * - Stingers (`victory` / `defeat`) smoothly fade looping stems with zero BGM overlap
 */
export class DynamicMusicEngine {
  private config: MusicTrackConfig | null = null;
  private playing = false;
  private currentState: MusicStateId = 'silent';
  private targetState: MusicStateId = 'normal';
  private pendingState: MusicStateId | null = null;
  private pendingHoldSec = 0;
  private activeStinger: 'victory' | 'defeat' | null = null;
  private stingerElapsedSec = 0;
  private clockSec = 0;

  private readonly layerCurrentGain = new Map<string, number>();
  private readonly layerTargetGain = new Map<string, number>();
  private readonly layerStarted = new Set<string>();
  private stingerSourceId: string | null = null;

  public constructor(
    private readonly backend: IAudioBackend,
    private readonly getMusicBusGain: () => number,
  ) {}

  public configure(config: MusicTrackConfig): void {
    this.stop(0);
    this.config = config;
    this.layerCurrentGain.clear();
    this.layerTargetGain.clear();
    this.layerStarted.clear();
    for (const layer of config.layers) {
      this.layerCurrentGain.set(layer.id, 0);
      this.layerTargetGain.set(layer.id, 0);
    }
    this.clockSec = 0;
    this.currentState = 'silent';
    this.targetState = 'normal';
    this.pendingState = null;
    this.activeStinger = null;
  }

  public isConfigured(): boolean {
    return this.config !== null;
  }

  public start(initialState: MusicStateId = 'normal'): void {
    const cfg = this.config;
    if (!cfg) return;
    if (this.playing && !this.activeStinger) {
      this.requestState(initialState, true);
      return;
    }
    this.stopStinger();
    this.playing = true;
    this.clockSec = 0;
    this.currentState = initialState;
    this.targetState = initialState;
    this.pendingState = null;
    this.pendingHoldSec = 0;

    const busGain = this.getMusicBusGain();
    for (const layer of cfg.layers) {
      const target = clamp(layer.gainsByState[initialState] ?? 0, 0, 1);
      this.layerTargetGain.set(layer.id, target);
      this.layerCurrentGain.set(layer.id, target);
      const sourceId = this.layerSourceId(layer.id);
      this.backend.startVoice(sourceId, layer.clipId, {
        gain: target * busGain,
        pan: 0,
        pitch: 1,
        loop: true,
        lowpassHz: 20000,
        bus: 'music',
        fadeInSec: 1.2,
      });
      this.layerStarted.add(layer.id);
    }
  }

  public stop(fadeOutSec = 0.6): void {
    this.stopStinger();
    if (this.config) {
      for (const layer of this.config.layers) {
        if (!this.layerStarted.has(layer.id)) continue;
        const sourceId = this.layerSourceId(layer.id);
        if (fadeOutSec > 0 && this.backend.stopVoiceWithFade) {
          this.backend.stopVoiceWithFade(sourceId, fadeOutSec);
        } else {
          this.backend.stopVoice(sourceId);
        }
      }
    }
    this.layerStarted.clear();
    this.playing = false;
    this.currentState = 'silent';
    this.pendingState = null;
    this.pendingHoldSec = 0;
  }

  /** Request a dynamic music state change with hysteresis and bar-boundary quantization. */
  public requestState(state: MusicStateId, immediate = false): void {
    if (!this.config) return;
    if (state === 'victory' || state === 'defeat') {
      this.triggerStinger(state);
      return;
    }
    if (!this.playing) {
      this.targetState = state;
      return;
    }
    if (this.activeStinger && !immediate) return;
    if (immediate) {
      this.stopStinger();
      this.pendingState = null;
      this.pendingHoldSec = 0;
      this.applyStateTargets(state);
      return;
    }
    if (state === this.targetState) {
      this.pendingState = null;
      this.pendingHoldSec = 0;
      return;
    }
    if (state !== this.pendingState) {
      this.pendingState = state;
      this.pendingHoldSec = 0;
    }
  }

  public triggerStinger(stinger: 'victory' | 'defeat'): void {
    const cfg = this.config;
    if (!cfg) return;
    if (this.activeStinger === stinger) return;
    this.activeStinger = stinger;
    this.stingerElapsedSec = 0;
    this.pendingState = null;
    this.pendingHoldSec = 0;
    this.currentState = stinger;
    this.targetState = stinger;

    const fadeSec = cfg.stingerFadeOutSec ?? 0.9;
    for (const layer of cfg.layers) {
      this.layerTargetGain.set(layer.id, 0);
      if (this.layerStarted.has(layer.id)) {
        const sid = this.layerSourceId(layer.id);
        if (this.backend.stopVoiceWithFade) {
          this.backend.stopVoiceWithFade(sid, fadeSec);
        } else {
          this.backend.stopVoice(sid);
        }
      }
    }
    this.layerStarted.clear();

    const clipId = cfg.stingers?.[stinger];
    if (clipId) {
      this.stopStinger();
      const sid = `__music_stinger_${stinger}`;
      this.stingerSourceId = sid;
      this.backend.startVoice(sid, clipId, {
        gain: this.getMusicBusGain(),
        pan: 0,
        pitch: 1,
        loop: false,
        lowpassHz: 20000,
        bus: 'music',
        fadeInSec: 0.08,
      });
    }
  }

  public update(dt: number): void {
    const cfg = this.config;
    if (!cfg) return;
    const safeDt = Math.max(0, Math.min(0.25, dt));
    if (this.activeStinger) {
      this.stingerElapsedSec += safeDt;
      if (this.stingerSourceId) {
        this.backend.updateVoice(this.stingerSourceId, {
          gain: this.getMusicBusGain(),
          pan: 0,
          pitch: 1,
          loop: false,
          lowpassHz: 20000,
          bus: 'music',
        });
      }
      return;
    }
    if (!this.playing) return;

    const prevClock = this.clockSec;
    this.clockSec += safeDt;

    const beatsPerSec = Math.max(0.25, cfg.bpm / 60);
    const beatsPerBar = Math.max(1, cfg.beatsPerBar ?? 4);
    const barSec = beatsPerBar / beatsPerSec;
    const prevHalfBar = Math.floor(prevClock / (barSec * 0.5));
    const currHalfBar = Math.floor(this.clockSec / (barSec * 0.5));
    const crossedHalfBar = currHalfBar > prevHalfBar;

    // Anti-thrashing hysteresis + musical bar/half-bar quantization.
    if (this.pendingState) {
      this.pendingHoldSec += safeDt;
      const up = MUSIC_INTENSITY[this.pendingState] > MUSIC_INTENSITY[this.targetState];
      const requiredHold = up ? (cfg.upgradeDelaySec ?? 0.25) : (cfg.downgradeHoldSec ?? 4.5);
      if (this.pendingHoldSec >= requiredHold && (up ? true : crossedHalfBar)) {
        const next = this.pendingState;
        this.pendingState = null;
        this.pendingHoldSec = 0;
        this.applyStateTargets(next);
      }
    }

    // Smoothly ramp each layer gain and sync backend voices.
    const fadeSec = Math.max(0.1, cfg.defaultFadeSec ?? 1.25);
    const rampAlpha = 1 - Math.exp(-safeDt * (3.0 / fadeSec));
    const busGain = this.getMusicBusGain();

    for (const layer of cfg.layers) {
      const cur = this.layerCurrentGain.get(layer.id) ?? 0;
      const tgt = this.layerTargetGain.get(layer.id) ?? 0;
      let next = cur + (tgt - cur) * rampAlpha;
      if (Math.abs(next - tgt) < 0.002) next = tgt;
      this.layerCurrentGain.set(layer.id, next);

      if (this.layerStarted.has(layer.id)) {
        this.backend.updateVoice(this.layerSourceId(layer.id), {
          gain: next * busGain,
          pan: 0,
          pitch: 1,
          loop: true,
          lowpassHz: 20000,
          bus: 'music',
        });
      }
    }
  }

  public getDebugState(): MusicDebugState {
    const cfg = this.config;
    const beatsPerSec = cfg ? Math.max(0.25, cfg.bpm / 60) : 1.5;
    const beatsPerBar = cfg ? Math.max(1, cfg.beatsPerBar ?? 4) : 4;
    const totalBeats = this.clockSec * beatsPerSec;
    const totalBars = cfg?.totalBars;
    const rawBar = Math.floor(totalBeats / beatsPerBar);
    const bar = totalBars && totalBars > 0 ? (rawBar % totalBars) + 1 : rawBar + 1;
    const beat = (Math.floor(totalBeats) % beatsPerBar) + 1;
    const layerGains: Record<string, number> = {};
    for (const [id, g] of this.layerCurrentGain) layerGains[id] = g;
    return {
      currentState: this.currentState,
      targetState: this.targetState,
      pendingState: this.pendingState,
      bar,
      beat,
      playing: this.playing || this.activeStinger !== null,
      layerGains,
      activeStinger: this.activeStinger,
    };
  }

  private applyStateTargets(state: MusicStateId): void {
    const cfg = this.config;
    if (!cfg) return;
    this.currentState = state;
    this.targetState = state;
    for (const layer of cfg.layers) {
      this.layerTargetGain.set(layer.id, clamp(layer.gainsByState[state] ?? 0, 0, 1));
    }
  }

  private stopStinger(): void {
    if (!this.stingerSourceId) return;
    this.backend.stopVoice(this.stingerSourceId);
    this.stingerSourceId = null;
    this.activeStinger = null;
  }

  private layerSourceId(layerId: string): string {
    return `__music_layer_${layerId}`;
  }
}
