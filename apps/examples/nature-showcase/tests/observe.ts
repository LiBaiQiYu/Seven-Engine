import { ForwardRenderer, type DrawInstancedGrassCommand } from '@ure/renderer-core';

// Imported only by the browser check. Observe the public commands without changing their arguments.
const cloths = new Map<string, Float32Array>();
const treeMeshes = new Set<string>();
const shadows = new Map<string, number>();
let grass: DrawInstancedGrassCommand | undefined;
let frames = 0;
let cascades = 0;
const proto = ForwardRenderer.prototype;
const update = proto.updateMeshVertices;
proto.updateMeshVertices = function (id, index, data) {
  const ok = update.call(this, id, index, data);
  if (ok && id.startsWith('meadow:cloth-')) cloths.set(id, data);
  return ok;
};
const render = proto.renderFrame;
proto.renderFrame = function (...args) {
  const backend = this.backend;
  if (frames === 0) {
    const blades = backend.drawInstancedGrass?.bind(backend);
    if (!blades) throw new Error('Missing grass backend');
    backend.drawInstancedGrass = (cmd) => {
      grass = cmd;
      blades(cmd);
    };
    const draw = backend.drawMeshPrimitive.bind(backend);
    backend.drawMeshPrimitive = (cmd) => {
      if (cmd.material.foliageWind) treeMeshes.add(cmd.mesh.id);
      draw(cmd);
    };
    const cast = backend.drawShadowCaster.bind(backend);
    backend.drawShadowCaster = (cmd) => {
      if (cmd.material?.foliageWind) shadows.set(cmd.mesh.id, (shadows.get(cmd.mesh.id) ?? 0) + 1);
      cast(cmd);
    };
  }
  treeMeshes.clear();
  shadows.clear();
  grass = undefined;
  const stats = render.apply(this, args);
  frames++;
  cascades = stats.shadowCascades;
  return stats;
};

export function observe() {
  if (!grass) throw new Error('No grass draw');
  const { batch, environment: env } = grass;
  const spheres = batch.interactors;
  const head = spheres?.[0];
  if (!head) throw new Error('No moving interactor');
  let wake = 0;
  for (let i = 1; i < (spheres?.length ?? 0); i++) wake = Math.max(wake, spheres?.[i]?.radius ?? 0);
  const shapes = Array.from(cloths.values(), (vertices) => {
    let sum = 0;
    for (let i = 0; i < vertices.length; i += 8)
      sum += (vertices[i] ?? 0) + (vertices[i + 1] ?? 0) * 2 + (vertices[i + 2] ?? 0) * 3;
    if (!Number.isFinite(sum)) throw new Error('Non-finite cloth position');
    return sum;
  });
  return {
    frames,
    cascades,
    shapes,
    trees: treeMeshes.size,
    shadowed: [...treeMeshes].filter((id) => shadows.get(id) === cascades).length,
    blades: batch.instanceCount,
    x: head.x,
    z: head.z,
    wake,
    time: env.wind.time,
    pulses: env.wind.impulses.length,
    speed: env.wind.speed,
    clouds: env.sky.cloudsEnabled,
  };
}
