import { type Vec3Like, clamp } from '@ure/math';
import type { AudioBusId, AudioReverbPreset, AudioSpatialMode } from './contracts';
import { applyWebAudioPannerDirection, setAudioParamSmooth } from './web-audio-spatial';
import type {
  WebAudioBiquadFilterLike,
  WebAudioBufferLike,
  WebAudioCompressorNodeLike,
  WebAudioContextLike,
  WebAudioConvolverNodeLike,
  WebAudioGainNodeLike,
  WebAudioPannerNodeLike,
  WebAudioStereoPannerLike,
} from './web-audio-types';

export { setAudioParamSmooth } from './web-audio-spatial';

export type {
  WebAudioAudioListenerLike,
  WebAudioBiquadFilterLike,
  WebAudioBufferLike,
  WebAudioBufferSourceLike,
  WebAudioCompressorNodeLike,
  WebAudioContextLike,
  WebAudioConvolverNodeLike,
  WebAudioGainNodeLike,
  WebAudioNodeLike,
  WebAudioPannerNodeLike,
  WebAudioParamLike,
  WebAudioStereoPannerLike,
} from './web-audio-types';

const SUB_BUSES: readonly AudioBusId[] = ['music', 'sfx', 'combat', 'ui', 'ambient', 'voice'];
const MAX_POOLED_CHAINS = 40;

const REVERB_PROFILES: Readonly<
  Record<
    Exclude<AudioReverbPreset, 'none'>,
    { dur: number; decay: number; damp: number; taps: readonly number[] }
  >
> = {
  canyon: { dur: 1.45, decay: 2.3, damp: 0.24, taps: [0.029, 0.057, 0.094, 0.148, 0.215] },
  'stone-bridge': { dur: 0.85, decay: 3.1, damp: 0.42, taps: [0.011, 0.023, 0.041, 0.068] },
  waterside: { dur: 1.05, decay: 2.8, damp: 0.36, taps: [0.017, 0.036, 0.062, 0.105] },
  chamber: { dur: 1.25, decay: 2.5, damp: 0.31, taps: [0.014, 0.028, 0.049, 0.083, 0.128] },
};

/** Generates deterministic stereo impulse responses for shared ConvolverNode reverb zones. */
export function synthesizeReverbImpulse(
  ctx: WebAudioContextLike,
  preset: Exclude<AudioReverbPreset, 'none'>,
): WebAudioBufferLike {
  const sr = ctx.sampleRate || 44100;
  const spec = REVERB_PROFILES[preset];
  const len = Math.max(256, Math.round(sr * spec.dur));
  const buf = ctx.createBuffer(2, len, sr);
  const left = buf.getChannelData(0);
  const right = buf.getChannelData(1);

  let seedL = 0x19a35b;
  let seedR = 0x73c91d;
  const rndL = (): number => {
    seedL = (seedL * 1664525 + 1013904223) >>> 0;
    return (seedL / 0xffffffff) * 2 - 1;
  };
  const rndR = (): number => {
    seedR = (seedR * 1664525 + 1013904223) >>> 0;
    return (seedR / 0xffffffff) * 2 - 1;
  };

  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const env = Math.pow(1 - t, spec.decay) * Math.min(1, i / (sr * 0.014));
    const damp = clamp(spec.damp * (1 - t * 0.55), 0.05, 0.85);
    lpL += (rndL() - lpL) * damp;
    lpR += (rndR() - lpR) * damp;
    left[i] = lpL * env * 0.42;
    right[i] = lpR * env * 0.42;
  }

  // Distinct early reflections give canyon/bridge/chamber immediate acoustic character.
  for (let k = 0; k < spec.taps.length; k++) {
    const tapSec = spec.taps[k] ?? 0.03;
    const idxL = Math.min(len - 1, Math.round(tapSec * sr));
    const idxR = Math.min(len - 1, Math.round((tapSec + 0.0045) * sr));
    const amp = 0.28 / (k + 1.2);
    left[idxL] = clamp((left[idxL] ?? 0) + (k % 2 === 0 ? amp : -amp * 0.85), -0.98, 0.98);
    right[idxR] = clamp((right[idxR] ?? 0) + (k % 2 === 0 ? -amp * 0.85 : amp), -0.98, 0.98);
  }

  return buf;
}

