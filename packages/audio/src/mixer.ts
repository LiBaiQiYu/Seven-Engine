import { clamp } from '@ure/math';
import type { AudioBusId, AudioMixerSnapshot } from './contracts';

const ALL_BUSES: readonly AudioBusId[] = [
  'master',
  'music',
  'sfx',
  'combat',
  'ui',
  'ambient',
  'voice',
];

export interface AudioMixerOptions {
  readonly minMusicDuck?: number | undefined;
  readonly minAmbientDuck?: number | undefined;
  readonly duckAttackSec?: number | undefined;
  readonly duckReleaseSec?: number | undefined;
}

/**
 * 7-bus hierarchical audio mixer with smooth dynamic combat ducking (ADR-0139).
 * Ducks `music` and `ambient` gracefully when high-priority combat energy spikes
 * so player skills and critical warnings always cut cleanly through the mix.
 */
export class AudioMixer {
  public readonly busVolumes: Record<AudioBusId, number> = {
    master: 1,
    music: 1,
    sfx: 1,
    combat: 1,
    ui: 1,
    ambient: 1,
    voice: 1,
  };
  public readonly busMuted: Record<AudioBusId, boolean> = {
    master: false,
    music: false,
    sfx: false,
    combat: false,
    ui: false,
    ambient: false,
    voice: false,
  };

  private combatEnergy = 0;
  private duckLevel = 0;
  private readonly minMusicDuck: number;
  private readonly minAmbientDuck: number;
  private readonly duckAttackSec: number;
  private readonly duckReleaseSec: number;

  public constructor(options: AudioMixerOptions = {}) {
    this.minMusicDuck = clamp(options.minMusicDuck ?? 0.66, 0.2, 1);
    this.minAmbientDuck = clamp(options.minAmbientDuck ?? 0.72, 0.2, 1);
    this.duckAttackSec = Math.max(0.01, options.duckAttackSec ?? 0.08);
    this.duckReleaseSec = Math.max(0.1, options.duckReleaseSec ?? 1.4);
  }

  public get masterVolume(): number {
    return this.busVolumes.master;
  }

  public set masterVolume(v: number) {
    this.busVolumes.master = clamp(v, 0, 2);
  }

  public get muted(): boolean {
    return this.busMuted.master;
  }

  public set muted(m: boolean) {
    this.busMuted.master = m;
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    this.busVolumes[bus] = clamp(volume, 0, 2);
  }

  public getBusVolume(bus: AudioBusId): number {
    return this.busVolumes[bus];
  }

  public setBusMuted(bus: AudioBusId, muted: boolean): void {
    this.busMuted[bus] = muted;
  }

  public isBusMuted(bus: AudioBusId): boolean {
    return this.busMuted[bus];
  }

  /** Register a burst of combat energy `[0, 1]` to drive smooth ducking on music/ambient buses. */
  public notifyCombatEnergy(amount: number): void {
    this.combatEnergy = clamp(this.combatEnergy + Math.max(0, amount), 0, 1.5);
  }

  public update(dt: number): void {
    const safeDt = Math.max(0, Math.min(0.25, dt));
    if (safeDt <= 0) return;
    // Decay raw incoming combat impulses steadily.
    this.combatEnergy = Math.max(0, this.combatEnergy - safeDt * 0.85);
    const targetDuck = clamp(this.combatEnergy, 0, 1);
    const rate = targetDuck > this.duckLevel ? 1 / this.duckAttackSec : 1 / this.duckReleaseSec;
    const alpha = 1 - Math.exp(-safeDt * rate);
    this.duckLevel += (targetDuck - this.duckLevel) * alpha;
    if (this.duckLevel < 0.002 && targetDuck === 0) this.duckLevel = 0;
  }

  public getDuckMultiplier(bus: AudioBusId): number {
    if (bus === 'music') return 1 - (1 - this.minMusicDuck) * this.duckLevel;
    if (bus === 'ambient') return 1 - (1 - this.minAmbientDuck) * this.duckLevel;
    return 1;
  }

  public getEffectiveMasterGain(): number {
    return this.busMuted.master ? 0 : this.busVolumes.master;
  }

  public getEffectiveBusGain(bus: AudioBusId): number {
    if (bus === 'master') return this.getEffectiveMasterGain();
    if (this.busMuted[bus]) return 0;
    return this.busVolumes[bus] * this.getDuckMultiplier(bus);
  }

  public getSnapshot(): AudioMixerSnapshot {
    const busVolumes: Record<AudioBusId, number> = {
      master: this.busVolumes.master,
      music: this.busVolumes.music,
      sfx: this.busVolumes.sfx,
      combat: this.busVolumes.combat,
      ui: this.busVolumes.ui,
      ambient: this.busVolumes.ambient,
      voice: this.busVolumes.voice,
    };
    const busMuted: Record<AudioBusId, boolean> = {
      master: this.busMuted.master,
      music: this.busMuted.music,
      sfx: this.busMuted.sfx,
      combat: this.busMuted.combat,
      ui: this.busMuted.ui,
      ambient: this.busMuted.ambient,
      voice: this.busMuted.voice,
    };
    const effectiveBusGains = {} as Record<AudioBusId, number>;
    for (const bus of ALL_BUSES) {
      effectiveBusGains[bus] = this.getEffectiveBusGain(bus);
    }
    return {
      masterVolume: this.busVolumes.master,
      muted: this.busMuted.master,
      combatEnergy: this.duckLevel,
      busVolumes,
      busMuted,
      effectiveBusGains,
    };
  }
}
