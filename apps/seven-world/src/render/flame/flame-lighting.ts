import { Vector3 } from '@ure/math';
import type { PointLightData } from '@ure/renderer-core';
import type { ResolvedFlameAnchor } from './flame-profile';

export interface FlameLightingStats {
  readonly poolSize: number;
  readonly activeLights: number;
}

/**
 * Distance-prioritized warm point-light pool for environment flames.
 *
 * Instead of attaching one Forward point light to every brazier (28+ lights on the lane), a small
 * fixed pool follows the camera focus and cross-fades between nearby flames. Updates are zero-GC
 * and reuse pooled `PointLightData` descriptors; no flame casts dynamic shadows.
 */
export class FlameLighting {
  private readonly lights: PointLightData[] = [];
  private readonly slotAnchor: Int32Array;
  private readonly slotFade: Float32Array;
  private readonly slotDesired: Uint8Array;
  private readonly desiredAnchor: Int32Array;
  private readonly desiredDist: Float32Array;
  private activeLights = 0;

  public constructor(
    pointLights: PointLightData[],
    private readonly anchors: readonly ResolvedFlameAnchor[],
    maxLights = 8,
    private readonly cutoffDistance = 66,
  ) {
    const poolSize = Math.max(0, Math.min(maxLights, anchors.length));
    this.slotAnchor = new Int32Array(poolSize).fill(-1);
    this.slotFade = new Float32Array(poolSize);
    this.slotDesired = new Uint8Array(poolSize);
    this.desiredAnchor = new Int32Array(poolSize).fill(-1);
    this.desiredDist = new Float32Array(poolSize);
    for (let i = 0; i < poolSize; i++) {
      const light: PointLightData = {
        position: new Vector3(0, 0, 0),
        color: { r: 1.0, g: 0.5, b: 0.16, a: 1 },
        intensity: 0,
        range: 8,
        enabled: false,
      };
      this.lights.push(light);
      pointLights.push(light);
    }
  }

  public update(
    timeSec: number,
    dt: number,
    focusX: number,
    focusY: number,
    focusZ: number,
    nightFactor: number,
  ): void {
    const poolSize = this.lights.length;
    if (poolSize === 0) {
      this.activeLights = 0;
      return;
    }
    const step = Math.min(Math.max(dt, 0), 0.05);
    const desiredCount = this.selectDesired(focusX, focusY, focusZ, poolSize);

    // 1. Update keep/drop intent for currently bound slots.
    for (let s = 0; s < poolSize; s++) {
      const anchorIdx = this.slotAnchor[s] ?? -1;
      if (anchorIdx < 0) continue;
      let keep = 0;
      for (let d = 0; d < desiredCount; d++) {
        if ((this.desiredAnchor[d] ?? -1) === anchorIdx) {
          keep = 1;
          break;
        }
      }
      this.slotDesired[s] = keep;
    }

    // 2. Bind free slots to desired flames that are not currently tracked.
    for (let d = 0; d < desiredCount; d++) {
      const anchorIdx = this.desiredAnchor[d] ?? -1;
      if (anchorIdx < 0) continue;
      let assigned = false;
      for (let s = 0; s < poolSize; s++) {
        if ((this.slotAnchor[s] ?? -1) === anchorIdx) {
          assigned = true;
          break;
        }
      }
      if (assigned) continue;
      let freeSlot = -1;
      for (let s = 0; s < poolSize; s++) {
        if ((this.slotAnchor[s] ?? -1) < 0) {
          freeSlot = s;
          break;
        }
      }
      if (freeSlot < 0) continue;
      const anchor = this.anchors[anchorIdx];
      const light = this.lights[freeSlot];
      if (!anchor || !light) continue;
      this.slotAnchor[freeSlot] = anchorIdx;
      this.slotFade[freeSlot] = 0;
      this.slotDesired[freeSlot] = 1;
      const lp = anchor.profile.lighting;
      light.position.set(anchor.x, anchor.y + lp.offsetY, anchor.z);
      light.color.r = lp.color.r;
      light.color.g = lp.color.g;
      light.color.b = lp.color.b;
      light.color.a = 1;
      light.range = lp.range;
      light.intensity = 0;
      light.enabled = false;
    }

    // 3. Integrate fades and write flicker / night-scaled intensities.
    const nightScale = 1 + nightFactor * 0.85;
    let active = 0;
    for (let s = 0; s < poolSize; s++) {
      const anchorIdx = this.slotAnchor[s] ?? -1;
      const light = this.lights[s];
      if (anchorIdx < 0 || !light) {
        if (light) {
          light.enabled = false;
          light.intensity = 0;
        }
        continue;
      }
      const anchor = this.anchors[anchorIdx];
      if (!anchor) {
        this.slotAnchor[s] = -1;
        light.enabled = false;
        light.intensity = 0;
        continue;
      }
      const isDesired = (this.slotDesired[s] ?? 0) === 1;
      let fade = this.slotFade[s] ?? 0;
      if (isDesired) {
        fade = Math.min(1, fade + step * 9);
      } else {
        fade = Math.max(0, fade - step * 11);
        if (fade <= 0) {
          this.slotAnchor[s] = -1;
          light.enabled = false;
          light.intensity = 0;
          this.slotFade[s] = 0;
          continue;
        }
      }
      this.slotFade[s] = fade;
      const lp = anchor.profile.lighting;
      const p = anchor.phase;
      const flickerWave =
        Math.sin(timeSec * 2.17 + p) * 0.055 +
        Math.sin(timeSec * 3.7 + p * 1.63) * 0.032 +
        Math.sin(timeSec * 5.4 + p * 2.3) * 0.018;
      const flicker = 1 + flickerWave * lp.flicker;
      const smooth = fade * fade * (3 - 2 * fade);
      const intensity = lp.intensity * smooth * nightScale * flicker;
      light.intensity = intensity;
      light.enabled = fade > 0.004 && intensity > 0.01;
      if (light.enabled) active++;
    }
    this.activeLights = active;
  }

  public getStats(): FlameLightingStats {
    return { poolSize: this.lights.length, activeLights: this.activeLights };
  }

  private selectDesired(focusX: number, focusY: number, focusZ: number, maxLights: number): number {
    let count = 0;
    const cutoffSq = this.cutoffDistance * this.cutoffDistance;
    for (let i = 0; i < this.anchors.length; i++) {
      const a = this.anchors[i];
      if (!a || !a.enabled) continue;
      const dx = a.x - focusX;
      const dy = a.y - focusY;
      const dz = a.z - focusZ;
      const dsq = dx * dx + dy * dy + dz * dz;
      if (dsq > cutoffSq) continue;
      let pos = count;
      if (count < maxLights) {
        count++;
      } else {
        if (dsq >= (this.desiredDist[maxLights - 1] ?? Infinity)) continue;
        pos = maxLights - 1;
      }
      while (pos > 0 && dsq < (this.desiredDist[pos - 1] ?? Infinity)) {
        this.desiredDist[pos] = this.desiredDist[pos - 1] ?? Infinity;
        this.desiredAnchor[pos] = this.desiredAnchor[pos - 1] ?? -1;
        pos--;
      }
      this.desiredDist[pos] = dsq;
      this.desiredAnchor[pos] = i;
    }
    return count;
  }
}
