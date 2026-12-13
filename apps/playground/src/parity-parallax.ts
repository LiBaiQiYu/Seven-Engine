import { createParallaxParams, type ForwardRenderer, type Material } from '@ure/renderer-core';

export interface ReliefSettings {
  meshPom: boolean;
  fixedUv: boolean;
  noCavity: boolean;
  noMicroShadow: boolean;
  flatRelief: boolean;
  wetStone: boolean;
  tiledRelief: boolean;
}

export function setupParallax(renderer: ForwardRenderer) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const h = Math.min(
        1,
        Math.min(Math.abs(Math.sin((Math.PI * x) / 16)), Math.abs(Math.sin((Math.PI * y) / 32))) *
          2.5,
      );
      data[(y * size + x) * 4] = Math.round(20 + 210 * h * h * (3 - 2 * h));
      data[(y * size + x) * 4 + 3] = 255;
    }
  const heightTexture = renderer.uploadTexture({
    id: 'prop-relief',
    width: size,
    height: size,
    data,
    generateMipmaps: true,
    minFilter: 'linear-mipmap-linear',
  });
  const params = createParallaxParams({ heightTexture, scale: 0.12, steps: 24 });
  return (props: Material[], o: ReliefSettings) => {
    params.uvScale = o.tiledRelief ? 2.4 : 1;
    params.normalStrength = o.flatRelief ? 0 : 1.8;
    params.selfShadowStrength = o.noMicroShadow ? 0 : 0.95;
    params.cavityStrength = o.noCavity ? 0 : 0.8;
    params.displaceBaseUv = !o.fixedUv;
    for (const m of props) {
      m.parallax = o.meshPom ? params : null;
      m.wetness = o.meshPom && o.wetStone ? 0.73 : 0;
      m.wetPuddleScale = 0;
    }
  };
}
