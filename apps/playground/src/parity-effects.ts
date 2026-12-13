import type { ViewportMetrics } from '@ure/core';
import { createPlaneGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type MeshHandle,
  type IRenderBackend,
  type RenderSubmissionItem,
} from '@ure/renderer-core';

interface Settings {
  pool: boolean;
  waves: boolean;
  absorb: boolean;
  foam: boolean;
  portal: boolean;
  portalRim: boolean;
  portalWarp: boolean;
  shield: boolean;
  seam: boolean;
  heat: boolean;
  shock: boolean;
  phase: boolean;
  reduced: boolean;
}

export function createEffects(
  renderer: ForwardRenderer,
  backend: IRenderBackend,
  box: MeshHandle,
  orb: MeshHandle,
  tiles: Material,
  stone: Material,
) {
  const plane = renderer.uploadMesh(
    createPlaneGeometry({ id: 'effects-plane', width: 9, depth: 8 }),
  );
  const water = new Material({
    id: 'pool',
    transmission: 0.91,
    refractionStyle: 'water',
    ior: 1.42,
    refractionThickness: 1.35,
    roughness: 0.08,
    refractionWaveScale: 2.4,
    intersectionEdgeWidth: 0.48,
    baseColor: { r: 0.03, g: 0.36, b: 0.54, a: 1 },
    refractionTint: { r: 0.58, g: 0.89, b: 0.99, a: 1 },
  });
  const shell = new Material({
    id: 'bubble',
    transmission: 0.86,
    refractionStyle: 'shield',
    roughness: 0.07,
    refractionWaveScale: 2.2,
    intersectionEdgeWidth: 0.45,
    intersectionEdgeColor: { r: 0.16, g: 1, b: 0.8, a: 1 },
    fresnelRimColor: { r: 0.04, g: 0.6, b: 1, a: 1 },
  });
  const heat = new Material({
    id: 'heat',
    shadingModel: 'distortion',
    distortionMode: 'heatwave',
    distortionRingIntensity: 0,
    distortionStrength: 1.35,
    distortionNoiseScale: 2,
  });
  const shock = new Material({
    id: 'shock',
    shadingModel: 'distortion',
    distortionMode: 'shockwave',
    distortionRingIntensity: 2.2,
    distortionStrength: 1.5,
    distortionRingColor: { r: 1, g: 0.33, b: 0.05, a: 1 },
  });
  const ground = [
    {
      mesh: plane,
      material: tiles,
      worldMatrix: new Matrix4().compose(
        new Vector3(0, -0.66, 0),
        new Quaternion().fromAxisAngle(Vector3.RIGHT, -0.21),
        new Vector3(1, 1, 1),
      ),
    },
    {
      mesh: box,
      material: tiles,
      worldMatrix: new Matrix4()
        .makeTranslation(0, 0, -3.2)
        .multiply(new Matrix4().makeScale(10, 7, 0.1)),
    },
    {
      mesh: box,
      material: stone,
      worldMatrix: new Matrix4()
        .makeTranslation(-1.24, -0.22, 0.36)
        .multiply(new Matrix4().makeScale(0.66, 1.8, 0.72)),
    },
    {
      mesh: box,
      material: stone,
      worldMatrix: new Matrix4()
        .makeTranslation(1.42, 0, 1.38)
        .multiply(new Matrix4().makeScale(0.25, 2.4, 0.35)),
    },
  ];
  const pool = {
    mesh: plane,
    material: water,
    worldMatrix: new Matrix4().makeTranslation(0, -0.22, 0),
  };
  const shield = {
    mesh: orb,
    material: shell,
    worldMatrix: new Matrix4().makeTranslation(-1.2, 0.34, 0),
  };
  // Vertical disc with the ArcanePortalRecipe defaults.
  const portal = {
    mesh: plane,
    material: new Material({
      id: 'portal',
      transmission: 0.98,
      ior: 1.38,
      refractionStyle: 'portal',
      chromaticDispersion: 0.55,
      refractionTint: { r: 0.24, g: 0.14, b: 0.72, a: 1 },
      fresnelRimColor: { r: 0.35, g: 0.88, b: 1, a: 1 },
      refractionDepthPrePass: false,
      doubleSided: true,
      castShadow: false,
    }),
    worldMatrix: new Matrix4().compose(
      new Vector3(0.42, 0.58, 0.3),
      new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI / 2),
      new Vector3(2.7 / 9, 1, 2.7 / 8),
    ),
  };
  const plume = {
    mesh: orb,
    material: heat,
    worldMatrix: new Matrix4().makeTranslation(0.65, 0.67, -0.2),
  };
  const crest = {
    mesh: orb,
    material: shock,
    worldMatrix: new Matrix4().makeTranslation(1.67, 0.55, 0.1),
  };
  const eye = new Vector3(0, 2.65, 5.45);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const items: RenderSubmissionItem[] = [];
  return (viewport: ViewportMetrics, o: Settings) => {
    const { physicalWidth: w, physicalHeight: h } = viewport;
    const proj = new Matrix4().perspective(0.72, w / h, 0.1, 30, backend.clipDepth);
    const vp = new Matrix4().multiplyMatrices(proj, view);
    renderer.environment.refraction.quality = o.reduced ? 'half' : 'full';
    water.refractionPhase = shell.refractionPhase = heat.distortionPhase = o.phase ? 1.45 : 0.25;
    water.refractionWaveStrength = o.waves ? 0.82 : 0;
    water.depthAbsorption = o.absorb ? 0.84 : 0;
    water.intersectionEdgeIntensity = o.foam ? 1.6 : 0;
    shell.intersectionEdgeIntensity = o.seam ? 2.3 : 0;
    items.length = 0;
    for (const solid of ground) items.push(solid);
    if (o.portal) {
      portal.material.refractionPhase = water.refractionPhase;
      portal.material.fresnelRimIntensity = o.portalRim ? 0 : 2.8;
      portal.material.refractionThickness = o.portalWarp ? 4 : 0.85;
      items.push(portal);
    }
    if (o.pool) items.push(pool);
    if (o.shield) items.push(shield);
    if (o.heat) items.push(plume);
    if (o.shock) items.push(crest);
    backend.resize(w, h);
    const stats = renderer.renderFrame(
      {
        viewMatrix: view,
        projectionMatrix: proj,
        viewProjectionMatrix: vp,
        worldPosition: eye,
        frustum: new Frustum().setFromViewProjection(vp),
        near: 0.1,
        far: 30,
      },
      viewport,
      items,
    );
    if (
      stats.distortionCalls !== Number(o.heat) + Number(o.shock) ||
      stats.refractionCalls !== Number(o.portal) + Number(o.pool) + Number(o.shield) ||
      stats.framebufferCopies !== Number(o.portal || o.pool || o.shield)
    )
      throw new Error('水面、传送门、护盾或扭曲提交异常');
  };
}
