import type { ViewportMetrics } from '@ure/core';
import { createDynamicTreeGeometry } from '@ure/dynamics';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  createFoliageWindParams,
  createSubsurfaceParams,
  ForwardRenderer,
  type IRenderBackend,
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
} from '@ure/renderer-core';

export function createTreeScene(backend: IRenderBackend) {
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.postProcess.enabled = env.sky.enabled = env.ssr.enabled = env.gtao.enabled = false;
  Object.assign(env.sun.direction, { x: 0.42, y: 0.55, z: 0.85 });
  Object.assign(env.shadows, {
    enabled: true,
    resolution: 1024,
    orthoExtent: 7,
    cascadeCount: 3,
    csmMaxDistance: 16,
  });
  Object.assign(env.sky, { cloudShadowStrength: 0.88, cloudCoverage: 0.7, cloudSpeed: 0.7 });
  const empty: never[] = [];
  const { wind } = env;
  wind.speed = 6.5;
  const west = { x: -4.2, y: 0.4, z: 0, radius: 3.8, strength: 5, progress: 0.35 };
  const east = { x: 2.1, y: 0.6, z: 0, radius: 3.5, strength: 4, progress: 0.5 };
  const height = 3.2;
  const oak = createDynamicTreeGeometry({ id: 'oak', height, seed: 101 });
  const pine = createDynamicTreeGeometry({ id: 'pine', height, seed: 404, archetype: 'pine' });
  function bark(id: string, phaseOffset: number) {
    return new Material({
      id,
      baseColor: { r: 0.34, g: 0.23, b: 0.15, a: 1 },
      roughness: 0.88,
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.36,
        branchStrength: 0.18,
        flutterStrength: 0.02,
        treeHeight: height,
        phaseOffset,
      }),
    });
  }
  function leaves(id: string, phaseOffset: number) {
    return new Material({
      id,
      baseColor: { r: 0.12, g: 0.36, b: 0.22, a: 1 },
      roughness: 0.56,
      subsurface: createSubsurfaceParams({
        strength: 1.35,
        color: { r: 0.38, g: 0.8, b: 0.34, a: 1 },
        power: 2.9,
        distortion: 0.48,
      }),
      foliageWind: createFoliageWindParams({
        trunkStrength: 0.36,
        branchStrength: 0.32,
        flutterStrength: 0.18,
        treeHeight: height,
        phaseOffset,
      }),
    });
  }
  const worldMatrix = new Matrix4().makeTranslation(-3.2, -1.65, 0);
  const trunk = {
    mesh: renderer.uploadMesh(oak.trunkMesh),
    material: bark('oak-bark', 0.7),
    worldMatrix,
    castShadow: true,
  };
  const crown = {
    mesh: renderer.uploadMesh(oak.canopyMesh),
    material: leaves('oak-leaves', 0.7),
    worldMatrix,
    castShadow: true,
  };
  const backdrop = {
    mesh: renderer.uploadMesh(createBoxGeometry()),
    material: new Material({ id: 'backdrop', baseColor: { r: 0.62, g: 0.68, b: 0.78, a: 1 } }),
    worldMatrix: new Matrix4()
      .makeTranslation(0, 0, -2.1)
      .multiply(new Matrix4().makeScale(24, 14, 0.2)),
    castShadow: false,
  };
  const items = [backdrop, trunk, crown];
  const instanceData = new Float32Array(2 * MESH_INSTANCE_FLOATS);
  packMeshInstanceTRS(instanceData, 0, { x: 0, y: -1.65, z: 0 }, 0.3, 1, 1, 1);
  packMeshInstanceTRS(instanceData, 1, { x: 3, y: -1.65, z: 0 }, -0.4, 0.95, 0.85, 1);
  const shared = { instanceData, instanceCount: 2, version: 1, castShadow: true };
  const stems = {
    ...shared,
    id: 'pine-bark',
    mesh: renderer.uploadMesh(pine.trunkMesh),
    material: bark('pine-bark', 4.5),
  };
  const needles = {
    ...shared,
    id: 'pine-leaves',
    mesh: renderer.uploadMesh(pine.canopyMesh),
    material: leaves('pine-leaves', 4.5),
  };
  const batches = [stems, needles];
  const stemWind = stems.material.foliageWind;
  const needleWind = needles.material.foliageWind;
  const eye = new Vector3(0, 0, 8);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const projection = new Matrix4(),
    vp = new Matrix4();
  const camera = {
    near: 0.1,
    far: 20,
    viewMatrix: view,
    projectionMatrix: projection,
    viewProjectionMatrix: vp,
    frustum: new Frustum(),
    worldPosition: eye,
  };
  return {
    draw(
      viewport: ViewportMetrics,
      enabled: boolean,
      later: boolean,
      pulse: boolean,
      pair: boolean,
      still: boolean,
      cast: boolean,
      csm: boolean,
      clouds: boolean,
      drift: boolean,
    ) {
      const { physicalWidth: w, physicalHeight: h } = viewport;
      backend.resize(w, h);
      const half = Math.max(3.4, (5.6 * h) / w);
      projection.orthographic(
        (-half * w) / h,
        (half * w) / h,
        -half,
        half,
        camera.near,
        camera.far,
        backend.clipDepth,
      );
      vp.multiplyMatrices(projection, view);
      camera.frustum.setFromViewProjection(vp);
      env.sky.cloudsEnabled = clouds;
      env.sky.cloudTime = drift ? 17 : 9;
      wind.enabled = enabled;
      wind.time = later ? 1.65 : 0.2;
      wind.impulses.length = 0;
      if (pulse) wind.impulses.push(west);
      if (pair) wind.impulses.push(east);
      stems.material.foliageWind = still ? null : stemWind;
      needles.material.foliageWind = still ? null : needleWind;
      env.shadows.technique = csm ? 'csm' : 'single-map';
      trunk.castShadow = crown.castShadow = stems.castShadow = needles.castShadow = cast;
      const stats = renderer.renderFrame(
        camera,
        viewport,
        items,
        undefined,
        undefined,
        empty,
        null,
        empty,
        empty,
        empty,
        batches,
      );
      if (
        stats.instancedMeshInstances !== 4 ||
        stats.opaqueCalls !== 5 ||
        stats.shadowDrawCalls !== (cast ? (csm ? 12 : 4) : 0)
      )
        throw new Error('树木或投影提交异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}
