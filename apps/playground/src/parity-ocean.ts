import { installOverlay } from './parity-overlay';
import { createWaterfallMesh } from '@ure/water';
import type { ViewportMetrics } from '@ure/core';
import { createPlaneGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type IRenderBackend,
} from '@ure/renderer-core';

interface Settings {
  seaSurface: boolean;
  cascade: boolean;
  rapid: boolean;
  spray: boolean;
  veil: boolean;
  pulse: boolean;
  wake: boolean;
  swell: boolean;
  ripples: boolean;
  whitecaps: boolean;
  shoreline: boolean;
  caustics: boolean;
  reflection: boolean;
  advance: boolean;
  dive: boolean;
  submerged: boolean;
}
export function createOcean(
  renderer: ForwardRenderer,
  backend: IRenderBackend,
  box: MeshHandle,
  tiles: Material,
  stone: Material,
) {
  const sea = renderer.uploadMesh(
    createPlaneGeometry({
      id: 'ocean',
      width: 28,
      depth: 28,
      widthSegments: 144,
      depthSegments: 144,
    }),
  );
  // RG slope, B splash, A wave attenuation around the front pier.
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const dx = x - 31.5,
        dz = y - 31.5,
        r = Math.hypot(dx, dz);
      const weight = Math.max(0, 1 - r / 30);
      const slope = (weight * Math.sin(r * 0.9) * 96) / Math.max(1, r);
      data.set(
        [128 + dx * slope, 128 + dz * slope, 255 * weight, 255 * (1 - weight)],
        (y * 64 + x) * 4,
      );
    }
  const wake = renderer.uploadTexture({
    id: 'ocean-wake',
    width: 64,
    height: 64,
    data,
    format: 'rgba8',
    generateMipmaps: false,
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
  });
  const spread = new Uint8Array(data);
  for (let i = 0; i < spread.length; i += 4) {
    spread[i] = 255 - (data[i] ?? 0);
    spread[i + 1] = 255 - (data[i + 1] ?? 0);
    spread[i + 2] = 0;
  }
  let pulse = false;
  installOverlay(renderer);
  const cascade = new Material({
    id: 'cascade',
    shadingModel: 'water',
    water: { waterfallMode: true },
  });
  const curtain = renderer.uploadMesh(
    createWaterfallMesh({
      id: 'fall',
      width: 4.6,
      height: 2.9,
      columnCount: 7,
      segmentsX: 88,
      segmentsY: 52,
    }),
  );
  const water = new Material({
    id: 'ocean-water',
    shadingModel: 'water',
    water: { foamCrestThreshold: 0.22, interactionBounds: [-0.5, -1.55, 4, 4] },
  });
  function block(
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    material: Material,
  ) {
    return {
      mesh: box,
      material,
      worldMatrix: new Matrix4()
        .makeTranslation(x, y, z)
        .multiply(new Matrix4().makeScale(width, height, depth)),
    };
  }
  const slope = block(-3, -0.65, 0, 6, 0.4, 13, tiles);
  slope.worldMatrix.elements[1] = -2.3;
  const items = [
    block(0, -2.2, 0, 26, 0.4, 26, tiles),
    slope,
    block(1.5, -0.45, 0.45, 0.75, 3.9, 0.75, stone),
    block(-1.55, -0.45, -1, 0.9, 3, 1, stone),
    block(2.5, -0.1, -3, 1.3, 4.6, 1.3, stone),
    { mesh: sea, material: water, worldMatrix: new Matrix4() },
  ];
  const falls = [
    ...items,
    block(0, 0.7, -3.45, 5.2, 3.6, 1.2, stone),
    { mesh: curtain, material: cascade, worldMatrix: new Matrix4().makeTranslation(0, 2.55, -2) },
  ];
  const { ssr, sky, underwater, refraction, worldOverlay } = renderer.environment;
  return (viewport: ViewportMetrics, o: Settings) => {
    const w = water.water;
    if (!w) throw new Error('缺少海面参数');
    for (let i = 0; i < 16; i += 4) w.gerstnerParams[i] = Number(o.swell);
    if (!cascade.water) throw new Error('缺少瀑布参数');
    if (pulse !== o.pulse) {
      if (!renderer.updateTexture('ocean-wake', o.pulse ? spread : data))
        throw new Error('涟漪更新失败');
      pulse = o.pulse;
    }
    worldOverlay.enabled = o.veil;
    cascade.water.waterfallFlowSpeed = o.rapid ? 3.25 : 1.45;
    cascade.water.waterfallFoamIntensity = o.spray ? 1.2 : 0;
    w.interactionTexture = o.wake ? wake : null;
    w.time = o.advance ? 3.15 : 0.75;
    cascade.water.time = w.time;
    w.normalDetailStrength = o.ripples ? 0.56 : 0;
    w.foamCrestIntensity = o.whitecaps ? 0.85 : 0;
    w.foamShoreIntensity = o.shoreline ? 1 : 0;
    w.causticsIntensity = o.caustics ? 1.05 : 0;
    refraction.quality = 'full';
    sky.enabled = true;
    sky.cloudsEnabled = o.reflection;
    underwater.enabled = o.dive && o.submerged;
    underwater.submersion = Number(o.dive);
    underwater.time = w.time;
    underwater.causticsIntensity = o.caustics ? 1.25 : 0;
    const { physicalWidth: width, physicalHeight: height } = viewport;
    const eye = new Vector3(0, o.dive ? -1.25 : 3.15, 5);
    const view = new Matrix4().lookAt(eye, new Vector3(0, o.dive ? 0.85 : 0, 0), Vector3.UP);
    const projection = new Matrix4().perspective(0.98, width / height, 0.15, 40, backend.clipDepth);
    const vp = new Matrix4().multiplyMatrices(projection, view);
    backend.resize(width, height);
    ssr.enabled = o.seaSurface;
    ssr.debugView = o.seaSurface ? 'normals-roughness' : 'final';
    try {
      const stats = renderer.renderFrame(
        {
          viewMatrix: view,
          projectionMatrix: projection,
          viewProjectionMatrix: vp,
          near: 0.15,
          far: 40,
          worldPosition: eye,
          frustum: new Frustum().setFromViewProjection(vp),
        },
        viewport,
        o.cascade ? falls : items,
      );
      if (stats.waterCalls !== (o.cascade ? 2 : 1) || stats.framebufferCopies !== 1)
        throw new Error('海面提交或抓帧次数异常');
    } finally {
      ssr.enabled = false;
      ssr.debugView = 'final';
      worldOverlay.enabled = sky.enabled = underwater.enabled = false;
      underwater.submersion = 0;
    }
  };
}
