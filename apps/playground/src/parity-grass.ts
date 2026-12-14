import type { ViewportMetrics } from '@ure/core';
import { createGrassBladeGeometry, scatterGrassField } from '@ure/dynamics';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { ForwardRenderer, Material, type IRenderBackend } from '@ure/renderer-core';
import { installOverlay } from './parity-overlay';
import { setupProbes } from './parity-probes';

export function createGrassScene(backend: IRenderBackend, checked: (name: string) => boolean) {
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  const { wind, sky, shadows } = env;
  sky.enabled = env.gtao.enabled = env.taa.enabled = false;
  Object.assign(env.sun.direction, { x: 0.52, y: 0.72, z: -0.58 });
  Object.assign(shadows, { resolution: 1024, orthoExtent: 6, cascadeCount: 3, csmMaxDistance: 16 });
  Object.assign(sky, {
    cloudCoverage: 0.72,
    cloudShadowStrength: 0.95,

    cloudSpeed: 0.7,
  });
  const probes = setupProbes(env.gi);
  installOverlay(renderer);
  const field = scatterGrassField({
    count: 3200,
    minX: -4,
    maxX: 4,
    minZ: -3,
    maxZ: 3,
    minHeight: 0.5,
    maxHeight: 1.1,
    minWidth: 0.09,
    maxWidth: 0.16,
    seed: 41805,
    getHeightAt: () => 0,
  });
  const spheres = [
    { x: 1.5, y: 0.1, z: 1, radius: 1.5 },
    { x: -1.6, y: 0.2, z: -1, radius: 1.25 },
  ];
  const pulse = { x: -1, y: 0, z: 1, radius: 3, strength: 6, progress: 0.38 };
  const batch = {
    id: 'meadow',
    bladeMesh: renderer.uploadMesh(createGrassBladeGeometry('blade')),
    instanceData: field.instanceData,
    instanceCount: field.instanceCount,
    instanceVersion: 1,
    baseColor: { r: 0.06, g: 0.2, b: 0.06, a: 1 },
    tipColor: { r: 0.42, g: 0.76, b: 0.18, a: 1 },
    interactors: spheres,
    subsurfaceStrength: 1.55,
  };
  const batches = [batch];
  const post = {
    mesh: renderer.uploadMesh(createBoxGeometry()),
    material: new Material({
      id: 'stone',
      shadingModel: 'unlit',
      baseColor: { r: 0.4, g: 0.32, b: 0.18, a: 1 },
    }),
    worldMatrix: new Matrix4()
      .makeTranslation(0, 1, -1)
      .multiply(new Matrix4().makeScale(0.9, 2, 0.9)),
    castShadow: true,
  };
  const items = [post];
  const eye = new Vector3(0, 5, 7);
  const camera = {
    near: 0.1,
    far: 20,
    worldPosition: eye,
    viewMatrix: new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP),
    projectionMatrix: new Matrix4(),
    viewProjectionMatrix: new Matrix4(),
    frustum: new Frustum(),
  };
  const empty: never[] = [];
  const options = { probes: false, rebake: false, swapProbes: false, skyOcclusion: false };
  return {
    draw(viewport: ViewportMetrics) {
      const { physicalWidth: w, physicalHeight: h } = viewport;
      backend.resize(w, h);
      const half = Math.max(3.1, (4.7 * h) / w);
      camera.projectionMatrix.orthographic(
        (-half * w) / h,
        (half * w) / h,
        -half,
        half,
        camera.near,
        camera.far,
        backend.clipDepth,
      );
      camera.viewProjectionMatrix.multiplyMatrices(camera.projectionMatrix, camera.viewMatrix);
      camera.frustum.setFromViewProjection(camera.viewProjectionMatrix);
      wind.enabled = checked('Wind');
      wind.speed = 7;
      wind.time = checked('Time') ? 2.5 : 0.4;
      wind.impulses.length = 0;
      if (checked('Pulse')) wind.impulses.push(pulse);
      batch.interactors = checked('Step') ? spheres : empty;
      batch.subsurfaceStrength = checked('Sss') ? 1.55 : 0;
      shadows.enabled = checked('Shadow');
      shadows.technique = checked('Csm') ? 'csm' : 'single-map';
      sky.cloudTime = checked('Drift') ? 17 : 9;
      sky.cloudsEnabled = checked('Cloud');
      options.probes = checked('Gi');
      probes(options);
      env.worldOverlay.enabled = checked('Mask');
      env.postProcess.enabled = env.ssr.enabled = checked('Surface');
      env.ssr.debugView = env.ssr.enabled ? 'normals-roughness' : 'final';
      const stats = renderer.renderFrame(
        camera,
        viewport,
        items,
        undefined,
        undefined,
        empty,
        null,
        empty,
        batches,
      );
      if (stats.grassCalls !== 1 || stats.grassBlades !== field.instanceCount)
        throw new Error('草地实例提交异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}
