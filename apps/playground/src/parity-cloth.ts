import type { ViewportMetrics } from '@ure/core';
import { ClothSimulator, WindField } from '@ure/dynamics';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { ForwardRenderer, type IRenderBackend, Material } from '@ure/renderer-core';

/** Fixed simulation ticks keep both canvases in sync across redraws and resizes. */
export function createClothScene(backend: IRenderBackend) {
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.postProcess.enabled = env.sky.enabled = env.ssr.enabled = env.gtao.enabled = false;
  Object.assign(env.sun.direction, { x: 0.6, y: 0.45, z: 0.85 });
  env.shadows.enabled = true;
  env.shadows.resolution = 1024;
  env.shadows.orthoExtent = 4;
  env.shadows.cascadeCount = 3;
  env.shadows.csmMaxDistance = 10;
  env.shadows.cascadeLambda = 0.12;

  const cloth = new ClothSimulator({
    id: 'parity-banner',
    origin: { x: -1.2, y: 1.14, z: 0 },
    width: 2.4,
    height: 1.95,
    cols: 16,
    rows: 13,
    windDrag: 2.5,
    pinPreset: 'top-edge',
  });
  const banner = {
    mesh: renderer.uploadMesh(cloth.mesh, true),
    material: new Material({
      id: 'saffron',
      baseColor: { r: 0.93, g: 0.25, b: 0.03, a: 1 },
      doubleSided: true,
      roughness: 0.72,
    }),
    worldMatrix: new Matrix4(),
    castShadow: true,
  };
  const wall = {
    mesh: renderer.uploadMesh(createBoxGeometry()),
    material: new Material({
      id: 'slate',
      baseColor: { r: 0.16, g: 0.26, b: 0.36, a: 1 },
      roughness: 0.9,
    }),
    worldMatrix: new Matrix4()
      .makeTranslation(0, 0, -1.05)
      .multiply(new Matrix4().makeScale(9, 6, 0.1)),
    castShadow: false,
  };
  const items = [banner, wall];
  const wind = new WindField({ direction: { x: 0.6, y: 0, z: 1 }, speed: 9 });
  const rest = cloth.vertexData.slice();
  function advance(ticks: number) {
    for (let i = 0; i < ticks; i++) {
      wind.update(1 / 60);
      cloth.step(1 / 60, wind);
    }
    return cloth.vertexData.slice();
  }
  const breeze = advance(14);
  const gust = advance(25);
  const eye = new Vector3(0, 0, 5);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const projection = new Matrix4();
  const vp = new Matrix4();
  const camera = {
    near: 0.1,
    far: 30,
    viewMatrix: view,
    projectionMatrix: projection,
    viewProjectionMatrix: vp,
    frustum: new Frustum(),
    worldPosition: eye,
  };
  return {
    draw(viewport: ViewportMetrics, windOn: boolean, later: boolean, cast: boolean, csm: boolean) {
      const { physicalWidth: w, physicalHeight: h } = viewport;
      backend.resize(w, h);
      projection.perspective(
        2 * Math.atan(1 / 3),
        w / h,
        camera.near,
        camera.far,
        backend.clipDepth,
      );
      vp.multiplyMatrices(projection, view);
      camera.frustum.setFromViewProjection(vp);
      env.shadows.technique = csm ? 'csm' : 'single-map';
      banner.castShadow = cast;
      cloth.vertexData.set(windOn ? (later ? gust : breeze) : rest);
      if (!renderer.updateMeshVertices(banner.mesh.id, 0, cloth.vertexData))
        throw new Error('布料顶点更新不可用');
      const stats = renderer.renderFrame(camera, viewport, items);
      if (stats.opaqueCalls !== 2 || stats.shadowDrawCalls !== (cast ? (csm ? 3 : 1) : 0))
        throw new Error('布料或投影提交异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}
