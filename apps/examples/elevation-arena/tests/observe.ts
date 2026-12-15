import { ForwardRenderer } from '@ure/renderer-core';

// Browser checks only. Capture the submitted draw data and overlay texture updates.
const frame = {
  backend: '',
  terrain: 0,
  pom: 0,
  wet: 0,
  water: false,
  skin: false,
  shield: false,
  cloak: false,
  lens: false,
  heroX: 0,
  heroZ: 0,
  cascades: 0,
  resolution: 0,
  cloud: 0,
  time: 0,
  gi: false,
  overlay: false,
  ssr: false,
  half: false,
  steps: 0,
  taa: false,
  fxaa: false,
  lut: false,
  gtao: false,
  fog: false,
  contact: false,
  wardX: NaN,
  wardZ: NaN,
  x: 0,
  y: 0,
};
let vp: Float32Array | undefined;
let initialized = false;
let minVisibility = 255,
  uploads = 0;
const render = ForwardRenderer.prototype.renderFrame;
const update = ForwardRenderer.prototype.updateTexture;
ForwardRenderer.prototype.updateTexture = function (id, data) {
  const ok = update.call(this, id, data);
  if (ok && id === 'arena:world-overlay') {
    uploads++;
    minVisibility = 255;
    for (let i = 0; i < data.length; i += 4)
      minVisibility = Math.min(minVisibility, data[i] ?? 255);
  }
  return ok;
};
ForwardRenderer.prototype.renderFrame = function (...args) {
  const backend = this.backend;
  if (!initialized) {
    frame.backend = backend.backendId;
    const draw = backend.drawMeshPrimitive.bind(backend);
    backend.drawMeshPrimitive = (cmd) => {
      const m = cmd.material,
        s = m.terrainSplat,
        env = cmd.environment;
      if (
        s &&
        s.weightMap &&
        s.albedoAtlas &&
        s.normalHeightAtlas &&
        s.layerTileScales.length === 4
      ) {
        frame.terrain++;
        frame.pom = s.pomScale;
        frame.wet = m.wetness;
        frame.cloud = env.sky.cloudsEnabled ? (env.sky.cloudShadowStrength ?? 0) : 0;
        frame.time = env.sky.cloudTime ?? 0;
        frame.gi = env.gi.enabled;
        frame.overlay =
          env.worldOverlay.enabled && env.worldOverlay.texture?.id === 'arena:world-overlay';
      }
      if (m.id === 'mat:arena-energy-shield') frame.shield = !!cmd.sceneColorCopy;
      if (m.id === 'mat:arena-blackhole-lens') frame.lens = !!cmd.sceneDepthSource;
      if (m.id === 'mat:arena-water') frame.water = true;
      if (m.id === 'mat:arena-hero') {
        frame.cloak = m.transmission > 0;
        frame.skin = !!cmd.jointMatrices?.length;
        frame.heroX = cmd.modelMatrix.elements[12] ?? NaN;
        frame.heroZ = cmd.modelMatrix.elements[14] ?? NaN;
      }
      if (cmd.mesh.id === 'arena:ward-stem') {
        frame.wardX = cmd.modelMatrix.elements[12] ?? NaN;
        frame.wardZ = cmd.modelMatrix.elements[14] ?? NaN;
      }
      draw(cmd);
    };
    const post = backend.renderPostProcess.bind(backend);
    backend.renderPostProcess = (...p) => {
      frame.lut = !!p[2].lutTextureA;
      frame.fxaa = p[2].fxaaEnabled;
      frame.ssr = !!p[5]?.config.hiZEnabled;
      frame.half = !!p[5]?.config.halfResolution;
      frame.steps = p[5]?.config.maxSteps ?? 0;
      frame.gtao = !!p[6]?.environment.gtao.enabled;
      frame.contact = !!p[6]?.contactShadowsEnabled;
      frame.fog = !!p[6]?.config.enabled;
      frame.taa = !!p[7]?.config.enabled;
      post(...p);
    };
    initialized = true;
  }
  frame.terrain = 0;
  frame.wardX = frame.wardZ = NaN;
  frame.shield = frame.cloak = frame.lens = frame.skin = frame.water = false;
  const stats = render.apply(this, args);
  frame.cascades = stats.shadowCascades;
  frame.resolution = stats.shadowResolution;
  frame.x = args[0].worldPosition.x;
  frame.y = args[0].worldPosition.y;
  vp = args[0].viewProjectionMatrix.elements;
  return stats;
};
export function observe() {
  return { ...frame, minVisibility, uploads };
}
export function project(x: number, y: number, z: number) {
  const m = vp;
  if (!m) throw new Error('Camera unavailable');
  const row = (i: number) =>
    (m[i] ?? 0) * x + (m[i + 4] ?? 0) * y + (m[i + 8] ?? 0) * z + (m[i + 12] ?? 0);
  return [0.5 + (0.5 * row(0)) / row(3), 0.5 - (0.5 * row(1)) / row(3)];
}
