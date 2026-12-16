import { cape } from './sea-cliff';
import { Matrix4 } from '@ure/math';
import { Material, type ForwardRenderer } from '@ure/renderer-core';
import {
  WaterSurface,
  createWaterGridMesh,
  createEmptyWaterSample,
  WATER_WAVE_PRESETS,
} from '@ure/water';
import { ease } from './rock-route';
import { Workshop } from './workshop';

type Part = ReturnType<Workshop['part']>;
const cream = '#fff1d2',
  iron = '#293e50',
  red = '#d54b32';
function beacon(p: Part) {
  p.rod(iron, 0, 0, 0, 0, -12, 0, 35, 31);
  p.rod(cream, 0, -12, 0, 0, -112, 0, 28, 16);
  p.rod(red, 0, -49, 0, 0, -72, 0, 24.4, 21.1);
  p.rod(iron, 0, -110, 0, 0, -117, 0, 19, 26);
  p.rod('#fff5c1', 0, -117, 0, 0, -142, 0, 14);
  p.rod(red, 0, -142, 0, 0, -160, 0, 23, 1);
  p.rod(iron, 0, -160, 0, 0, -171, 0, 1.5, 0.7);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      b = a + Math.PI / 6;
    const x = 24 * Math.cos(a),
      z = 24 * Math.sin(a);
    p.rod(iron, x, -116, z, x, -126, z, 0.9);
    p.rod(iron, x, -126, z, 24 * Math.cos(b), -126, 24 * Math.sin(b), 1.1);
    if (i % 2 === 0) p.rod(iron, x * 0.62, -117, z * 0.62, x * 0.62, -142, z * 0.62, 1.3);
  }
  for (let j = 0; j < 3; j++) p.box(iron, 0, -29 - 32 * j, 26 - 3.7 * j, 7, 13, 3);
  p.box(cream, -58, -14, 0, 56, 36, 50);
  for (let j = 0; j < 7; j++) p.box(red, -58, -32 - j * 2, 0, 64, 3, 56 - 7 * j);
  for (let j = 0; j < 3; j++) p.box(iron, -76 + j * 17, -17, 25, 8, 12, 3);
}

function sloop(p: Part) {
  p.ball('#253e56', 0, 0, 0, 47, 11, 15);
  p.rod(cream, -47, -5, 0, 47, -5, 0, 3);
  p.rod(iron, 0, -6, 0, 0, -113, 0, 1.8, 0.8);
  for (const side of [-1, 1]) {
    p.grid(12, 12, (u, v) => {
      const y = side < 0 ? 110 : 87;
      const curve = Math.sin(u * Math.PI);
      p.vertex(
        side < 0 ? cream : '#ec6746',
        side * (3 + v * u * 43),
        -y + v * (y - 14),
        curve * v * 14,
        0.9 * side * (u - 0.5),
        -0.12,
        1,
      );
    });
  }
}
export function createHeadland(renderer: ForwardRenderer, density: number) {
  const shop = new Workshop(12, 'cape');
  const rocks = shop.part(),
    tower = shop.part(),
    boat = shop.part(),
    far = shop.clone(boat);
  cape(rocks);
  beacon(tower);
  sloop(boat);
  const boats = [boat, far];
  const hills = shop.part();
  for (let i = 0; i < 22; i++) {
    hills.ball(
      i % 2 ? '#80a6ad' : '#96b8be',
      -300 + i * 60,
      38,
      -65 * i,
      175,
      62 + Math.sin(i * 1.6) * 26,
      122,
    );
  }
  const models = shop.upload(renderer);
  for (const obj of models) {
    obj.material.cullMode = 'none';
    obj.material.castShadow = false;
    obj.material.receiveShadow = false;
  }
  const water = new WaterSurface({
    baseLevel: -739,
    waves: WATER_WAVE_PRESETS.coastal.map((w) => ({
      ...w,
      steepness: w.steepness * 0.79,
      wavelength: w.wavelength * 11,
      speedScale: 3.5,
    })),
  });
  const sample = createEmptyWaterSample();
  const material = new Material({
    id: 'tidal-shelf',
    shadingModel: 'water',
    castShadow: false,
    water: {
      shallowColor: { r: 0.026, g: 0.63, b: 0.58, a: 1 },
      deepColor: { r: 0.002, g: 0.32, b: 0.4, a: 1 },
      horizonFade: 0.19,
      unitsPerMeter: 85,
      normalDetailScaleA: 0.027,
      normalDetailScaleB: 0.085,
      normalDetailStrength: 0.42,
      refractionStrength: 0.21,
      foamNoiseScale: 0.023,
      foamCrestThreshold: 0.23,
      foamCrestIntensity: 0.61,
      foamShoreWidth: 32,
      causticsScale: 0.024,
      absorptionRgb: [0.021, 0.007, 0.004],
    },
  });
  if (material.water)
    water.packUniforms(material.water.gerstnerWaves, material.water.gerstnerParams);
  const sea = {
    material,
    mesh: renderer.uploadMesh(
      createWaterGridMesh({
        id: 'shelf',
        width: 1,
        depth: 1,
        segmentsX: density === 2 ? 110 : 176,
        segmentsZ: density === 2 ? 150 : 238,
        maxWaveHeightMargin: 22,
      }),
    ),
    worldMatrix: new Matrix4(),
  };
  const basis = new Matrix4();
  return {
    models,
    sea,
    refresh() {
      const mesh = renderer.getMeshHandle('shelf');
      if (!mesh) throw Error('海面网格未恢复');
      sea.mesh = mesh;
    },
    sample(
      time: number,
      seconds: number,
      left: number,
      top: number,
      w: number,
      h: number,
      yaw: number,
      pitch: number,
      horizon: number,
    ) {
      const ca = Math.cos(yaw),
        sa = Math.sin(yaw),
        cp = Math.cos(pitch),
        sp = Math.max(0.09, Math.sin(pitch));
      const line = top + h * horizon;
      const origin = 560 + 179 * cp;
      const back = Math.max(-5650, (line - origin) / sp);
      const front = Math.min(3500, Math.max(350, (top + h - origin + 54) / sp));
      const depth = front - back;
      const center = left + w / 2 - 305;
      basis.set(ca, 0, sa, 305, 0, 1, 0, -739, -sa, 0, ca, 0, 0, 0, 0, 1);
      sea.worldMatrix
        .set(w + 96, 0, 0, center, 0, 1, 0, 0, 0, 0, depth, (front + back) / 2, 0, 0, 0, 1)
        .premultiply(basis);
      if (material.water) material.water.time = seconds;
      const travel = ease(time, 42, 56);
      const scale = Math.min(w / 1250, h / 980, 1.32);
      const x = left + w * (0.97 - 0.17 * travel) - 305;
      const z = back + (h * 0.108) / sp;
      rocks.pose(x, 0, z, 0, scale, scale, scale);
      tower.pose(x, -185 * scale, z, 0, scale, scale, scale);
      hills.pose(x - 142 * scale, 0, back + 56, 0, scale, scale, 0.03);
      for (let i = 0; i < boats.length; i++) {
        const bx = left + w * (0.34 + 0.12 * i - 0.31 * travel) - 305;
        const bz = back + (h * (i ? 0.048 : 0.145)) / sp;
        const k = scale * (i ? 0.43 : 0.81);
        water.sampleSurfaceAt(305 + ca * bx + sa * bz, -sa * bx + ca * bz, seconds, sample);
        boats[i]?.pose(bx, -739 - sample.height, bz, 0.46 * sample.normal.x, k, k, k);
      }
      for (const obj of models) obj.worldMatrix.premultiply(basis);
    },
  };
}