export interface PooledVoiceChain {
  readonly filterNode: WebAudioBiquadFilterLike | null;
  readonly gainNode: WebAudioGainNodeLike;
  readonly panNode: WebAudioStereoPannerLike | null;
  readonly pannerNode: WebAudioPannerNodeLike | null;
  readonly reverbSendNode: WebAudioGainNodeLike | null;
  connectedBus: AudioBusId;
  usingHrtfNode: boolean;
}

/**
 * Shared Web Audio DSP graph (ADR-0139):
 * - Allocates `masterGain` FIRST so legacy single-gain test doubles stay 100% compatible
 * - `masterGain -> DynamicsCompressorNode -> destination`
 * - Per-bus GainNodes + shared ConvolverNode reverb send/return
 * - Pooled voice processing chains to eliminate per-SFX AudioNode GC churn
 */
export class WebAudioDspGraph {
  public readonly masterGain: WebAudioGainNodeLike;
  public readonly busGains = new Map<AudioBusId, WebAudioGainNodeLike>();
  private readonly compressor: WebAudioCompressorNodeLike | null;
  private readonly convolver: WebAudioConvolverNodeLike | null;
  private readonly reverbReturn: WebAudioGainNodeLike | null;
  private readonly impulseCache = new Map<Exclude<AudioReverbPreset, 'none'>, WebAudioBufferLike>();
  private readonly chainPool: PooledVoiceChain[] = [];
  private currentReverbPreset: AudioReverbPreset = 'none';
  private currentReverbWet = 0;

  public constructor(
    private readonly ctx: WebAudioContextLike,
    initialMasterVolume: number,
  ) {
    // CRITICAL: Allocate masterGain FIRST for backward compatibility with unit tests.
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = initialMasterVolume;

    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.008;
      comp.release.value = 0.14;
      this.masterGain.connect(comp);
      comp.connect(ctx.destination);
      this.compressor = comp;
    } else {
      this.masterGain.connect(ctx.destination);
      this.compressor = null;
    }

    for (const bus of SUB_BUSES) {
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(this.masterGain);
      this.busGains.set(bus, g);
    }

