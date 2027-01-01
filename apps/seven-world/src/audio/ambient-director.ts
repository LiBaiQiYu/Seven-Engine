import type { AudioSystem, IAudioSource } from '@ure/audio';
import { clamp, SeededRandom } from '@ure/math';
import type { SimWorldSnapshot } from '../sim/sim-types';

export interface AmbientAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface AmbientAnchorsBundle {
  readonly braziers: readonly AmbientAnchor[];
  readonly waterfalls: readonly AmbientAnchor[];
  readonly lava: readonly AmbientAnchor[];
  readonly shrines: readonly AmbientAnchor[];
}

const BRAZIER_POOL_SIZE = 4;

/**
 * 4-Layer Environmental Soundscape Director for Seven World (ADR-0139):
 * 1) Global canyon wind bed (subtle day/night & slow LFO modulation)
 * 2) Regional biome crossfade (Radiant woodland / River valley / Dire volcanic rumble)
 * 3) Pooled local 3D emitters (2 waterfalls, 2 river shallows, nearest-4 braziers, shrine & active rune hum)
 * 4) Stochastic off-center nature details (birds, crickets, waterdrops, lava bubbles, wind gusts)
 */
export class AmbientDirector {
  private readonly rng = new SeededRandom(0x41b1e7);
  private started = false;
  private anchors: AmbientAnchorsBundle = { braziers: [], waterfalls: [], lava: [], shrines: [] };
  private globalWind: IAudioSource | null = null;
  private radiantBed: IAudioSource | null = null;
  private direBed: IAudioSource | null = null;
  private riverBed: IAudioSource | null = null;
  private readonly waterfallSrcs: IAudioSource[] = [];
  private readonly riverSrcs: IAudioSource[] = [];
  private readonly brazierPool: IAudioSource[] = [];
  private shrineSrc: IAudioSource | null = null;
  private runeSrc: IAudioSource | null = null;
  private elapsed = 0;
  private nextDetailSec = 3.2;
  private brazierReassignTimer = 0;

  public setAnchors(bundle: AmbientAnchorsBundle): void {
    this.anchors = bundle;
  }

  public start(audio: AudioSystem): void {
    if (this.started) return;
    this.started = true;

    this.globalWind = audio.createSource({
      id: 'env.global.wind',
      clipId: 'sw:env.wind.canyon',
      spatial: false,
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.24,
      fadeInSec: 1.5,
    });
    this.radiantBed = audio.createSource({
      id: 'env.region.radiant',
      clipId: 'sw:env.biome.radiant',
      spatial: false,
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.12,
      fadeInSec: 1.5,
    });
    this.direBed = audio.createSource({
      id: 'env.region.dire',
      clipId: 'sw:env.biome.dire',
      spatial: false,
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.01,
      fadeInSec: 1.5,
    });
    this.riverBed = audio.createSource({
      id: 'env.region.river',
      clipId: 'sw:env.biome.river',
      spatial: false,
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.01,
      fadeInSec: 1.5,
    });

    this.globalWind.play();
    this.radiantBed.play();
    this.direBed.play();
    this.riverBed.play();

    // 2 main waterfalls (North & South river chasm spills)
    const wfCoords: readonly AmbientAnchor[] =
      this.anchors.waterfalls.length >= 2
        ? [
            { x: -0.5, y: -6, z: -17.5 },
            { x: -0.5, y: -6, z: 17.5 },
          ]
        : [
            { x: -0.5, y: -4, z: -17 },
            { x: -0.5, y: -4, z: 17 },
          ];
    for (let i = 0; i < wfCoords.length; i++) {
      const a = wfCoords[i];
      if (!a) continue;
      const src = audio.createSource({
        id: `env.waterfall.${i}`,
        clipId: 'sw:env.waterfall',
        position: a,
        bus: 'ambient',
        priority: 3,
        loop: true,
        volume: 0.44,
        attenuation: 'ambient-waterfall',
      });
      src.play();
      this.waterfallSrcs.push(src);
    }

    // 2 river shallow beds
    for (const [idx, z] of [
      [0, -12],
      [1, 12],
    ] as const) {
      const src = audio.createSource({
        id: `env.river.${idx}`,
        clipId: 'sw:env.river.flow',
        position: { x: 0, y: -1.4, z },
        bus: 'ambient',
        priority: 3,
        loop: true,
        volume: 0.34,
        attenuation: 'ambient-river',
      });
      src.play();
      this.riverSrcs.push(src);
    }

    // Pooled nearest-4 braziers (handles 28+ flame braziers with only 4 AudioSources!)
    for (let i = 0; i < BRAZIER_POOL_SIZE; i++) {
      const src = audio.createSource({
        id: `env.brazier.pool.${i}`,
        clipId: 'sw:env.brazier.fire',
        position: { x: 0, y: -200, z: 0 },
        bus: 'ambient',
        priority: 3,
        loop: true,
        volume: 0.28,
        attenuation: 'ambient-torch',
      });
      src.play();
      this.brazierPool.push(src);
    }

    this.shrineSrc = audio.createSource({
      id: 'env.shrine.pool',
      clipId: 'sw:env.shrine.hum',
      position: { x: 0, y: -200, z: 0 },
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.16,
      attenuation: 'ambient-torch',
    });
    this.shrineSrc.play();

    this.runeSrc = audio.createSource({
      id: 'env.rune.active',
      clipId: 'sw:env.rune.hum',
      position: { x: 0, y: -1.4, z: -12 },
      bus: 'ambient',
      priority: 3,
      loop: true,
      volume: 0.001,
      attenuation: 'ambient-river',
    });
    this.runeSrc.play();
  }

