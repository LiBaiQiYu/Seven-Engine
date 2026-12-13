import {
  createIrradianceVolume,
  packIrradianceVolumeAtlas,
  SH_FLOATS_PER_PROBE,
  shAddDirectionalSample,
  type LightProbeGiConfig,
} from '@ure/renderer-core';

export interface ProbeOptions {
  probes: boolean;
  rebake: boolean;
  skyOcclusion: boolean;
  swapProbes: boolean;
}
export function setupProbes(gi: LightProbeGiConfig) {
  const create = () =>
    createIrradianceVolume({
      gridX: 4,
      gridY: 3,
      gridZ: 2,
      boundsMin: { x: -2, y: -0.8, z: -1 },
      boundsMax: { x: 2, y: 0.8, z: 1 },
    });
  const primary = create(),
    secondary = create();
  let last: boolean | undefined;
  let previousSwap = false;
  return (options: ProbeOptions) => {
    gi.enabled = options.probes;
    gi.specularOcclusion = options.skyOcclusion ? 1 : 0;
    if (!gi.enabled || (last === options.rebake && previousSwap === options.swapProbes)) return;
    const volume = options.swapProbes ? secondary : primary;
    previousSwap = options.swapProbes;
    last = options.rebake;
    const data = volume.probes;
    data.fill(0);
    for (let z = 0; z < 2; z++)
      for (let y = 0; y < 3; y++)
        for (let x = 0; x < 4; x++) {
          const o = (x + 4 * (y + 3 * z)) * SH_FLOATS_PER_PROBE;
          const warm = last ? 3 - x : x;
          data[o] = 1.8 + 0.75 * warm;
          data[o + 1] = (options.swapProbes ? 3 : 1) + y * 0.6;
          data[o + 2] = 1.8 + 0.8 * (3 - warm);
          shAddDirectionalSample(data, o, last ? -0.6 : 0.6, 0.8, 0, 0.4, 0.25, 0.5, 1 + z);
          data[o + 27] = 0.48 + 0.12 * z;
        }
    packIrradianceVolumeAtlas(volume);
    gi.volume = volume;
  };
}
