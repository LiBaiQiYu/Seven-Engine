import { Vector3 } from '@ure/math';
import {
  createPointLight,
  createSpotLight,
  createSubsurfaceParams,
  type ForwardRenderer,
} from '@ure/renderer-core';

export interface ScatterSettings {
  sss: boolean;
  amber: boolean;
  backPoint: boolean;
  backSpot: boolean;
  tightScatter: boolean;
  bendLight: boolean;
  weakScatter: boolean;
}

export function scatterControls(find: <T extends HTMLElement>(selector: string) => T) {
  const sss = find<HTMLInputElement>('#sss'),
    amber = find<HTMLInputElement>('#amber'),
    backPoint = find<HTMLInputElement>('#backPoint'),
    backSpot = find<HTMLInputElement>('#backSpot'),
    tightScatter = find<HTMLInputElement>('#tightScatter'),
    bendLight = find<HTMLInputElement>('#bendLight'),
    weakScatter = find<HTMLInputElement>('#weakScatter');
  if (new URLSearchParams(location.search).get('scene') === 'sss')
    sss.checked = backPoint.checked = backSpot.checked = true;

  return {
    update(lit: boolean) {
      sss.disabled = backPoint.disabled = backSpot.disabled = !lit;
      amber.disabled =
        tightScatter.disabled =
        bendLight.disabled =
        weakScatter.disabled =
          !lit || !sss.checked;
    },
    read(): ScatterSettings {
      return {
        sss: sss.checked,
        amber: amber.checked,
        backPoint: backPoint.checked,
        backSpot: backSpot.checked,
        tightScatter: tightScatter.checked,
        bendLight: bendLight.checked,
        weakScatter: weakScatter.checked,
      };
    },
  };
}

export function setupScatter(env: ForwardRenderer['environment']) {
  // Match the jade and amber recipes used by the foundry showcase.
  const jade = createSubsurfaceParams({
    strength: 1.85,
    color: { r: 0.18, g: 0.98, b: 0.62, a: 1 },
    power: 3,
    distortion: 0.48,
  });
  const amber = createSubsurfaceParams({
    strength: 1.95,
    color: { r: 1, g: 0.56, b: 0.12, a: 1 },
    power: 2.8,
    distortion: 0.52,
  });
  const backPoint = createPointLight(
    new Vector3(-1, 0, -2.1),
    { r: 1, g: 0.9, b: 0.75, a: 1 },
    3,
    2.8,
  );
  const backSpot = createSpotLight(
    new Vector3(1.25, 0, -2.6),
    new Vector3(0, 0, 1),
    { r: 0.88, g: 0.9, b: 1, a: 1 },
    6,
    3.6,
    0.2,
    0.55,
  );
  env.pointLights.push(backPoint);
  env.spotLights.push(backSpot);

  return (options: ScatterSettings, lit: boolean) => {
    backPoint.enabled = lit && options.backPoint;
    backSpot.enabled = lit && options.backSpot;
    if (!lit || !options.sss) return null;
    const scatter = options.amber ? amber : jade;
    scatter.strength = options.weakScatter ? 0.35 : options.amber ? 1.95 : 1.85;
    scatter.power = options.tightScatter ? 10 : options.amber ? 2.8 : 3;
    scatter.distortion = options.bendLight ? 0.86 : options.amber ? 0.52 : 0.48;

    return scatter;
  };
}
