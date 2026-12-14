import type { DecalDesc } from '@ure/renderer-core';

export type SanctuaryBrush = 'rune-circle' | 'scorch' | 'crack' | 'puddle';
const lifetime = 26;
const capacity = 24;
type LiveDecal = DecalDesc & { age: number; phase: number };

function brush(
  activeBrush: SanctuaryBrush,
  stampCounter: number,
  wx: number,
  wy: number,
  wz: number,
): DecalDesc {
  if (activeBrush === 'rune-circle') {
    return {
      id: `stamp-rune-${stampCounter}`,
      position: { x: wx, y: wy + 0.1, z: wz },
      size: { x: 3.6, y: 1.8, z: 3.6 },
      pattern: 'rune-circle',
      color: { r: 0.1, g: 0.14, b: 0.22, a: 1 },
      emissiveColor: { r: 0.32, g: 0.85, b: 1.0, a: 1 },
      emissiveIntensity: 2.5,
      opacity: 0.95,
      roughnessOverride: 0.12,
      wetnessBoost: 0.35,
      angleFade: 0.22,
      layerOrder: 12 + (stampCounter % 8),
    };
  } else if (activeBrush === 'scorch') {
    return {
      id: `stamp-scorch-${stampCounter}`,
      position: { x: wx, y: wy + 0.1, z: wz },
      size: { x: 3.0, y: 1.6, z: 3.0 },
      pattern: 'scorch',
      color: { r: 0.07, g: 0.05, b: 0.05, a: 1 },
      emissiveColor: { r: 1.0, g: 0.34, b: 0.06, a: 1 },
      emissiveIntensity: 2.4,
      opacity: 0.95,
      angleFade: 0.28,
      layerOrder: 12 + (stampCounter % 8),
    };
  } else if (activeBrush === 'crack') {
    return {
      id: `stamp-crack-${stampCounter}`,
      position: { x: wx, y: wy + 0.1, z: wz },
      size: { x: 2.8, y: 1.6, z: 2.8 },
      pattern: 'crack',
      color: { r: 0.07, g: 0.06, b: 0.05, a: 1 },
      opacity: 0.92,
      angleFade: 0.26,
      layerOrder: 12 + (stampCounter % 8),
    };
  } else {
    return {
      id: `stamp-puddle-${stampCounter}`,
      position: { x: wx, y: wy + 0.08, z: wz },
      size: { x: 4.0, y: 1.4, z: 3.6 },
      pattern: 'puddle',
      color: { r: 0.1, g: 0.12, b: 0.15, a: 1 },
      opacity: 0.84,
      roughnessOverride: 0.045,
      wetnessBoost: 0.82,
      angleFade: 0.5,
      layerOrder: 3,
    };
  }
}

/** Keep the permanent layer and at most 24 live stamps in one reusable draw list. */
export class SanctuaryDecals {
  private readonly items: LiveDecal[] = [];
  private readonly permanent: number;
  private serial = 0;
  public constructor(presets: readonly DecalDesc[]) {
    for (const decal of presets) this.items.push({ ...decal, age: decal.age ?? 0, phase: 0 });
    this.permanent = this.items.length;
  }
  public stamp(pattern: SanctuaryBrush, x: number, y: number, z: number) {
    if (this.items.length === this.permanent + capacity) this.items.splice(this.permanent, 1);
    this.items.push({ ...brush(pattern, ++this.serial, x, y, z), age: 0, phase: 0, lifetime });
  }
  public update(dt: number, time: number) {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item) continue;
      item.phase = time;
      if (i >= this.permanent) item.age += dt;
    }
    // Stamps all have the same lifetime and are appended in creation order.
    let end = this.permanent;
    while ((this.items[end]?.age ?? 0) >= lifetime) end++;
    if (end > this.permanent) {
      this.items.copyWithin(this.permanent, end);
      this.items.length -= end - this.permanent;
    }
  }
  public get drawList(): readonly DecalDesc[] {
    return this.items;
  }
}