    if (typeof ctx.createConvolver === 'function') {
      const conv = ctx.createConvolver();
      conv.normalize = true;
      const ret = ctx.createGain();
      ret.gain.value = 0;
      conv.connect(ret);
      ret.connect(this.masterGain);
      this.convolver = conv;
      this.reverbReturn = ret;
    } else {
      this.convolver = null;
      this.reverbReturn = null;
    }
  }

  public get hasConvolver(): boolean {
    return this.convolver !== null;
  }

  public get hasCompressor(): boolean {
    return this.compressor !== null;
  }

  public setBusVolume(bus: AudioBusId, volume: number): void {
    const g = this.busGains.get(bus);
    if (g) setAudioParamSmooth(g.gain, clamp(volume, 0, 2), this.ctx.currentTime, 0.02);
  }

  public setReverbPreset(preset: AudioReverbPreset, wetLevel: number): void {
    this.currentReverbWet = clamp(wetLevel, 0, 1);
    if (!this.convolver || !this.reverbReturn) return;
    if (preset === 'none' || this.currentReverbWet <= 0.001) {
      setAudioParamSmooth(this.reverbReturn.gain, 0, this.ctx.currentTime, 0.08);
      this.currentReverbPreset = preset;
      return;
    }
    if (preset !== this.currentReverbPreset) {
      let ir = this.impulseCache.get(preset);
      if (!ir) {
        ir = synthesizeReverbImpulse(this.ctx, preset);
        this.impulseCache.set(preset, ir);
      }
      this.convolver.buffer = ir;
      this.currentReverbPreset = preset;
    }
    setAudioParamSmooth(this.reverbReturn.gain, this.currentReverbWet, this.ctx.currentTime, 0.12);
  }

  public acquireChain(bus: AudioBusId, mode: AudioSpatialMode): PooledVoiceChain {
    let chain = this.chainPool.pop();
    if (!chain) {
      const filterNode =
        typeof this.ctx.createBiquadFilter === 'function' ? this.ctx.createBiquadFilter() : null;
      if (filterNode) {
        filterNode.type = 'lowpass';
        filterNode.Q.value = 0.707;
      }
      const gainNode = this.ctx.createGain();
      const panNode =
        typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null;
      const pannerNode =
        typeof this.ctx.createPanner === 'function' ? this.ctx.createPanner() : null;
      if (pannerNode) {
        pannerNode.distanceModel = 'linear';
        pannerNode.rolloffFactor = 0;
        pannerNode.refDistance = 1;
        pannerNode.maxDistance = 1000;
      }
      const reverbSendNode = this.convolver ? this.ctx.createGain() : null;
      if (reverbSendNode && this.convolver) {
        reverbSendNode.gain.value = 0;
        reverbSendNode.connect(this.convolver);
      }
      if (filterNode) filterNode.connect(gainNode);
      chain = {
        filterNode,
        gainNode,
        panNode,
        pannerNode,
        reverbSendNode,
        connectedBus: bus,
        usingHrtfNode: false,
      };
    }

    this.routeChain(chain, bus, mode);
    return chain;
  }

  /** Re-routes an active pooled chain when the spatial mode changes without restarting its voice. */
  public reconfigureChainMode(chain: PooledVoiceChain, mode: AudioSpatialMode): void {
    const usePanner = Boolean(chain.pannerNode && (mode === 'hrtf' || mode === 'equalpower'));
    if (chain.usingHrtfNode === usePanner) {
      if (usePanner && chain.pannerNode) {
        chain.pannerNode.panningModel = mode === 'hrtf' ? 'HRTF' : 'equalpower';
      }
      return;
    }
    this.routeChain(chain, chain.connectedBus, mode);
  }

  private routeChain(chain: PooledVoiceChain, bus: AudioBusId, mode: AudioSpatialMode): void {
    const usePanner = Boolean(chain.pannerNode && (mode === 'hrtf' || mode === 'equalpower'));
    chain.usingHrtfNode = usePanner;
    chain.connectedBus = bus;

    const busTarget = this.busGains.get(bus) ?? this.masterGain;
    chain.gainNode.disconnect?.();
    chain.panNode?.disconnect?.();
    chain.pannerNode?.disconnect?.();

    if (usePanner && chain.pannerNode) {
      chain.pannerNode.panningModel = mode === 'hrtf' ? 'HRTF' : 'equalpower';
      chain.gainNode.connect(chain.pannerNode);
      chain.pannerNode.connect(busTarget);
    } else if (chain.panNode) {
      chain.gainNode.connect(chain.panNode);
      chain.panNode.connect(busTarget);
    } else {
      chain.gainNode.connect(busTarget);
    }

    if (chain.reverbSendNode) {
      chain.gainNode.connect(chain.reverbSendNode);
    }
  }

  public updatePannerUnitDir(
    chain: PooledVoiceChain,
    pan: number,
    position: Vec3Like | undefined,
    listenerPos: Vec3Like,
    immediate = false,
  ): void {
    const p = chain.pannerNode;
    if (!p || !chain.usingHrtfNode) return;
    applyWebAudioPannerDirection(p, this.ctx, pan, position, listenerPos, immediate);
  }

  public releaseChain(chain: PooledVoiceChain): void {
    chain.gainNode.disconnect?.();
    chain.panNode?.disconnect?.();
    chain.pannerNode?.disconnect?.();
    if (chain.reverbSendNode) chain.reverbSendNode.gain.value = 0;
    if (this.chainPool.length < MAX_POOLED_CHAINS) {
      this.chainPool.push(chain);
    } else {
      chain.filterNode?.disconnect?.();
      chain.reverbSendNode?.disconnect?.();
    }
  }

  public dispose(): void {
    for (const c of this.chainPool) {
      c.filterNode?.disconnect?.();
      c.gainNode.disconnect?.();
      c.panNode?.disconnect?.();
      c.pannerNode?.disconnect?.();
      c.reverbSendNode?.disconnect?.();
    }
    this.chainPool.length = 0;
    this.impulseCache.clear();
    this.convolver?.disconnect?.();
    this.reverbReturn?.disconnect?.();
    for (const g of this.busGains.values()) g.disconnect?.();
    this.busGains.clear();
    this.compressor?.disconnect?.();
    this.masterGain.disconnect?.();
  }
}
