import { setupProbes, type ProbeOptions } from './parity-probes';
import { installOverlay } from './parity-overlay';
import type { ViewportMetrics } from '@ure/core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { Heightmap, buildTerrainChunkMesh } from '@ure/terrain';
import {
  createColorGradingLutDesc,
  createDefaultEnvironment,
  createTerrainAtlasTextures,
  ForwardRenderer,
  Material,
  type IRenderBackend,
} from '@ure/renderer-core';

function ridge() {
  const heights = new Float32Array(65 * 65);
  for (let z = 0; z <= 64; z++)
    for (let x = 0; x <= 64; x++) {
      const edge = 26 + 4 * Math.sin(x * 0.18);
      heights[z * 65 + x] =
        0.63 * Math.tanh((edge - z) / 1.8) + 0.06 * Math.sin(x * 0.35 + z * 0.14);
    }
  return buildTerrainChunkMesh(
    new Heightmap({ widthSamples: 65, depthSamples: 65, worldWidth: 8, worldDepth: 6, heights }),
    {
      id: 'ridge',
      startCellX: 0,
      startCellZ: 0,
      cellsX: 64,
      cellsZ: 64,
      lod: 0,
      stitchMask: 0,
    },
  );
}

export function createTerrainScene(backend: IRenderBackend) {
  const defaults = createDefaultEnvironment();
  const renderer = new ForwardRenderer(backend, {
    ...defaults,
    sun: { ...defaults.sun, direction: { x: 0.32, y: 0.21, z: -1 } },
  });
  const env = renderer.environment;
  const probes = setupProbes(env.gi);
  const output = { ...env.postProcess };
  installOverlay(renderer);
  const warm = renderer.uploadTexture(createColorGradingLutDesc('warm', 'warm-filmic'));
  const cool = renderer.uploadTexture(createColorGradingLutDesc('cool', 'arcane-cool'));
  const diffuse = env.ambient.intensity,
    specular = env.ambient.iblIntensity;
  env.sky.enabled =
    env.shadows.enabled =
    env.ssr.enabled =
    env.gtao.enabled =
    env.postProcess.enabled =
      false;
  const atlas = createTerrainAtlasTextures('ridge', undefined, 64);
  const upload = (desc: typeof atlas.albedoAtlas) =>
    renderer.uploadTexture({ ...desc, generateMipmaps: false, minFilter: 'linear' });
  const color = renderer.uploadTexture(atlas.albedoAtlas),
    detail = renderer.uploadTexture(atlas.normalHeightAtlas);
  const flatColor = upload({ ...atlas.albedoAtlas, id: 'flat-color' }),
    flatDetail = upload({ ...atlas.normalHeightAtlas, id: 'flat-detail' });
  const weightMap = renderer.uploadTexture({
    id: 'ridge-weight',
    width: 4,
    height: 2,
    format: 'rgba8',
    generateMipmaps: false,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    data: new Uint8Array([
      255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255,
      0, 0, 0, 0, 255,
    ]),
  });
  const tint = renderer.uploadTexture({
    id: 'ridge-tint',
    width: 2,
    height: 1,
    format: 'rgba8',
    generateMipmaps: false,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    data: new Uint8Array([155, 136, 106, 255, 106, 135, 166, 255]),
  });
  const material = new Material({
    id: 'ridge',
    roughness: 0.72,
    terrainSplat: {
      biomeTintStrength: 0.85,
      weightMap,
      albedoAtlas: color,
      normalHeightAtlas: detail,
      layerTileScales: [4, 4, 3, 4],
      triplanarScale: 0.65,
    },
  });
  const items = [{ mesh: renderer.uploadMesh(ridge()), material, worldMatrix: new Matrix4() }];
  const lowEye = new Vector3(0, 1.65, 5.5),
    lowView = new Matrix4().lookAt(lowEye, new Vector3(0, 1.4, 0), Vector3.UP);
  const eye = new Vector3(0, 3.5, 5.5);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  return {
    draw(
      viewport: ViewportMetrics,
      {
        fogMask,
        contrast,
        cliffs,
        normals,
        pom,
        biome,
        mips,
        horizon,
        sky,
        clouds,
        ambient,
      }: {
        fogMask: boolean;
        contrast: boolean;
        cliffs: boolean;
        normals: boolean;
        pom: boolean;
        biome: boolean;
        mips: boolean;
        horizon: boolean;
        sky: boolean;
        clouds: boolean;
        ambient: boolean;
      },
      effects: ProbeOptions & {
        dof: boolean;
        farFocus: boolean;
        dofOrtho: boolean;
        taa: boolean;
        cas: boolean;
        motion: boolean;
        pan: boolean;
        ao: boolean;
        aoOnly: boolean;
        multibounce: boolean;
        terrainSurface: boolean;
        aoRadius: boolean;
        enabled: boolean;
        bloom: boolean;
        fxaa: boolean;
        grade: boolean;
        lens: boolean;
        reinhard: boolean;
      },
    ) {
      material.baseColorTexture = biome ? tint : null;
      const t = material.terrainSplat;
      if (!t) throw new Error('Missing terrain material');
      probes(effects);
      const post = env.postProcess;
      post.enabled = effects.enabled;
      post.dofEnabled = post.enabled && effects.dof;
      post.dofFocusDistance = effects.farFocus ? 8 : 4.5;
      post.dofFocusRange = 1.5;
      post.dofMaxBlur = 7.5;
      env.taa.enabled = post.enabled && effects.taa;
      env.taa.sharpenStrength = effects.cas ? 0.85 : 0;
      env.taa.debugView = effects.motion ? 'motion-vectors' : 'final';
      const offset = env.taa.enabled && effects.pan ? 0.045 : 0;
      const position = horizon ? lowEye : eye;
      const activeView = horizon ? lowView : view;
      position.x = offset;
      activeView.elements[12] = -offset;
      env.ssr.enabled = post.enabled && effects.terrainSurface;
      env.ssr.debugView = env.ssr.enabled ? 'normals-roughness' : 'final';
      env.gtao.enabled = post.enabled && effects.ao && !effects.terrainSurface;
      env.gtao.radius = effects.aoRadius ? 1.35 : 0.35;
      env.gtao.intensity = 1.25;
      env.gtao.multiBounce = effects.multibounce;
      env.gtao.debugView = effects.aoOnly ? 'ao-only' : 'final';
      const raw = env.gtao.enabled && effects.aoOnly;
      post.gamma = raw ? 1 : output.gamma;
      post.exposure = raw ? 1 : output.exposure;
      post.contrast = raw ? 1 : output.contrast;
      post.vignette = raw ? 0 : output.vignette;
      post.bloomEnabled = !raw && effects.bloom;
      post.bloomThreshold = 0.8;
      post.fxaaEnabled = effects.fxaa;
      post.toneMapping = raw ? 'none' : effects.reinhard ? 'reinhard' : 'aces';
      post.lutTextureA = !raw && effects.grade ? warm : null;
      post.lutTextureB = !raw && effects.grade ? cool : null;
      post.lutBlend = 0.68;
      post.temperature = !raw && effects.grade ? -0.35 : 0;
      post.tint = !raw && effects.grade ? 0.22 : 0;
      post.chromaticAberration = !raw && effects.lens ? 0.8 : 0;
      post.filmGrain = !raw && effects.lens ? 0.035 : 0;
      env.worldOverlay.enabled = fogMask;
      env.sky.enabled = sky;
      env.sky.cloudsEnabled = clouds;
      env.sky.cloudTime = 2.5;
      env.ambient.intensity = ambient ? diffuse : 0;
      env.ambient.iblIntensity = ambient ? specular : 0;
      t.albedoAtlas = mips ? color : flatColor;
      t.normalHeightAtlas = mips ? detail : flatDetail;
      t.heightBlendContrast = contrast ? 0.12 : 0.6;
      t.cliffSlopeRange = cliffs ? [0.68, 0.88] : [0.1, 0.12];
      t.layerNormalScales = normals ? [0.85, 1, 1.45, 1.35] : [0, 0, 0, 0];
      t.pomScale = pom ? 0.065 : 0;
      const { physicalWidth: w, physicalHeight: h } = viewport;
      const halfWidth = (2.1 * w) / h;
      const projection =
        post.dofEnabled && effects.dofOrtho
          ? new Matrix4().orthographic(-halfWidth, halfWidth, -2.1, 2.1, 0.1, 30, backend.clipDepth)
          : new Matrix4().perspective(0.7, w / h, 0.1, 30, backend.clipDepth);
      const vp = new Matrix4().multiplyMatrices(projection, activeView);
      backend.resize(w, h);
      const render = () =>
        renderer.renderFrame(
          {
            viewMatrix: activeView,
            projectionMatrix: projection,
            viewProjectionMatrix: vp,
            frustum: new Frustum().setFromViewProjection(vp),
            worldPosition: position,
            near: 0.1,
            far: 30,
          },
          viewport,
          items,
        );
      // A second diagnostic frame would lose the camera delta.
      if (env.taa.enabled && !effects.motion) {
        render();
        render();
      }
      const stats = render();
      if (stats.taaActive !== env.taa.enabled) throw new Error('TAA 状态异常');
      if (stats.postProcessActive !== effects.enabled) throw new Error('后处理状态异常');
      if (stats.opaqueCalls !== 1) throw new Error('地形绘制次数异常');
    },
    dispose() {
      renderer.dispose();
    },
  };
}

export function surfaceSamples(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  const samples: number[] = [];
  for (const y of [0.32, 0.5, 0.73])
    for (let i = 0; i < 6; i++) {
      const p = ctx.getImageData(
        Math.floor(width * (0.15 + i * 0.14)),
        Math.floor(height * y),
        1,
        1,
      ).data;
      samples.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
    }
  if (Math.max(...samples) - Math.min(...samples) < 24) throw new Error('场景缺少颜色变化');
  return samples;
}
