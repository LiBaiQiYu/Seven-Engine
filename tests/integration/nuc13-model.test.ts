import { Ray, Vector3 } from '@ure/math';
import { Material } from '@ure/renderer-core';
import { describe, expect, it } from 'vitest';
import { STATES } from '../../apps/examples/nuc13-explorer/src/data';
import { W } from '../../apps/examples/nuc13-explorer/src/geo';
import type { MaterialPalette } from '../../apps/examples/nuc13-explorer/src/materials';
import { Model } from '../../apps/examples/nuc13-explorer/src/model';

function createHeadlessPalette(): MaterialPalette {
  const dummy = () => new Material({ id: `m_${Math.random()}` });
  const m = dummy();
  return {
    chassis: m,
    lattice: m,
    frame: m,
    frameDark: m,
    psu: m,
    alu: m,
    aluDark: m,
    finDark: m,
    finAlu: m,
    copper: m,
    gold: m,
    chrome: m,
    steelBright: m,
    plastic: m,
    plasticGloss: m,
    fanBlade: m,
    frontPanel: m,
    rubber: m,
    cable: m,
    usbBlue: m,
    usbBlack: m,
    audioBlue: m,
    audioGreen: m,
    audioPink: m,
    ledWhite: m,
    pcb: m,
    pcbGreen: m,
    ic: m,
    socket: m,
    stickerIntel: m,
    stickerHDD: m,
    stickerSSD2: m,
    stickerFan: m,
    stickerPSU: m,
    stickerCPU: m,
    stickerRAM: m,
    stickerSSD: m,
    stickerGPU: m,
    stickerCore: m,
    markCover: m,
    meshSheetMaterial: () => m,
  };
}

describe('nuc13-explorer headless assembly & collision suite', () => {
  it('builds all 19 parts with 7 rotors, 158 fins, and zero collisions across all 10 states', () => {
    const model = new Model(createHeadlessPalette());
    expect(model.parts.size).toBe(19);
    expect(model.rotors.length).toBe(7);
    expect(model.finCount).toBe(158);
    expect(model.meshCount).toBeGreaterThan(300);

    for (const st of STATES) {
      model.setOut(st.out);
      model.setExplode(Boolean(st.explode));
      model.setIsolate(st.isolate ?? null);
      for (let step = 0; step < 300; step++) {
        model.update(1 / 30);
        if (!model.busy) break;
      }
      expect(model.collisions(), `state ${st.id} (${st.name})`).toEqual([]);
    }

    // Restore full assembly and verify zero residual offsets
    model.setOut([]);
    model.setExplode(false);
    model.setIsolate(null);
    for (let step = 0; step < 300; step++) {
      model.update(1 / 30);
      if (!model.busy) break;
    }
    const snap = model.snapshot();
    for (const [id, entry] of Object.entries(snap)) {
      expect(entry.off, `part ${id} restored`).toEqual([0, 0, 0]);
    }
  });

  it('picks internal parts accurately after removing sideA panel', () => {
    const model = new Model(createHeadlessPalette());
    model.setOut(['sideA']);
    for (let step = 0; step < 120; step++) model.update(1 / 30);

    // Side A lies at model x=0 -> world x=+W/2 (+64.5). Shoot from +X towards ceCooler center (y=232-159=73, z=196-168.5=27.5).
    const hitCe = model.pick(new Ray(new Vector3(W * 0.5 + 300, 73, 27.5), new Vector3(-1, 0, 0)));
    expect(hitCe).toBe('ceCooler');
  });
});
