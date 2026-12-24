import type { SimWorldSnapshot } from '../sim/sim-types';

/** Zero-dependency procedural Web Audio SFX engine for Seven World (Layer 5: browser). */
export class SoundFxEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastTick = -1;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor = window.AudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public processEvents(snapshot: SimWorldSnapshot): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (snapshot.tick === this.lastTick || snapshot.combatEvents.length === 0) return;
    this.lastTick = snapshot.tick;

    let hitPlayed = false;
    for (let i = 0; i < snapshot.combatEvents.length; i++) {
      const ev = snapshot.combatEvents[i];
      if (!ev) continue;
      if (ev.kind === 'wallSlam') {
        this.playTone(135, 52, 0.22, 'sawtooth', 0.14);
      } else if (ev.kind === 'shieldBreak') {
        this.playTone(920, 310, 0.16, 'triangle', 0.09);
      } else if (ev.kind === 'death') {
        this.playTone(280, 95, 0.3, 'sawtooth', 0.11);
      } else if (ev.kind === 'levelUp') {
        this.playTone(440, 660, 0.16, 'triangle', 0.08, 0);
        this.playTone(660, 880, 0.22, 'triangle', 0.08, 0.09);
      } else if (ev.kind === 'runeCaptured') {
        this.playTone(523, 784, 0.22, 'sine', 0.1, 0);
        this.playTone(784, 1046, 0.28, 'sine', 0.09, 0.1);
      } else if (ev.kind === 'structureDestroyed') {
        this.playTone(95, 34, 0.48, 'sawtooth', 0.18);
      } else if (ev.kind === 'damage' && !hitPlayed && ev.amount > 0) {
        hitPlayed = true;
        this.playTone(240, 110, 0.06, 'triangle', 0.045);
      }
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + durationSec);
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  }
}
