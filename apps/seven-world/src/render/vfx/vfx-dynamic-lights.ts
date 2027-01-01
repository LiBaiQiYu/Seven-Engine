import { createPointLight, type PointLightData, type RenderEnvironment } from '@ure/renderer-core';

const MAX_TRANSIENT_LIGHTS = 4;

interface TransientLightSlot {
  readonly light: PointLightData;
  active: boolean;
  elapsed: number;
  duration: number;
  peakIntensity: number;
  priority: number;
}

/**
 * Zero-GC pre-allocated transient combat dynamic point-light pool (max 4 slots).
 * Supports quality-tier budget caps (`0 / 2 / 4`), priority preemption, and distance culling.
 */
export class VfxDynamicLightPool {
  private readonly slots: TransientLightSlot[] = [];
  private maxLights = 2;
  private cullHalfSpan = 64;

  public constructor(env?: RenderEnvironment) {
    for (let i = 0; i < MAX_TRANSIENT_LIGHTS; i++) {
      const light = createPointLight(
        { x: 0, y: 2, z: 0 },
        { r: 1, g: 1, b: 1, a: 1 },
        0,
        10,
        `sw-vfx-flash-${i}`,
      );
      light.enabled = false;
      this.slots.push({
        light,
        active: false,
        elapsed: 0,
        duration: 0.25,
        peakIntensity: 0,
        priority: 0,
      });
      if (env) env.pointLights.push(light);
    }
  }

  public setBudget(maxLights: number, cullHalfSpan: number): void {
    this.maxLights = Math.max(0, Math.min(MAX_TRANSIENT_LIGHTS, Math.floor(maxLights)));
    this.cullHalfSpan = cullHalfSpan;
    for (let i = this.maxLights; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot) continue;
      slot.active = false;
      slot.light.enabled = false;
      slot.light.intensity = 0;
    }
  }

  public triggerFlash(
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number,
    intensity: number,
    range: number,
    duration: number,
    priority = 5,
  ): void {
    if (this.maxLights <= 0 || intensity <= 0.01) return;

    let target: TransientLightSlot | null = null;
    for (let i = 0; i < this.maxLights; i++) {
      const slot = this.slots[i];
      if (slot && !slot.active) {
        target = slot;
        break;
      }
    }
    if (!target) {
      let lowestScore = Infinity;
      for (let i = 0; i < this.maxLights; i++) {
        const slot = this.slots[i];
        if (!slot) continue;
        const score = slot.priority * (1 - slot.elapsed / Math.max(0.01, slot.duration));
        if (score < lowestScore && priority >= slot.priority) {
          lowestScore = score;
          target = slot;
        }
      }
    }
    if (!target) return;

    target.active = true;
    target.elapsed = 0;
    target.duration = Math.max(0.06, duration);
    target.peakIntensity = intensity;
    target.priority = priority;
    target.light.position.set(x, y, z);
    target.light.color.r = r;
    target.light.color.g = g;
    target.light.color.b = b;
    target.light.range = range;
    target.light.intensity = intensity;
    target.light.enabled = true;
  }

  public update(dt: number, camTargetX?: number): number {
    let activeCount = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot || !slot.active) continue;
      if (i >= this.maxLights) {
        slot.active = false;
        slot.light.enabled = false;
        slot.light.intensity = 0;
        continue;
      }
      slot.elapsed += dt;
      if (slot.elapsed >= slot.duration) {
        slot.active = false;
        slot.light.enabled = false;
        slot.light.intensity = 0;
        continue;
      }
      const inRange =
        camTargetX === undefined ||
        Math.abs(slot.light.position.x - camTargetX) <= this.cullHalfSpan;
      const t = slot.elapsed / slot.duration;
      const fade = (1 - t) * (1 - t);
      slot.light.intensity = slot.peakIntensity * fade;
      slot.light.enabled = inRange && slot.light.intensity > 0.02;
      if (slot.light.enabled) activeCount++;
    }
    return activeCount;
  }

  public getActiveCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.active && s.light.enabled) n++;
    return n;
  }
}