  public update(
    audio: AudioSystem,
    snapshot: SimWorldSnapshot,
    dt: number,
    nightFactor: number,
    combatEnergy: number,
  ): void {
    if (!this.started) return;
    this.elapsed += dt;
    const lx = audio.listener.position.x;
    const lz = audio.listener.position.z;

    // 1. Global canyon wind subtle breathing & night swell
    if (this.globalWind) {
      const wave = 0.85 + 0.15 * Math.sin(this.elapsed * 0.23);
      this.globalWind.volume = (0.2 + nightFactor * 0.08) * wave;
    }

    // 2. Regional biome crossfade along X
    const radWeight = clamp((-lx + 4) / 36, 0, 1);
    const direWeight = clamp((lx + 4) / 36, 0, 1);
    const riverWeight = clamp(1 - Math.abs(lx) / 28, 0, 1);
    if (this.radiantBed) this.radiantBed.volume = 0.2 * radWeight * (1 - nightFactor * 0.25);
    if (this.direBed) this.direBed.volume = 0.24 * direWeight;
    if (this.riverBed) this.riverBed.volume = 0.18 * riverWeight;

    // 3. Reassign nearest-4 braziers & nearest shrine every 0.35s (zero churn!)
    this.brazierReassignTimer -= dt;
    if (this.brazierReassignTimer <= 0) {
      this.brazierReassignTimer = 0.35;
      this.assignNearestPool(this.brazierPool, this.anchors.braziers, lx, lz);
      if (this.shrineSrc && this.anchors.shrines.length > 0) {
        let best = this.anchors.shrines[0];
        let bestD = Infinity;
        for (let i = 0; i < this.anchors.shrines.length; i++) {
          const a = this.anchors.shrines[i];
          if (!a) continue;
          const d = (a.x - lx) * (a.x - lx) + (a.z - lz) * (a.z - lz);
          if (d < bestD) {
            bestD = d;
            best = a;
          }
        }
        if (best) this.shrineSrc.position.set(best.x, best.y, best.z);
      }
    }

    // Active river rune spatial hum (tracks closest active rune slot)
    if (this.runeSrc) {
      let bestRune: { x: number; z: number } | null = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < snapshot.runes.length; i++) {
        const rs = snapshot.runes[i];
        if (!rs || rs.state !== 'active') continue;
        const dSq = (rs.x - lx) * (rs.x - lx) + (rs.z - lz) * (rs.z - lz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestRune = rs;
        }
      }
      if (bestRune) {
        this.runeSrc.position.set(bestRune.x, -0.8, bestRune.z);
        this.runeSrc.volume = 0.26;
      } else {
        this.runeSrc.volume = 0.001;
      }
    }

    // 4. Stochastic off-center nature detail events (throttled during heavy fights!)
    this.nextDetailSec -= dt;
    if (this.nextDetailSec <= 0) {
      this.nextDetailSec =
        combatEnergy > 0.45 ? 5.5 + this.rng.nextFloat() * 4 : 2.8 + this.rng.nextFloat() * 4.5;
      if (combatEnergy < 0.75) {
        const angle = this.rng.nextFloat() * Math.PI * 2;
        const dist = 12 + this.rng.nextFloat() * 24;
        const px = lx + Math.cos(angle) * dist;
        const pz = lz + Math.sin(angle) * dist;
        const pos = { x: px, y: 1.5, z: pz };
        if (Math.abs(px) < 18) {
          audio.triggerEvent('env.detail.waterdrop', { position: pos });
        } else if (px > 18) {
          audio.triggerEvent(
            this.rng.nextFloat() < 0.65 ? 'env.detail.lava.bubble' : 'env.detail.wind.gust',
            {
              position: pos,
            },
          );
        } else if (nightFactor > 0.45) {
          audio.triggerEvent('env.detail.cricket', { position: pos });
        } else {
          audio.triggerEvent(
            this.rng.nextFloat() < 0.75 ? 'env.detail.bird' : 'env.detail.wind.gust',
            {
              position: pos,
            },
          );
        }
      }
    }
  }

  public dispose(audio: AudioSystem): void {
    const all: (IAudioSource | null)[] = [
      this.globalWind,
      this.radiantBed,
      this.direBed,
      this.riverBed,
      this.shrineSrc,
      this.runeSrc,
      ...this.waterfallSrcs,
      ...this.riverSrcs,
      ...this.brazierPool,
    ];
    for (const s of all) {
      if (s) audio.removeSource(s.id);
    }
    this.waterfallSrcs.length = 0;
    this.riverSrcs.length = 0;
    this.brazierPool.length = 0;
    this.started = false;
  }

  private assignNearestPool(
    pool: readonly IAudioSource[],
    anchors: readonly AmbientAnchor[],
    lx: number,
    lz: number,
  ): void {
    if (anchors.length === 0) return;
    const picked: number[] = [];
    for (let slot = 0; slot < pool.length; slot++) {
      let bestIdx = -1;
      let bestDistSq = Infinity;
      for (let i = 0; i < anchors.length; i++) {
        if (picked.includes(i)) continue;
        const a = anchors[i];
        if (!a) continue;
        const dSq = (a.x - lx) * (a.x - lx) + (a.z - lz) * (a.z - lz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      const src = pool[slot];
      if (!src) continue;
      const pickedAnchor = bestIdx >= 0 ? anchors[bestIdx] : undefined;
      if (pickedAnchor) {
        picked.push(bestIdx);
        src.position.set(pickedAnchor.x, pickedAnchor.y, pickedAnchor.z);
        src.volume = bestDistSq < 30 * 30 ? 0.28 : 0.001;
      } else {
        src.volume = 0.001;
      }
    }
  }
}
