import { ForwardRenderer, type PreparedDecalInstance } from '@ure/renderer-core';

// Loaded by the browser runner only. Collect the commands of the most recent frame.
let initialized = false;
let decals: readonly PreparedDecalInstance[] = [];
let ssr = false,
  half = false,
  contact = false,
  fog = false,
  debug = false;
let steps = 0,
  cascades = 0,
  resolution = 0,
  post = false;
let vp: Float32Array | undefined;
const render = ForwardRenderer.prototype.renderFrame;
ForwardRenderer.prototype.renderFrame = function (...args) {
  const backend = this.backend;
  if (!initialized) {
    const draw = backend.drawDecals?.bind(backend);
    if (!draw) throw new Error('Missing decal pass');
    backend.drawDecals = (cmd) => {
      decals = cmd.decals;
      draw(cmd);
    };
    const process = backend.renderPostProcess.bind(backend);
    backend.renderPostProcess = (...params) => {
      const reflection = params[5],
        volume = params[6];
      ssr = !!reflection;
      half = !!reflection?.config.halfResolution;
      contact = !!volume?.contactShadowsEnabled;
      fog = !!volume?.config.enabled;
      debug = volume?.config.debugView === 'volumetric-only';
      steps = volume?.config.steps ?? 0;
      process(...params);
    };
    initialized = true;
  }
  decals = [];
  ssr = half = contact = fog = debug = false;
  steps = 0;
  const stats = render.apply(this, args);
  vp = args[0].viewProjectionMatrix.elements;
  cascades = stats.shadowCascades;
  resolution = stats.shadowResolution;
  post = stats.postProcessActive;
  return stats;
};
export function observe() {
  return {
    ssr,
    half,
    contact,
    fog,
    debug,
    steps,
    cascades,
    resolution,
    post,
    decals: decals.length,
  };
}
export function stamp(id: string) {
  const d = decals.find((item) => item.id === id);
  if (!d) return null;
  const m = d.modelMatrix.elements;
  return { pattern: d.pattern, x: m[12], y: m[13], z: m[14], wet: d.wetnessBoost };
}
export function project(x: number, y: number, z: number) {
  const m = vp;
  if (!m) throw new Error('Missing camera');
  const row = (i: number) =>
    (m[i] ?? 0) * x + (m[i + 4] ?? 0) * y + (m[i + 8] ?? 0) * z + (m[i + 12] ?? 0);
  const w = row(3);
  return [0.5 + (0.5 * row(0)) / w, 0.5 - (0.5 * row(1)) / w];
}
