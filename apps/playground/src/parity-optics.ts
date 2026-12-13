import { createParticles, type ParticleSettings } from './parity-particles';
import { createRibbons, type RibbonSettings } from './parity-ribbon';
import { createReflections } from './parity-ssr';
import { createDecals } from './parity-decals';
import { createOcean } from './parity-ocean';
import { createEffects } from './parity-effects';
import type { ViewportMetrics } from '@ure/core';
import { createSphereGeometry, createBoxGeometry } from '@ure/geometry';
import { Matrix4, Vector3, Frustum } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type IRenderBackend,
  type InstancedBillboardBatch,
} from '@ure/renderer-core';

export function createOpticsScene(backend: IRenderBackend) {
  const renderer = new ForwardRenderer(backend);
  const particles = createParticles();
  const ribbons = createRibbons();
  const env = renderer.environment;
  env.sky.enabled =
    env.shadows.enabled =
    env.gtao.enabled =
    env.ssr.enabled =
    env.postProcess.bloomEnabled =
    env.postProcess.fxaaEnabled =
      false;
  env.postProcess.enabled = true;
  const cube = renderer.uploadMesh(createBoxGeometry({ id: 'optics-box' }));
  const orb = renderer.uploadMesh(
    createSphereGeometry({ id: 'optics-orb', radius: 0.97, widthSegments: 64, heightSegments: 48 }),
  );
  const checker = renderer.createCheckerTexture(
    'optics-grid',
    256,
    20,
    [26, 55, 93, 255],
    [211, 151, 73, 255],
  );
  const wall = new Material({
    id: 'optics-wall',
    baseColorTexture: checker,
    shadingModel: 'unlit',
  });
  const stone = new Material({
    id: 'stone',
    baseColor: { r: 0.055, g: 0.12, b: 0.19, a: 1 },
    roughness: 0.56,
  });
  const glass = new Material({
    id: 'glass',
    transmission: 0.96,
    ior: 1.85,
    refractionThickness: 1.5,
    roughness: 0.06,
    fresnelRimIntensity: 0.34,
    baseColor: { r: 0.15, g: 0.64, b: 0.9, a: 1 },
  });
  const solid = [
    {
      mesh: cube,
      material: wall,
      worldMatrix: new Matrix4()
        .makeTranslation(0, 0, -1.55)
        .multiply(new Matrix4().makeScale(8, 5, 0.1)),
    },
    {
      mesh: cube,
      material: stone,
      worldMatrix: new Matrix4()
        .makeTranslation(1.25, 0, -0.26)
        .multiply(new Matrix4().makeScale(0.57, 2.5, 0.6)),
    },
    {
      mesh: cube,
      material: stone,
      worldMatrix: new Matrix4()
        .makeTranslation(-1.42, -0.65, 1.03)
        .multiply(new Matrix4().makeScale(0.26, 1.35, 0.2)),
    },
  ];
  const items = [
    ...solid,
    { mesh: orb, material: glass, worldMatrix: new Matrix4().makeTranslation(-0.72, 0, 0) },
  ];
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const a = Math.max(0, 1 - Math.hypot(x - 31.5, y - 31.5) / 32);
      data.set([255, 255, 255, Math.round(255 * a * a * (3 - 2 * a))], 4 * (x + y * 64));
    }
  const texture = renderer.uploadTexture({
    id: 'mist',
    width: 64,
    height: 64,
    data,
    format: 'rgba8',
    generateMipmaps: false,
  });
  const batch: InstancedBillboardBatch = {
    id: 'fog',
    instanceCount: 3,
    texture,
    blendMode: 'alpha',
    instanceData: new Float32Array([
      1.12, 0.58, 0.12, 1.15, 0.1, 1.2, 1.7, 0.92, 0.3, 0, 1.35, 1, 1.38, -0.38, 0.18, 1.36, 1.7,
      0.39, 0.055, 0.96, -0.32, 0, 1.45, 1, 1.18, 0, -0.6, 0.88, 0.28, 1, 0.36, 0.95, 0, 0, 1.6, 1,
    ]),
  };
  const soft = { ...batch, softFadeDistance: 0.52 };
  const eye = new Vector3(0, 0, 5),
    view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  return {
    reflections: createReflections(renderer, backend, cube),
    decals: createDecals(renderer, backend, cube, checker),
    ocean: createOcean(renderer, backend, cube, wall, stone),
    effects: createEffects(renderer, backend, cube, orb, wall, stone),
    draw(
      viewport: ViewportMetrics,
      o: ParticleSettings &
        RibbonSettings & {
          glass: boolean;
          frost: boolean;
          dispersion: boolean;
          mist: boolean;
          soft: boolean;
          ortho: boolean;
          half: boolean;
          fallback: boolean;
        },
    ) {
      const { physicalWidth: w, physicalHeight: h } = viewport;
      const aspect = w / h;
      const projection = o.ortho
        ? new Matrix4().orthographic(
            -1.65 * aspect,
            1.65 * aspect,
            -1.65,
            1.65,
            0.1,
            30,
            backend.clipDepth,
          )
        : new Matrix4().perspective(2 * Math.atan(1 / 3), aspect, 0.1, 30, backend.clipDepth);
      const vp = new Matrix4().multiplyMatrices(projection, view);
      env.refraction.quality = o.fallback ? 'fallback' : o.half ? 'half' : 'full';
      glass.roughness = o.frost ? 0.64 : 0.06;
      glass.chromaticDispersion = o.dispersion ? 0.86 : 0;
      backend.resize(w, h);
      env.postProcess.bloomEnabled = o.ribbon && o.beamBloom;
      const batches = particles(o, o.mist ? (o.soft ? soft : batch) : null);
      const intensity = env.sun.intensity;
      if (o.particleFx && o.fxUnlit) env.sun.intensity = 0;
      const stats = renderer.renderFrame(
        {
          viewMatrix: view,
          projectionMatrix: projection,
          viewProjectionMatrix: vp,
          near: 0.1,
          far: 30,
          worldPosition: eye,
          frustum: new Frustum().setFromViewProjection(vp),
        },
        viewport,
        o.glass ? items : solid,
        undefined,
        undefined,
        batches,
        null,
        [],
        [],
        ribbons(o),
      );
      env.sun.intensity = intensity;
      env.postProcess.bloomEnabled = false;
      const copies = Number(
        !o.fallback &&
          (o.glass ||
            batches.some((b) => (b.softFadeDistance ?? 0) > 0.001) ||
            (o.ribbon && !o.beamHard)),
      );
      if (
        stats.framebufferCopies !== copies ||
        stats.refractionCalls !== Number(o.glass) ||
        stats.instancedBillboardCalls !== batches.length
      )
        throw new Error('光学场景提交或抓帧次数异常');
      if (stats.sceneColorPyramidMips > 0 !== (o.glass && o.frost && !o.fallback))
        throw new Error('折射模糊层级异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}
