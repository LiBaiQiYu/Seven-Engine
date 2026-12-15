import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const runner = `
import { Terrain } from '/@fs/${root}terrain/src/index.ts';
import { Ray, Vector3 } from '/@fs/${root}math/src/index.ts';
import { ForwardRenderer } from '/@fs/${root}renderer-core/src/index.ts';
const gpu = location.search.includes('backend=webgpu');
const devices = [];
if (gpu) {
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (config) {
    if (!devices.includes(config.device)) devices.push(config.device);
    return configure.call(this, config);
  };
}
const update = Terrain.prototype.update,
  render = ForwardRenderer.prototype.renderFrame;
let terrain,
  renderer,
  vp,
  far = false,
  target,
  drawn,
  restored = 0;
const live = new Map(),
  buffers = new Set();
let creating = false;
const factory = gpu ? GPUDevice.prototype : WebGL2RenderingContext.prototype;
const allocate = factory.createBuffer;
factory.createBuffer = function (...args) {
  const buffer = allocate.apply(this, args);
  if (creating) buffers.add(buffer);
  return buffer;
};
if (gpu) {
  const destroy = GPUBuffer.prototype.destroy;
  GPUBuffer.prototype.destroy = function () {
    buffers.delete(this);
    return destroy.call(this);
  };
} else {
  const remove = factory.deleteBuffer;
  factory.deleteBuffer = function (buffer) {
    buffers.delete(buffer);
    return remove.call(this, buffer);
  };
}
const canvas = () => document.querySelector('#viewport');
const finish = (status, msg) => fetch('/__result/' + status, { method: 'POST', body: String(msg) });
addEventListener('error', (e) => finish('fail', e.message));
addEventListener('unhandledrejection', (e) => finish('fail', e.reason));
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
Terrain.prototype.update = function (pos, frustum) {
  terrain = this;
  return update.call(this, far ? { x: 10000, y: 10, z: 10000 } : pos, frustum);
};
const upload = ForwardRenderer.prototype.uploadMesh;
ForwardRenderer.prototype.uploadMesh = function (mesh, ...args) {
  if (!renderer) {
    renderer = this;
    const b = this.backend;
    const create = b.createMesh,
      destroy = b.destroyMesh,
      draw = b.drawMeshPrimitive;
    b.createMesh = function (desc) {
      creating = desc.id.includes(':chunk:');
      const handle = create.call(this, desc);
      creating = false;
      if (desc.id.includes(':chunk:')) {
        const key = desc.id.split(':l')[0];
        check(!live.has(key), 'Unreleased variant ' + key);
        live.set(key, { handle, vertices: desc.primitives[0].vertexData.slice() });
      }
      return handle;
    };
    b.destroyMesh = function (handle) {
      live.delete(handle.id.split(':l')[0]);
      return destroy.call(this, handle);
    };
    b.onContextLost(() => {
      live.clear();
      buffers.clear();
    });
    b.onContextRestored(() => restored++);
    b.drawMeshPrimitive = function (cmd) {
      if (cmd.mesh.id === target?.mesh?.id) drawn = cmd.mesh;
      return draw.call(this, cmd);
    };
  }
  return upload.call(this, mesh, ...args);
};
let pending;
function frame() {
  return new Promise((resolve) => (pending = resolve));
}
ForwardRenderer.prototype.renderFrame = function (...args) {
  drawn = null;
  const stats = render.apply(this, args);
  vp = args[0].viewProjectionMatrix.elements;
  if (!this.backend.isContextLost && pending) {
    const resolve = pending;
    pending = null;
    resolve();
  }
  return stats;
};
function project(x, y, z) {
  const row = (i) => vp[i] * x + vp[i + 4] * y + vp[i + 8] * z + vp[i + 12];
  return [0.5 + (0.5 * row(0)) / row(3), 0.5 - (0.5 * row(1)) / row(3), row(3)];
}
async function run() {
  for (let i = 0; i < 8; i++) await frame();
  check(renderer.backend.backendId === (gpu ? 'webgpu' : 'webgl2'), 'Unexpected fallback');
  const hm = terrain.heightmap;
  let best = Infinity,
    gx,
    gz,
    x,
    z,
    base;
  const interior = terrain.maxLod === 3 ? [8] : [4, 8, 12];
  for (const c of terrain.getVisibleChunks()) {
    if (c.lod !== 0) continue;
    for (const dx of interior)
      for (const dz of interior) {
        const ix = c.startCellX + dx,
          iz = c.startCellZ + dz;
        const wx = hm.gridToWorldX(ix),
          wz = hm.gridToWorldZ(iz),
          h = hm.getSample(ix, iz);
        const [u, v, w] = project(wx, h, wz);
        const score = Math.hypot(u - 0.4, v - 0.54);
        if (w > 0 && score < best) {
          best = score;
          target = c;
          gx = ix;
          gz = iz;
          x = wx;
          z = wz;
          base = h;
        }
      }
  }
  check(best < 0.4, 'Missing visible LOD0 sample ' + best);
  const id = target.mesh.id;
  const peak = Math.fround(base + Math.max(2, hm.cellSizeX * 3));
  const read = document.createElement('canvas');
  read.width = read.height = 64;
  const ctx = read.getContext('2d', { willReadFrequently: true });
  function pixels() {
    const [u, v] = project(x, (peak + base) / 2, z);
    const c = canvas();
    ctx.drawImage(c, u * c.width - 32, v * c.height - 32, 64, 64, 0, 0, 64, 64);
    return ctx.getImageData(0, 0, 64, 64).data;
  }
  const before = pixels();
  function verify(h) {
    const entry = live.get(target.id);
    check(
      entry && entry.handle === drawn && renderer.getMeshHandle(target.mesh.id) === drawn,
      'Stale or missing draw ' + target.id,
    );
    const v = target.mesh.primitives[0].vertices;
    check(
      entry.vertices.length === v.data.length && entry.vertices.every((a, i) => a === v.data[i]),
      'Stale uploaded vertices ' + target.mesh.id,
    );
    const step = 1 << target.lod;
    const col = (gx - target.startCellX) / step,
      row = (gz - target.startCellZ) / step;
    check(Number.isInteger(col) && Number.isInteger(row), 'Peak not sampled in this LOD');
    const vertex = row * ((target.cellsX >> target.lod) + 1) + col;
    check(entry.vertices[(vertex * v.strideBytes) / 4 + 1] === h, 'Wrong submitted height ' + h);
    check(live.size <= terrain.chunks.length, 'Handle budget');
    check(
      buffers.size === live.size * 2,
      'Buffer budget ' + buffers.size + ' for ' + live.size + ' chunks',
    );
    check(hm.getHeightAt(x, z) === h || Math.abs(hm.getHeightAt(x, z) - h) < 1e-4, 'CPU height');
    const hit = terrain.raycast(new Ray(new Vector3(x, h + 30, z), new Vector3(0, -1, 0)), 60);
    check(hit && Math.abs(hit.point.y - h) < 1e-4, 'Picking ' + hit?.point.y + ' expected ' + h);
    check(target.bounds.min.y <= h && target.bounds.max.y >= h, 'Bounds');
  }
  hm.setSample(gx, gz, peak);
  await frame();
  check(target.mesh.id === id, 'Expected same mesh ID');
  verify(peak);
  const after = pixels();
  let changed = 0;
  for (let i = 0; i < before.length; i += 4)
    if (Math.max(...[0, 1, 2].map((k) => Math.abs(before[i + k] - after[i + k]))) > 10) changed++;
  check(changed > 8, 'No local pixel change ' + changed);
  const budget = live.size;
  check(buffers.size === 2 * budget, 'Initial allocation');
  for (let i = 0; i < 20; i++) {
    far = true;
    await frame();
    check(target.lod > 0, 'LOD did not switch');
    verify(peak);
    far = false;
    await frame();
    check(target.mesh.id === id, 'LOD did not return');
    verify(peak);
    hm.setSample(gx, gz, base);
    await frame();
    verify(base);
    hm.setSample(gx, gz, peak);
    await frame();
    verify(peak);
  }
  check(live.size === budget, 'Unstable mesh count ' + live.size + '/' + budget);
  const c = canvas(),
    width = c.width;
  c.style.width = '80vw';
  dispatchEvent(new Event('resize'));
  await frame();
  await frame();
  verify(peak);
  check(c.width !== width, 'Viewport did not resize');
  c.style.width = '';
  dispatchEvent(new Event('resize'));
  await frame();
  await frame();
  check(c.width === width, 'Viewport did not restore');
  if (gpu) {
    devices[0].destroy();
    await devices[0].lost;
  } else {
    const ext = c.getContext('webgl2').getExtension('WEBGL_lose_context');
    const lost = new Promise((resolve) =>
      c.addEventListener('webglcontextlost', resolve, { once: true }),
    );
    ext.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 250));
    ext.restoreContext();
  }
  for (let i = 0; i < 200 && !restored; i++)
    await new Promise((resolve) => setTimeout(resolve, 30));
  check(restored === 1, 'Missing recovery');
  await frame();
  verify(peak);
  hm.setSample(gx, gz, base);
  await frame();
  verify(base);
  finish(
    'pass',
    terrain.id +
      ' ' +
      renderer.backend.backendId +
      ' ' +
      id +
      ' height ' +
      base +
      ' -> ' +
      peak +
      ' local pixels ' +
      changed +
      ' steady meshes/buffers ' +
      budget +
      '/' +
      2 * budget +
      ' after resize and recovery ' +
      live.size +
      '/' +
      buffers.size +
      ' cycles 20 + resize + recovery',
  );
}
run().catch((e) => finish('fail', e.stack));
`;

for (const app of ['examples/elevation-arena', 'the-seven-world']) {
  for (const suffix of ['', '?backend=webgpu']) {
    await runBrowserCheck(
      new URL('../apps/' + app + '/package.json', import.meta.url),
      'index.html' + suffix,
      runner,
      90000,
    );
  }
}
