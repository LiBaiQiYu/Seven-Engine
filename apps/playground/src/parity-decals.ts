import type { ViewportMetrics } from '@ure/core';
import { Frustum, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  createLocalFogVolume,
  type ForwardRenderer,
  type MeshHandle,
  type IRenderBackend,
  type DecalDesc,
  type DecalPattern,
  type TextureHandle,
} from '@ure/renderer-core';

interface Settings {
  contact: boolean;
  stampAo: boolean;
  fog: boolean;
  fogOnly: boolean;
  localMist: boolean;
  analytic: boolean;
  fogShadow: boolean;
  fogCsm: boolean;
  surface: boolean;
  hiz: boolean;
  wet: boolean;
  smooth: boolean;
  stampTexture: boolean;
  marks: boolean;
  indicators: boolean;
  stepBlock: boolean;
  decalTime: boolean;
  decalFade: boolean;
  decalOrtho: boolean;
}
const patterns: readonly DecalPattern[] = [
  'texture',
  'rune-circle',
  'scorch',
  'crack',
  'puddle',
  'impact-ring',
  'frost',
  'move-click',
  'target-ring',
  'skillshot-line',
];

export function createDecals(
  renderer: ForwardRenderer,
  backend: IRenderBackend,
  mesh: MeshHandle,
  checker: TextureHandle,
) {
  const slate = new Material({
    id: 'slate',
    roughness: 0.75,
    baseColor: { r: 0.15, g: 0.22, b: 0.29, a: 1 },
  });
  function block(x: number, y: number, z: number, w: number, h: number, d: number) {
    return {
      mesh,
      material: slate,
      worldMatrix: new Matrix4()
        .makeTranslation(x, y, z)
        .multiply(new Matrix4().makeScale(w, h, d)),
    };
  }
  const ground = [block(0, -0.2, 0, 14, 0.4, 9)];
  const stepped = [
    ...ground,
    block(-1.6, 0.12, -1.52, 4.2, 0.24, 1.1),
    block(1.83, 0.8, 0.94, 0.34, 1.6, 0.34),
  ];
  // A broad caster in the local mist keeps cascade changes visible at small viewports.
  const fogCasters = [...stepped, block(-1.5, 1.5, -1, 1.2, 3, 0.8)];
  const eye = new Vector3(0, 7.6, 4.2);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const cyan = { r: 0.08, g: 0.84, b: 1, a: 0.16 },
    amber = { r: 1, g: 0.38, b: 0.045, a: 1 };
  const dark = { r: 0.025, g: 0.018, b: 0.014, a: 1 };
  const mist = [
    createLocalFogVolume(new Vector3(-1.5, 1, -1), new Vector3(1.9, 1.4, 1.7), {
      densityMultiplier: 8,
      tint: { r: 0.3, g: 0.55, b: 1, a: 1 },
    }),
    createLocalFogVolume(new Vector3(1.9, 1.2, 1), new Vector3(1.25, 1.8, 1.35), {
      shape: 'sphere',
      densityMultiplier: 9,
      tint: { r: 1, g: 0.36, b: 0.12, a: 1 },
    }),
  ];
  return (viewport: ViewportMetrics, o: Settings) => {
    const aspect = viewport.physicalWidth / viewport.physicalHeight;
    const half = Math.max(3.25, 5.4 / aspect);
    const projection = o.decalOrtho
      ? new Matrix4().orthographic(
          -half * aspect,
          half * aspect,
          -half,
          half,
          0.25,
          32,
          backend.clipDepth,
        )
      : new Matrix4().perspective(2 * Math.atan(half / 7.5), aspect, 0.25, 32, backend.clipDepth);
    const vp = new Matrix4().multiplyMatrices(projection, view);
    const decals: DecalDesc[] = [];
    for (const [index, pattern] of patterns.entries()) {
      if (!(index === 0 ? o.stampTexture : index < 7 ? o.marks : o.indicators)) continue;
      const fire = index === 1 || index === 2 || index === 5;
      const color =
        index === 0
          ? { r: 1, g: 1, b: 1, a: 1 }
          : index >= 2 && index <= 4
            ? dark
            : fire
              ? amber
              : cyan;
      decals.push({
        id: pattern,
        wetnessBoost: o.wet && index === 4 ? 0.9 : 0,
        roughnessOverride: o.smooth && index === 2 ? 0.12 : -1,
        pattern,
        position: new Vector3(((index % 5) - 2) * 2, 0.05, index < 5 ? -1.15 : 1.15),
        size: new Vector3(1.94, 1.25, 2.05),
        rotation:
          pattern === 'skillshot-line'
            ? new Quaternion().fromAxisAngle(Vector3.UP, -0.35)
            : undefined,
        color,
        emissiveColor: fire ? amber : cyan,
        emissiveIntensity: index === 0 || index === 4 ? 0 : index === 3 ? 0.4 : 1.65,
        albedoTexture: index === 0 ? checker : null,
        phase: o.decalTime ? 0.67 : 0.18,
        lifetime: 4,
        age: o.decalFade ? 3.8 : 1,
      });
    }
    backend.resize(viewport.physicalWidth, viewport.physicalHeight);
    const ssr = renderer.environment.ssr;
    ssr.enabled = o.surface || o.hiz;
    ssr.debugView = o.hiz ? 'hiz-depth' : o.surface ? 'normals-roughness' : 'final';
    const { gtao, shadows, volumetricFog: fog } = renderer.environment;
    const oldShadow = { ...shadows };
    shadows.enabled = o.fogShadow;
    shadows.technique = o.fogCsm ? 'csm' : 'single-map';
    shadows.orthoExtent = 9;
    shadows.contactShadowsEnabled = o.contact;
    shadows.contactShadowIntensity = 0.95;
    shadows.contactShadowLength = 0.72;
    gtao.enabled = o.stampAo;
    fog.enabled = o.fog;
    fog.density = 0.038;
    fog.sunScattering = 3;
    fog.maxDistance = 12;
    fog.steps = o.analytic ? 0 : 16;
    fog.debugView = o.fogOnly ? 'volumetric-only' : 'final';
    if (o.localMist) fog.volumes.push(...mist);
    const stats = renderer.renderFrame(
      {
        viewMatrix: view,
        projectionMatrix: projection,
        viewProjectionMatrix: vp,
        near: 0.25,
        far: 32,
        worldPosition: eye,
        frustum: new Frustum().setFromViewProjection(vp),
      },
      viewport,
      o.stepBlock ? (o.fog ? fogCasters : stepped) : ground,
      undefined,
      undefined,
      [],
      null,
      decals,
    );
    fog.volumes.length = 0;
    fog.enabled = gtao.enabled = false;
    Object.assign(shadows, oldShadow);
    ssr.enabled = false;
    ssr.debugView = 'final';
    if (stats.decalCalls !== decals.length || stats.framebufferCopies !== Number(decals.length > 0))
      throw new Error('贴花提交或深度抓帧次数异常');
  };
}
