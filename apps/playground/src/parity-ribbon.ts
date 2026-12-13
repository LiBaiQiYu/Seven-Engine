import { RIBBON_VERTEX_FLOATS, type RibbonBatch } from '@ure/renderer-core';

export interface RibbonSettings {
  ribbon: boolean;
  beamHard: boolean;
  beamPulse: boolean;
  beamDim: boolean;
  beamAlpha: boolean;
  beamPremul: boolean;
  beamBloom: boolean;
}
export function ribbonControls(find: <T extends HTMLElement>(selector: string) => T) {
  const ribbon = find<HTMLInputElement>('#ribbon');
  const beamHard = find<HTMLInputElement>('#beamHard');
  const beamPulse = find<HTMLInputElement>('#beamPulse');
  const beamDim = find<HTMLInputElement>('#beamDim');
  const beamAlpha = find<HTMLInputElement>('#beamAlpha');
  const beamPremul = find<HTMLInputElement>('#beamPremul');
  const beamBloom = find<HTMLInputElement>('#beamBloom');
  ribbon.checked = new URLSearchParams(location.search).get('scene') === 'ribbon';
  return {
    ribbon,
    update(fallback: boolean) {
      beamHard.disabled = !ribbon.checked || fallback;
      beamPulse.disabled = beamDim.disabled = beamBloom.disabled = !ribbon.checked;
      beamAlpha.disabled = !ribbon.checked || beamPremul.checked;
      beamPremul.disabled = !ribbon.checked || beamAlpha.checked;
    },
    read(): RibbonSettings {
      return {
        ribbon: ribbon.checked,
        beamHard: beamHard.checked,
        beamPulse: beamPulse.checked,
        beamDim: beamDim.checked,
        beamAlpha: beamAlpha.checked,
        beamPremul: beamPremul.checked,
        beamBloom: beamBloom.checked,
      };
    },
  };
}

// The upper arc passes just in front of the right column. The lower arc passes behind it.
export function createRibbons() {
  const vertices = new Float32Array(12 * RIBBON_VERTEX_FLOATS);
  let offset = 0;
  function segment(
    y: number,
    dy: number,
    z: number,
    width: number,
    r: number,
    g: number,
    b: number,
  ) {
    for (const i of [0, 1, 2, 2, 1, 3]) {
      const u = i % 2;
      vertices.set(
        [-1.97 + 3.94 * u, y + dy * u, z, i < 2 ? -width : width, 3.94, dy, 0, u, r, g, b, 0.82],
        offset,
      );
      offset += RIBBON_VERTEX_FLOATS;
    }
  }
  segment(-0.24, 0.86, 0.14, 0.16, 0.13, 0.62, 1.6);
  segment(0.58, -1.12, -0.36, 0.12, 1.9, 0.22, 0.06);
  const beam: { -readonly [K in keyof RibbonBatch]: RibbonBatch[K] } = {
    id: 'arc',
    vertices,
    vertexCount: 12,
    coreSharpness: 6.2,
    coreIntensity: 4.4,
    time: 0,
    softFadeDistance: 0.45,
    blendMode: 'additive',
  };
  const active = [beam],
    empty: RibbonBatch[] = [];
  return (o: RibbonSettings) => {
    beam.blendMode = o.beamPremul ? 'premultiplied' : o.beamAlpha ? 'alpha' : 'additive';
    beam.softFadeDistance = o.beamHard ? 0 : 0.45;
    beam.coreIntensity = o.beamDim ? 0.6 : 4.4;
    beam.time = o.beamPulse ? 0.25 : 0;
    return o.ribbon ? active : empty;
  };
}
