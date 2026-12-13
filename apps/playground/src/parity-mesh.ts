import { setupHologram, type HologramSettings } from './parity-hologram';
import { setupScatter, type ScatterSettings } from './parity-scatter';
import { setupDissolve, type DissolveSettings } from './parity-dissolve';
import { setupParallax, type ReliefSettings } from './parity-parallax';
import { setupProbes, type ProbeOptions } from './parity-probes';
import { createMotion, type MotionSettings } from './parity-motion';
import type { ViewportMetrics } from '@ure/core';
import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  createStylizedMaterialParams,
  createDefaultEnvironment,
  createPointLight,
  createSpotLight,
  ForwardRenderer,
  Material,
  type IRenderBackend,
} from '@ure/renderer-core';

/** One upload per mesh. Both spheres share geometry but have independent draw uniforms. */
export function createMeshScene(backend: IRenderBackend) {
  const defaults = createDefaultEnvironment();
  const renderer = new ForwardRenderer(backend, {
    ...defaults,
    sun: { ...defaults.sun, direction: { x: 0.48, y: 0.64, z: 0.95 } },
  });
  const env = renderer.environment;
  const probes = setupProbes(env.gi);
  env.postProcess.enabled = false;

  env.shadows.resolution = 1024;
  env.shadows.orthoExtent = 4;
  env.shadows.cascadeCount = 3;
  env.shadows.csmMaxDistance = 10;
  env.shadows.cascadeLambda = 0.12;
  const point = createPointLight(
    new Vector3(-2, 0.8, 1.45),
    { r: 1, g: 0.54, b: 0.24, a: 1 },
    5,
    3.2,
  );
  const spot = createSpotLight(
    new Vector3(2.1, 1.3, 2),
    new Vector3(-0.6, -1.3, -2),
    { r: 0.4, g: 0.68, b: 1, a: 1 },
    12,
    4.5,
    0.17,
    0.4,
  );
  env.pointLights.push(point);
  env.spotLights.push(spot);
  for (let i = 0; i < 30; i++) {
    const a = (i * Math.PI) / 15;
    env.pointLights.push(
      createPointLight(
        new Vector3(2.3 * Math.cos(a), 1.3 * Math.sin(a), 0.85),
        { r: 0.7 + 0.3 * Math.cos(a), g: 0.68, b: 0.7 - 0.3 * Math.cos(a), a: 1 },
        0.21,
        2.6,
      ),
    );
  }
  env.sky.enabled = false;
  env.ssr.enabled = false;
  env.gtao.enabled = false;
  const sphere = renderer.uploadMesh(
    createSphereGeometry({ radius: 0.63, widthSegments: 64, heightSegments: 48 }),
  );
  const box = renderer.uploadMesh(createBoxGeometry());
  const texture = renderer.uploadTexture({
    id: 'quadrants',
    width: 2,
    height: 2,
    format: 'rgba8',
    minFilter: 'nearest',
    magFilter: 'nearest',
    generateMipmaps: false,
    data: new Uint8Array([
      40, 93, 240, 255, 255, 181, 29, 255, 28, 223, 113, 255, 245, 54, 58, 255,
    ]),
  });
  const packed = renderer.uploadTexture({
    id: 'orm',
    format: 'rgb8',
    width: 1,
    height: 1,
    generateMipmaps: false,
    data: new Uint8Array([213, 225, 233]),
  });
  const left = new Material({
    metallicRoughnessTexture: packed,
    occlusionTexture: packed,
    id: 'copper',
    baseColor: { r: 0.95, g: 0.32, b: 0.115, a: 1 },
    metallic: 0.94,
    roughness: 0.23,
  });
  const bevel = renderer.createNormalMapTexture('bevel', 128, 4);
  const center = new Material({ id: 'tiles', roughness: 0.65 });
  const right = new Material({
    id: 'ceramic',
    emissiveColor: { r: 0.01, g: 0.02, b: 0.06, a: 1 },
    emissiveTexture: texture,
    baseColor: { r: 0.033, g: 0.39, b: 0.59, a: 1 },
    roughness: 0.74,
  });
  const wall = new Material({
    id: 'wall',
    baseColor: { r: 0.17, g: 0.21, b: 0.28, a: 1 },
    roughness: 0.92,
    castShadow: false,
  });
  const motion = createMotion(renderer, box);
  const style = createStylizedMaterialParams({
    gradientMinY: -0.5,
    gradientMaxY: 0.5,
    gradientBottomColor: { r: 0.22, g: 0.32, b: 0.5, a: 1 },
    rimPower: 2,
    clearcoatRoughness: 0.34,
  });
  const parallax = setupParallax(renderer);
  const extraLightEnd = env.pointLights.length;
  const updateScatter = setupScatter(env);
  const props = [wall, motion.item.material, ...motion.batches.map((batch) => batch.material)];
  const updateDissolve = setupDissolve(env.postProcess, [
    center,
    motion.item.material,
    ...motion.batches.map((b) => b.material),
  ]);
  const items = [
    motion.item,
    {
      mesh: box,
      material: wall,
      castShadow: false,
      worldMatrix: new Matrix4()
        .makeTranslation(0, 0, -1.05)
        .multiply(new Matrix4().makeScale(8, 5, 0.1)),
    },
    { mesh: sphere, material: left, worldMatrix: new Matrix4().makeTranslation(-1.49, 0, 0) },
    {
      mesh: box,
      material: center,
      castShadow: true,
      worldMatrix: new Matrix4().compose(
        Vector3.ZERO,
        new Quaternion().fromAxisAngle(Vector3.UP, -0.32),
        new Vector3(1.12, 1.25, 0.83),
      ),
    },
    { mesh: sphere, material: right, worldMatrix: new Matrix4().makeTranslation(1.49, 0, 0) },
  ];
  const projectionItem = setupHologram(props.slice(1));
  const withProjection = [
    ...items,
    {
      mesh: sphere,
      material: projectionItem.material,
      worldMatrix: projectionItem.worldMatrix,
      castShadow: false,
    },
  ];
  const eye = new Vector3(0, 0, 5);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const near = 0.1,
    far = 30;
  return {
    draw(
      viewport: ViewportMetrics,
      textured: boolean,
      lit: boolean,
      polished: boolean,
      options: HologramSettings &
        DissolveSettings &
        ScatterSettings &
        ReliefSettings &
        ProbeOptions &
        MotionSettings & {
          gradient: boolean;
          rim: boolean;
          highlight: boolean;
          coat: boolean;
          propMaps: boolean;
          triplanar: boolean;
          relief: boolean;
          extra: boolean;
          points: boolean;
          spot: boolean;
          shadow: boolean;
          pcf: boolean;
          csm: boolean;
        },
    ) {
      parallax(props, options);
      probes(options);
      motion.update(options);
      const projected = projectionItem.update(options, lit);
      const casting = updateDissolve(options, lit);
      for (const item of items) if (item.material === center) item.castShadow = casting;
      if (!casting) {
        motion.item.castShadow = false;
        for (const batch of motion.batches) batch.castShadow = false;
      }
      style.gradientStrength = options.gradient ? 1 : 0;
      style.rimIntensity = options.rim ? 0.85 : 0;
      style.highlightIntensity = options.highlight ? 0.7 : 0;
      style.clearcoat = options.coat ? 1 : 0;
      style.triplanarScale = options.propMaps && options.triplanar ? 1.2 : 0;
      const scatter = updateScatter(options, lit);
      for (const m of props) {
        m.subsurface = scatter;
        m.stylized = lit ? style : null;
        m.baseColorTexture = lit && options.propMaps ? texture : null;
        m.normalTexture = lit && options.propMaps && options.relief ? bevel : null;
        m.metallicRoughnessTexture = m.occlusionTexture = lit && options.propMaps ? texture : null;
      }
      point.enabled = lit && options.points;
      for (let i = 1; i < extraLightEnd; i++) {
        const light = env.pointLights[i];
        if (light) light.enabled = lit && options.extra;
      }

      spot.enabled = lit && options.spot;
      env.shadows.enabled = lit && options.shadow;
      env.shadows.technique = options.csm ? 'csm' : 'single-map';
      env.shadows.pcfEnabled = options.pcf;
      center.normalTexture = options.relief ? bevel : null;
      center.baseColorTexture = textured ? texture : null;
      for (const item of items) item.material.shadingModel = lit ? 'pbr' : 'unlit';
      left.roughness = polished ? 0.23 : 0.84;
      right.roughness = polished ? 0.74 : 0.13;
      const aspect = viewport.physicalWidth / viewport.physicalHeight;
      const projection = new Matrix4().perspective(
        2 * Math.atan(1 / 3),
        aspect,
        near,
        far,
        backend.clipDepth,
      );
      const vp = new Matrix4().multiplyMatrices(projection, view);
      backend.resize(viewport.physicalWidth, viewport.physicalHeight);
      const stats = renderer.renderFrame(
        {
          viewMatrix: view,
          projectionMatrix: projection,
          viewProjectionMatrix: vp,
          frustum: new Frustum().setFromViewProjection(vp),
          worldPosition: eye,
          near,
          far,
        },
        viewport,
        projected ? withProjection : items,
        undefined,
        undefined,
        [],
        null,
        [],
        [],
        [],
        motion.batches,
      );
      const casters = casting ? 3 + Number(options.batchShadow) + Number(options.skinShadow) : 2;
      if (stats.instancedMeshCalls !== 1 || stats.instancedMeshInstances !== 11)
        throw new Error('实例批次提交异常');
      if (env.shadows.enabled && stats.shadowDrawCalls !== casters * (options.csm ? 3 : 1))
        throw new Error('阴影绘制次数异常');
      if (stats.opaqueCalls !== 6 || stats.transparentCalls !== Number(projected))
        throw new Error('网格提交数量异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}

export function meshSamples(ctx: CanvasRenderingContext2D, textured: boolean) {
  const { width, height } = ctx.canvas;
  const channels: number[] = [];
  function sample(x: number, y: number, dominant: number) {
    const pixel = ctx.getImageData(
      Math.floor(width / 2 + x * height),
      Math.floor(height * (0.5 + y)),
      1,
      1,
    ).data;
    const r = pixel[0] ?? 0,
      g = pixel[1] ?? 0,
      b = pixel[2] ?? 0;
    const max = Math.max(r, g, b);
    if (
      max < 70 ||
      (dominant >= 0 && pixel[dominant] !== max) ||
      (dominant === -1 && max - Math.min(r, g, b) > 35)
    ) {
      throw new Error(`材质采样异常 (${x}, ${y}) RGB ${r}, ${g}, ${b}`);
    }
    channels.push(r, g, b);
  }
  sample(-0.447, 0, 0);
  sample(0.447, 0, 2);
  sample(-0.12, -0.08, textured ? 1 : -1);
  sample(0.05, -0.08, textured ? 0 : -1);
  sample(-0.12, 0.08, textured ? 2 : -1);
  sample(0.05, 0.08, textured ? 0 : -1);
  for (const center of [-0.447, 0.447]) {
    for (const x of [-0.08, 0, 0.08]) for (const y of [-0.09, 0.09]) sample(center + x, y, -2);
  }
  return channels;
}
