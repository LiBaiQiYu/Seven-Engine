import type { InstancedBillboardBatch } from '@ure/renderer-core';
export interface ParticleSettings {
  particleFx: boolean;
  fxTime: boolean;
  fxAge: boolean;
  fxStill: boolean;
  fxStretch: boolean;
  fxAlpha: boolean;
  fxUnlit: boolean;
  fxHard: boolean;
  hideFire: boolean;
  hideSmoke: boolean;
  hideSpark: boolean;
  hideFrost: boolean;
  hideElectric: boolean;
}
export function particleControls(find: <T extends HTMLElement>(selector: string) => T) {
  const particleFx = find<HTMLInputElement>('#particleFx');
  const fxTime = find<HTMLInputElement>('#fxTime');
  const fxAge = find<HTMLInputElement>('#fxAge');
  const fxStill = find<HTMLInputElement>('#fxStill');
  const fxStretch = find<HTMLInputElement>('#fxStretch');
  const fxAlpha = find<HTMLInputElement>('#fxAlpha');
  const fxUnlit = find<HTMLInputElement>('#fxUnlit');
  const fxHard = find<HTMLInputElement>('#fxHard');
  const hideFire = find<HTMLInputElement>('#hideFire');
  const hideSmoke = find<HTMLInputElement>('#hideSmoke');
  const hideSpark = find<HTMLInputElement>('#hideSpark');
  const hideFrost = find<HTMLInputElement>('#hideFrost');
  const hideElectric = find<HTMLInputElement>('#hideElectric');
  particleFx.checked = new URLSearchParams(location.search).get('scene') === 'particles';
  return {
    particleFx,
    update(fallback: boolean) {
      fxTime.disabled =
        fxAge.disabled =
        fxStill.disabled =
        fxStretch.disabled =
        fxAlpha.disabled =
        fxUnlit.disabled =
        fxHard.disabled =
        hideFire.disabled =
        hideSmoke.disabled =
        hideSpark.disabled =
        hideFrost.disabled =
        hideElectric.disabled =
          !particleFx.checked;
      fxHard.disabled = !particleFx.checked || fallback;
      fxStretch.disabled = !particleFx.checked || fxStill.checked;
    },
    read(): ParticleSettings {
      return {
        particleFx: particleFx.checked,
        fxTime: fxTime.checked,
        fxAge: fxAge.checked,
        fxStill: fxStill.checked,
        fxStretch: fxStretch.checked,
        fxAlpha: fxAlpha.checked,
        fxUnlit: fxUnlit.checked,
        fxHard: fxHard.checked,
        hideFire: hideFire.checked,
        hideSmoke: hideSmoke.checked,
        hideSpark: hideSpark.checked,
        hideFrost: hideFrost.checked,
        hideElectric: hideElectric.checked,
      };
    },
  };
}

// Match the five procedural buckets in @ure/vfx.
export function createParticles() {
  type Batch = { -readonly [K in keyof InstancedBillboardBatch]: InstancedBillboardBatch[K] };
  const modes = ['fire', 'smoke', 'spark', 'frost', 'electric'] as const;
  const blends = ['premultiplied', 'alpha', 'additive', 'premultiplied', 'additive'] as const;
  const fades = [0.72, 1.15, 0.35, 0.95, 0.3];
  const velocity = new Float32Array([2.5, 2, 1, -2, 3, 1, 0, 0, 4]);
  const batches: Batch[] = modes.map((shadingMode, i) => {
    const x = (i - 2) * 0.84;
    const streak = i === 2 || i === 4;
    const size = streak ? 0.27 : 1.28;
    const r = i === 0 || i === 2 ? 1.65 : 0.42;
    const b = i === 0 || i === 2 ? 0.06 : 1.5;
    return {
      id: shadingMode,
      shadingMode,
      instanceCount: 3,
      instanceData: new Float32Array([
        x,
        0.5,
        0.22,
        size,
        r,
        0.56,
        b,
        0.92,
        0.15,
        0.12,
        0.95,
        1,
        x - 0.15,
        -0.24,
        0.21,
        size,
        r,
        0.75,
        b,
        0.85,
        -0.2,
        0.28,
        0.9,
        1,
        x + 0.12,
        -0.75,
        0.19,
        size,
        r,
        0.65,
        b,
        0.95,
        0.28,
        0.05,
        1,
        1,
      ]),
    };
  });
  const active: InstancedBillboardBatch[] = [];
  return (o: ParticleSettings, mist: InstancedBillboardBatch | null) => {
    active.length = 0;
    if (mist) active.push(mist);
    if (o.particleFx)
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        if (
          !batch ||
          (i === 0 && o.hideFire) ||
          (i === 1 && o.hideSmoke) ||
          (i === 2 && o.hideSpark) ||
          (i === 3 && o.hideFrost) ||
          (i === 4 && o.hideElectric)
        )
          continue;
        batch.time = o.fxTime ? 1.31 : 0.25;
        batch.instanceData[21] = o.fxAge ? 0.72 : 0.28;
        batch.instanceData[9] = o.fxAge ? 0.55 : 0.12;
        batch.velocityData = !o.fxStill && (i === 2 || i === 4) ? velocity : null;
        batch.stretchFactor = o.fxStretch ? 0.6 : 0.22;
        batch.blendMode = o.fxAlpha ? 'alpha' : blends[i];
        batch.softFadeDistance = o.fxHard ? 0 : fades[i];
        active.push(batch);
      }
    return active;
  };
}
