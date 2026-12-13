import { Material, createHologramParams } from '@ure/renderer-core';
import { Matrix4 } from '@ure/math';

export interface HologramSettings {
  hologram: boolean;
  scanTime: boolean;
  denseScan: boolean;
  dimHolo: boolean;
  pinkHolo: boolean;
  behindBox: boolean;
  frontOnly: boolean;
}
export function hologramControls(find: <T extends HTMLElement>(selector: string) => T) {
  const hologram = find<HTMLInputElement>('#hologram');
  const scanTime = find<HTMLInputElement>('#scanTime');
  const denseScan = find<HTMLInputElement>('#denseScan');
  const dimHolo = find<HTMLInputElement>('#dimHolo');
  const pinkHolo = find<HTMLInputElement>('#pinkHolo');
  const behindBox = find<HTMLInputElement>('#behindBox');
  const frontOnly = find<HTMLInputElement>('#frontOnly');
  hologram.checked = new URLSearchParams(location.search).get('scene') === 'hologram';
  return {
    hologram,
    update(lit: boolean) {
      hologram.disabled = !lit;
      scanTime.disabled =
        denseScan.disabled =
        dimHolo.disabled =
        pinkHolo.disabled =
        behindBox.disabled =
        frontOnly.disabled =
          !lit || !hologram.checked;
    },
    read(): HologramSettings {
      return {
        hologram: hologram.checked,
        scanTime: scanTime.checked,
        denseScan: denseScan.checked,
        dimHolo: dimHolo.checked,
        pinkHolo: pinkHolo.checked,
        behindBox: behindBox.checked,
        frontOnly: frontOnly.checked,
      };
    },
  };
}

// Match the transparent projection in vfx-showcase.
export function setupHologram(animated: Material[]) {
  const material = new Material({
    id: 'projection',
    alphaMode: 'blend',
    blendMode: 'alpha',
    depthWrite: false,
    doubleSided: true,
    castShadow: false,
    baseColor: { r: 0.2, g: 0.85, b: 1, a: 0.85 },
    roughness: 0.2,
  });
  const worldMatrix = new Matrix4();
  const holo = createHologramParams({ color: { r: 0.22, g: 0.92, b: 1, a: 1 } });
  material.hologram = holo;
  return {
    material,
    worldMatrix,
    update(options: HologramSettings, lit: boolean) {
      const enabled = lit && options.hologram;
      for (const m of animated) m.hologram = enabled ? holo : null;
      holo.phase = options.scanTime ? 1.25 : 0;
      holo.scanlineDensity = options.denseScan ? 96 : 36;
      holo.strength = options.dimHolo ? 0.38 : 0.94;
      holo.color.r = options.pinkHolo ? 1 : 0.22;
      holo.color.g = options.pinkHolo ? 0.24 : 0.92;
      material.cullMode = options.frontOnly ? 'back' : 'none';
      worldMatrix.makeTranslation(0.44, 0.08, options.behindBox ? -0.69 : 1.02);
      return enabled;
    },
  };
}
