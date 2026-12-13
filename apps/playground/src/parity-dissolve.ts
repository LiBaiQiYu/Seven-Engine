import { createDissolveParams, type Material, type PostProcessConfig } from '@ure/renderer-core';
export interface DissolveSettings {
  dissolve: boolean;
  erode: boolean;
  noEmbers: boolean;
  thinEdge: boolean;
  fineNoise: boolean;
  gone: boolean;
  casterOff: boolean;
  edgeBloom: boolean;
}
export function dissolveControls(find: <T extends HTMLElement>(selector: string) => T) {
  const dissolve = find<HTMLInputElement>('#dissolve'),
    erode = find<HTMLInputElement>('#erode'),
    noEmbers = find<HTMLInputElement>('#noEmbers'),
    thinEdge = find<HTMLInputElement>('#thinEdge'),
    fineNoise = find<HTMLInputElement>('#fineNoise'),
    gone = find<HTMLInputElement>('#gone'),
    casterOff = find<HTMLInputElement>('#casterOff');
  dissolve.checked = new URLSearchParams(location.search).get('scene') === 'dissolve';

  const edgeBloom = find<HTMLInputElement>('#edgeBloom');
  return {
    dissolve,
    update(lit: HTMLInputElement, shadow: HTMLInputElement) {
      dissolve.disabled = !lit.checked;
      gone.disabled = !lit.checked || !dissolve.checked;
      casterOff.disabled = gone.disabled || !shadow.checked;
      erode.disabled =
        noEmbers.disabled =
        thinEdge.disabled =
        fineNoise.disabled =
          gone.disabled || gone.checked;

      edgeBloom.disabled = gone.disabled || gone.checked;
    },
    read(): DissolveSettings {
      return {
        dissolve: dissolve.checked,
        erode: erode.checked,
        noEmbers: noEmbers.checked,
        thinEdge: thinEdge.checked,
        fineNoise: fineNoise.checked,
        gone: gone.checked,
        casterOff: casterOff.checked,
        edgeBloom: edgeBloom.checked,
      };
    },
  };
}
export function setupDissolve(post: PostProcessConfig, castersWithDissolve: Material[]) {
  const erosion = createDissolveParams({ edgeColor: { r: 1, g: 0.44, b: 0.08, a: 1 } });
  post.fxaaEnabled = false;
  post.bloomThreshold = 1;
  post.bloomIntensity = 0.45;
  return (options: DissolveSettings, lit: boolean) => {
    const active = lit && options.dissolve;
    erosion.progress = options.gone ? 1 : options.erode ? 0.56 : 0.35;
    erosion.noiseScale = options.fineNoise ? 4.7 : 2.35;
    erosion.edgeIntensity = options.noEmbers ? 0 : 4.6;
    erosion.edgeWidth = options.thinEdge ? 0.025 : 0.095;
    for (const m of castersWithDissolve) m.dissolve = active ? erosion : null;

    post.enabled = active;
    post.bloomEnabled = options.edgeBloom;
    return !(active && options.casterOff);
  };
}
