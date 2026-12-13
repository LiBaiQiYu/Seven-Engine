import type { ViewportMetrics } from '@ure/core';
import { Vector3, Matrix4, Frustum } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type IRenderBackend,
} from '@ure/renderer-core';

export function createReflections(
  renderer: ForwardRenderer,
  backend: IRenderBackend,
  mesh: MeshHandle,
) {
  const floor = new Material({
    id: 'mirror',
    metallic: 0.84,
    roughness: 0.05,
    baseColor: { r: 0.13, g: 0.18, b: 0.23, a: 1 },
  });
  const items = [
    {
      mesh,
      material: floor,
      worldMatrix: new Matrix4()
        .makeTranslation(0, -0.2, 0)
        .multiply(new Matrix4().makeScale(24, 0.4, 18)),
    },
  ];
  for (let x = -2; x <= 2; x++) {
    const h = x % 2 ? 1.7 : 2.6;
    items.push({
      mesh,
      material: new Material({
        id: 'pillar' + x,
        roughness: 0.86,
        emissiveColor:
          x % 2 ? { r: 0.03, g: 0.55, b: 1.4, a: 1 } : { r: 1.35, g: 0.18, b: 0.02, a: 1 },
      }),
      worldMatrix: new Matrix4()
        .makeTranslation(x * 1.8, h / 2, -1.1)
        .multiply(new Matrix4().makeScale(1.05, h, 1.2)),
    });
  }
  const eye = new Vector3(0, 3.2, 7);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  return (
    viewport: ViewportMetrics,
    enabled: boolean,
    only: boolean,
    hiz: boolean,
    half: boolean,
    gloss: boolean,
    shift: boolean,
    rain: boolean,
    patchy: boolean,
  ) => {
    eye.x = shift ? 0.6 : 0;
    view.lookAt(eye, Vector3.ZERO, Vector3.UP);
    const aspect = viewport.physicalWidth / viewport.physicalHeight;
    const projection = new Matrix4().perspective(0.98, aspect, 0.25, 40, backend.clipDepth);
    const vp = new Matrix4().multiplyMatrices(projection, view);
    const ssr = renderer.environment.ssr;
    const saved = { ...ssr };
    floor.roughness = rain ? 0.86 : gloss ? 0.24 : 0.05;
    floor.metallic = rain ? 0.04 : 0.84;
    floor.wetness = rain ? 0.94 : 0;
    floor.wetPuddleScale = patchy ? 0.44 : 0;
    floor.ssrIntensity = rain ? 1.5 : 1;
    ssr.enabled = enabled;
    ssr.debugView = only ? 'ssr-only' : 'final';
    ssr.hiZEnabled = hiz;
    ssr.halfResolution = half;
    ssr.thickness = 0.45;
    ssr.maxDistance = 38;
    ssr.blurRadius = 6.8;
    ssr.temporalBlend = 0.84;
    backend.resize(viewport.physicalWidth, viewport.physicalHeight);
    try {
      renderer.renderFrame(
        {
          viewMatrix: view,
          projectionMatrix: projection,
          viewProjectionMatrix: vp,
          near: 0.25,
          far: 40,
          worldPosition: eye,
          frustum: new Frustum().setFromViewProjection(vp),
        },
        viewport,
        items,
      );
    } finally {
      Object.assign(ssr, saved);
    }
  };
}
