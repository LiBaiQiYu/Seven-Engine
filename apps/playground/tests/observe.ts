import { createBoxGeometry } from '@ure/geometry';
import { ForwardRenderer } from '@ure/renderer-core';

const frame = {
  skin: false,
  terrain: 0,
  flat: false,
  ortho: false,
  x: 0,
  y: 0,
  zoom: 0,
  metallic: 0,
  roughness: 0,
  debug: 0,
};
let vp: Float32Array | undefined;
const current: { renderer?: ForwardRenderer } = {};
const render = ForwardRenderer.prototype.renderFrame;
ForwardRenderer.prototype.renderFrame = function (...args) {
  current.renderer = this;
  const stats = render.apply(this, args);
  const [cam, , items] = args;
  frame.skin = frame.flat = false;
  frame.terrain = 0;
  frame.debug = args[6]?.vertexCount ?? 0;
  for (const item of items) {
    if (item.jointMatrices?.length) frame.skin = true;
    if (item.material.id === 'mat.terrain.alpine') frame.terrain++;
    if (item.material.id === 'mat.ground') frame.flat = true;
    if (item.material.id === 'mat.glb') {
      frame.metallic = item.material.metallic;
      frame.roughness = item.material.roughness;
    }
  }
  frame.ortho = cam.projectionMatrix.elements[15] === 1;
  frame.zoom = cam.projectionMatrix.elements[5] ?? 0;
  frame.x = cam.worldPosition.x;
  frame.y = cam.worldPosition.y;
  vp = cam.viewProjectionMatrix.elements;
  return stats;
};
export function observe() {
  return { ...frame };
}
export function project(x: number, y: number, z: number) {
  const m = vp;
  if (!m) throw new Error('Missing camera');
  const row = (i: number) =>
    (m[i] ?? 0) * x + (m[i + 4] ?? 0) * y + (m[i + 8] ?? 0) * z + (m[i + 12] ?? 0);
  return [0.5 + (0.5 * row(0)) / row(3), 0.5 - (0.5 * row(1)) / row(3)];
}

// This mesh is never animated. Inspect the actual rebuild before any following frame.
export function probeRecovery() {
  const renderer = current.renderer;
  if (!renderer) throw new Error('Missing renderer');
  const mesh = createBoxGeometry({ id: 'recovery-probe' });
  const data = mesh.primitives[0]?.vertices.data.slice();
  if (!data) throw new Error('Missing probe vertices');
  renderer.uploadMesh(mesh, true);
  data[0] = 77;
  const update = () => renderer.updateMeshVertices(mesh.id, 0, data);
  // Replay the former dispatch-only path as a control on the same device.
  const dispatch = () => {
    const handle = renderer.getMeshHandle(mesh.id);
    if (!handle || !renderer.backend.updateMeshVertices) return false;
    return renderer.backend.updateMeshVertices(handle, 0, data) !== false;
  };
  const measure = (submit: () => boolean, n = 1000) => {
    const start = performance.now();
    for (let i = 0; i < n; i++) if (!submit()) throw new Error('Rejected probe');
    return (performance.now() - start).toFixed(2);
  };
  measure(dispatch, 100);
  measure(update, 100);
  const control: string[] = [];
  const tracked: string[] = [];
  for (let i = 0; i < 5; i++) {
    if (i % 2 === 0) control.push(measure(dispatch));
    tracked.push(measure(update));
    if (i % 2 === 1) control.push(measure(dispatch));
  }
  const expected = data.slice();
  data.fill(-10);
  let count = 0;
  const backend = renderer.backend;
  const create = backend.createMesh;
  backend.createMesh = function (desc) {
    const result = create.call(this, desc);
    if (desc.id === mesh.id) {
      const vertices = desc.primitives[0]?.vertexData;
      if (vertices?.length !== expected.length || !vertices.every((v, i) => v === expected[i]))
        throw new Error('Stale vertex data');
      count++;
    }
    return result;
  };
  return () => {
    backend.createMesh = create;
    renderer.destroyMesh(mesh.id);
    if (count !== 2 || update()) throw new Error('Probe recovery count or release ' + count);
    return (
      ' probe ' +
      data.byteLength +
      'B x1000 ms control ' +
      control.join(',') +
      ' tracked ' +
      tracked.join(',')
    );
  };
}
