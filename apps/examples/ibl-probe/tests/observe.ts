import { ForwardRenderer } from '@ure/renderer-core';

// Installed only by the browser runner. Snapshot values before the next frame mutates them.
let installed = false;
const frame = {
  ring: 0,
  roughness: 0,
  ibl: 0,
  hdrEnv: false,
  ambient: 0,
  sun: 0,
  lights: 0,
  ssr: false,
  half: false,
  steps: 0,
  contact: false,
  gtao: false,
  fog: false,
  taa: false,
  fxaa: false,
  exposure: 0,
  bloom: 0,
  cascades: 0,
  resolution: 0,
  x: 0,
  distance: 0,
};
const render = ForwardRenderer.prototype.renderFrame;
ForwardRenderer.prototype.renderFrame = function (...args) {
  const backend = this.backend;
  if (!installed) {
    const draw = backend.drawMeshPrimitive.bind(backend);
    backend.drawMeshPrimitive = (cmd) => {
      if (cmd.material.id === 'mat:probe-ring') frame.ring += cmd.modelMatrix.elements[5] ?? 0;
      if (cmd.material.id === 'mat:probe-ground') {
        frame.roughness = cmd.material.roughness;
        const env = cmd.environment;
        frame.ibl = env.ambient.iblIntensity;
        frame.hdrEnv = Boolean(env.ambient.envMap);
        frame.ambient = env.ambient.intensity;
        frame.sun = env.sun.intensity;
        frame.lights = env.pointLights.length;
      }
      draw(cmd);
    };
    const process = backend.renderPostProcess.bind(backend);
    backend.renderPostProcess = (...params) => {
      const ssr = params[5]?.config,
        volume = params[6];
      frame.ssr = !!ssr?.hiZEnabled;
      frame.half = !!ssr?.halfResolution;
      frame.steps = ssr?.maxSteps ?? 0;
      frame.contact = !!volume?.contactShadowsEnabled;
      frame.gtao = !!volume?.environment.gtao.enabled;
      frame.fog = !!volume?.config.enabled;
      frame.taa = !!params[7]?.config.enabled;
      frame.fxaa = params[2].fxaaEnabled;
      frame.exposure = params[2].exposure;
      frame.bloom = params[2].bloomIntensity;
      process(...params);
    };
    installed = true;
  }
  frame.ring = 0;
  frame.roughness = 0;
  const stats = render.apply(this, args);
  frame.cascades = stats.shadowCascades;
  frame.resolution = stats.shadowResolution;
  const { x, y, z } = args[0].worldPosition;
  frame.x = x;
  frame.distance = Math.hypot(x, y - 0.62, z);
  return stats;
};
export function observe() {
  return { ...frame };
}
