import type { SimWorldSnapshot } from '../sim/sim-types';

/**
 * Spatial multi-layer procedural Web Audio SFX engine for Seven World (Layer 5: browser).
 * Combines pre-baked filtered noise transients, sub-bass punches, and `StereoPannerNode` panning.
 */
export class SoundFxEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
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
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx, 0.25);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public processEvents(snapshot: SimWorldSnapshot, camX = 0, camZ = 0): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (snapshot.tick === this.lastTick || snapshot.combatEvents.length === 0) return;
    this.lastTick = snapshot.tick;

    let hitPlayed = false;
    let slashPlayed = false;
    let minionSlashCand: { x: number; z: number } | null = null;
    for (let i = 0; i < snapshot.combatEvents.length; i++) {
      const ev = snapshot.combatEvents[i];
      if (!ev) continue;
      if (ev.kind === 'wallSlam') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(150, 40, 0.24, 'sawtooth', 0.14 * sp.atten, 0, sp.pan);
        this.playTone(95, 34, 0.28, 'sine', 0.18 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('lowpass', 620, 1.4, 0.2, 0.16 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'shieldBreak') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playNoiseBurst('highpass', 3200, 1.8, 0.16, 0.12 * sp.atten, sp.pan, 0);
        this.playTone(980, 340, 0.16, 'triangle', 0.095 * sp.atten, 0, sp.pan);
        this.playTone(1420, 620, 0.11, 'sine', 0.06 * sp.atten, 0.02, sp.pan);
      } else if (ev.kind === 'death') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(280, 78, 0.32, 'sawtooth', 0.12 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('lowpass', 520, 0.9, 0.24, 0.09 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'levelUp') {
        this.playTone(440, 660, 0.16, 'triangle', 0.08, 0, 0);
        this.playTone(660, 880, 0.22, 'triangle', 0.08, 0.09, 0);
      } else if (ev.kind === 'runeCaptured') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(523, 784, 0.22, 'sine', 0.11 * sp.atten, 0, sp.pan);
        this.playTone(784, 1046, 0.28, 'sine', 0.09 * sp.atten, 0.1, sp.pan);
      } else if (ev.kind === 'structureHit') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playNoiseBurst('bandpass', 680, 1.4, 0.055, 0.052 * sp.atten, sp.pan, 0);
        this.playTone(135, 58, 0.08, 'triangle', 0.045 * sp.atten, 0, sp.pan);
      } else if (ev.kind === 'structureDestroyed') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(92, 30, 0.52, 'sawtooth', 0.19 * sp.atten, 0, sp.pan);
        this.playTone(68, 24, 0.58, 'sine', 0.2 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('lowpass', 480, 0.8, 0.42, 0.18 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'aoeDetonate') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(195, 58, 0.24, 'triangle', 0.11 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('bandpass', 780, 0.9, 0.18, 0.1 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'pullTether') {
        const sp = this.computeSpatial(ev.fromX, ev.fromZ, camX, camZ);
        if (!sp) continue;
        this.playTone(520, 180, 0.18, 'sawtooth', 0.08 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('highpass', 1800, 1.2, 0.08, 0.06 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'vortexOpen') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(140, 32, 0.65, 'sawtooth', 0.16 * sp.atten, 0, sp.pan);
        this.playTone(88, 28, 0.95, 'sine', 0.22 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('bandpass', 420, 1.1, 0.48, 0.14 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'vortexCollapse') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(110, 26, 0.42, 'sine', 0.2 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('lowpass', 760, 1.2, 0.28, 0.16 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'maleficePulse') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(340, 96, 0.16, 'sawtooth', 0.085 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('bandpass', 1200, 1.4, 0.09, 0.06 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'summonSpawn') {
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        this.playTone(320, 640, 0.18, 'triangle', 0.07 * sp.atten, 0, sp.pan);
        this.playTone(480, 920, 0.22, 'sine', 0.055 * sp.atten, 0.04, sp.pan);
      } else if (ev.kind === 'dash') {
        const sp = this.computeSpatial(ev.toX, ev.toZ, camX, camZ);
        if (!sp) continue;
        this.playTone(360, 140, 0.14, 'sine', 0.06 * sp.atten, 0, sp.pan);
        this.playNoiseBurst('bandpass', 1100, 1.2, 0.1, 0.045 * sp.atten, sp.pan, 0);
      } else if (ev.kind === 'meleeSlash' && !slashPlayed) {
        if (ev.style === 'minion') {
          if (!minionSlashCand) minionSlashCand = { x: ev.x, z: ev.z };
        } else {
          slashPlayed = true;
          const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
          if (!sp) continue;
          this.playNoiseBurst('bandpass', 950, 1.6, 0.08, 0.075 * sp.atten, sp.pan, 0);
          this.playTone(310, 110, 0.075, 'sawtooth', 0.032 * sp.atten, 0, sp.pan);
        }
      } else if (ev.kind === 'damage' && !hitPlayed && ev.amount > 0) {
        hitPlayed = true;
        const sp = this.computeSpatial(ev.x, ev.z, camX, camZ);
        if (!sp) continue;
        const heavy = ev.amount >= 140;
        const volScale = Math.min(1.5, 0.72 + ev.amount / 220);
        const cutoff = ev.damageType === 'magical' ? 2400 : 1400;
        this.playNoiseBurst(
          'bandpass',
          cutoff,
          1.3,
          heavy ? 0.055 : 0.035,
          0.065 * volScale * sp.atten,
          sp.pan,
          0,
        );
        this.playTone(
          heavy ? 180 : 210,
          heavy ? 52 : 68,
          heavy ? 0.11 : 0.07,
          'triangle',
          0.055 * volScale * sp.atten,
          0,
          sp.pan,
        );
        if (heavy) {
          this.playTone(95, 38, 0.16, 'sine', 0.11 * sp.atten, 0, sp.pan);
        }
      }
    }

    if (!slashPlayed && minionSlashCand) {
      const sp = this.computeSpatial(minionSlashCand.x, minionSlashCand.z, camX, camZ);
      if (sp) {
        this.playNoiseBurst('highpass', 1800, 1.5, 0.045, 0.024 * sp.atten, sp.pan, 0);
      }
    }
  }

  private buildNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private computeSpatial(
    worldX: number,
    worldZ: number,
    camX: number,
    camZ: number,
  ): { atten: number; pan: number } | null {
    const dx = worldX - camX;
    const dz = worldZ - camZ;
    const dist = Math.hypot(dx, dz);
    if (dist > 82) return null;
    return {
      atten: Math.max(0.08, 1 - dist / 82),
      pan: Math.max(-0.85, Math.min(0.85, dx / 36)),
    };
  }

  private playNoiseBurst(
    filterType: BiquadFilterType,
    cutoffHz: number,
    q: number,
    durationSec: number,
    volume: number,
    pan: number,
    delaySec: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || volume <= 0.002) return;
    const t0 = ctx.currentTime + delaySec;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(cutoffHz, t0);
    filter.Q.setValueAtTime(q, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    src.connect(filter);
    filter.connect(gain);
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, t0);
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    src.start(t0);
    src.stop(t0 + durationSec + 0.02);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec: number,
    pan: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || volume <= 0.002) return;
    const t0 = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + durationSec);
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);
    osc.connect(gain);
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, t0);
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  }
}
