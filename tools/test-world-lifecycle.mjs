import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const app = new URL('../apps/the-seven-world/package.json', import.meta.url);
for (const backend of ['WebGL2', 'WebGPU']) {
  await runBrowserCheck(
    app,
    'index.html?backend=' + backend.toLowerCase(),
    `
import { mountSevenWorld } from '/src/main.ts';
import { Terrain } from '/@fs/${root}terrain/src/index.ts';
import { ForwardRenderer } from '/@fs/${root}renderer-core/src/index.ts';
let renderer, terrain;
const update = Terrain.prototype.update,
  draw = ForwardRenderer.prototype.renderFrame;
Terrain.prototype.update = function (...args) {
  terrain = this;
  return update.apply(this, args);
};
ForwardRenderer.prototype.renderFrame = function (...args) {
  renderer = this;
  return draw.apply(this, args);
};
const disposed = [],
  cleared = [];
let lateUploads = 0;
for (const method of ['uploadMesh', 'uploadTexture', 'createFramebuffer']) {
  const upload = ForwardRenderer.prototype[method];
  ForwardRenderer.prototype[method] = function (...args) {
    if (this.isDisposed) lateUploads++;
    return upload.apply(this, args);
  };
}
const release = ForwardRenderer.prototype.dispose,
  clear = Terrain.prototype.dispose;
ForwardRenderer.prototype.dispose = function () {
  release.call(this);
  disposed.push(this);
};
Terrain.prototype.dispose = function () {
  clear.call(this);
  cleared.push(this);
};

const check = (value, message) => {
  if (!value) throw Error(message);
};
const proto = EventTarget.prototype,
  add = proto.addEventListener,
  remove = proto.removeEventListener;
const listeners = new Set(),
  frames = new Set();
const capture = (o) => o === true || !!o?.capture;
proto.addEventListener = function (type, fn, o) {
  if (this === window || this instanceof Element || this instanceof MediaQueryList) {
    listeners.add({ target: this, type, fn, capture: capture(o), signal: o?.signal });
  }
  return add.call(this, type, fn, o);
};
proto.removeEventListener = function (type, fn, o) {
  for (const item of listeners)
    if (item.target === this && item.type === type && item.fn === fn && item.capture === capture(o))
      listeners.delete(item);
  return remove.call(this, type, fn, o);
};
const raf = requestAnimationFrame.bind(window),
  caf = cancelAnimationFrame.bind(window);
window.requestAnimationFrame = (fn) => {
  const id = raf((t) => {
    frames.delete(id);
    fn(t);
  });
  frames.add(id);
  return id;
};
window.cancelAnimationFrame = (id) => {
  frames.delete(id);
  caf(id);
};
const request = fetch.bind(window);
let pending = 0,
  barrier;
window.fetch = async (url, opts) => {
  pending++;
  try {
    if (barrier && String(url).endsWith('.glb')) {
      const gate = barrier;
      barrier = null;
      // Simulate a loader that ignores cancellation and delivers its response to an old mount.
      const result = await request(url);
      gate.started.resolve(opts.signal);
      await gate.release.promise;
      return result;
    }
    return await request(url, opts);
  } finally {
    pending--;
  }
};
const snapshot = (renderer, terrain) => {
  for (const item of listeners) if (item.signal?.aborted) listeners.delete(item);
  const s = renderer.stats;
  const cache = terrain.chunks.reduce((n, c) => n + c.cachedMeshCount, 0);
  return {
    listeners: listeners.size,
    frames: frames.size,
    pending,
    meshes: s.gpuMeshes,
    textures: s.gpuTextures,
    targets: s.activeRenderTargets,
    buffers: s.gpuFramebuffers,
    cache,
  };
};
const results = [];
try {
  let run = await import('/src/entry.ts');
  const label = document.getElementById('backend');
  for (let round = 0; round < 3; round++) {
    if (round) {
      const gate = (barrier = {
        started: Promise.withResolvers(),
        release: Promise.withResolvers(),
      });
      const old = mountSevenWorld();
      const signal = await Promise.race([gate.started.promise, old.ready]);
      old.dispose();
      check(signal.aborted, 'GLB request not cancelled');
      const cancelled = old.ready.then(
        () => {
          throw Error('cancel resolved');
        },
        (error) => check(error.name === 'AbortError', 'unexpected cancellation ' + error),
      );
      run = mountSevenWorld();
      await run.ready;
      gate.release.resolve();
      await cancelled;
      const oldRenderer = disposed.pop(),
        oldTerrain = cleared.pop();
      const stale = snapshot(oldRenderer, oldTerrain);
      check(
        !stale.meshes && !stale.textures && !stale.targets && !stale.buffers && !stale.cache,
        'cancel leak ' + JSON.stringify(stale),
      );
    }
    await run.ready;
    await new Promise(raf);
    await new Promise(raf);
    check(
      label.textContent === '${backend}' && renderer.stats.drawCalls > 0,
      'backend/draw ' + label.textContent,
    );
    if (!round) window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    check(!lateUploads, 'upload attempted by cancelled mount');
    const live = snapshot(renderer, terrain);
    check(live.cache <= terrain.chunks.length, 'stationary terrain cache grew');
    if (!round) window.dispatchEvent(new PageTransitionEvent('pagehide'));
    else {
      run.dispose();
      run.dispose();
    }
    await new Promise(raf);
    check(
      disposed.pop() === renderer &&
        cleared.pop() === terrain &&
        !disposed.length &&
        !cleared.length,
      'wrong owner or duplicate dispose',
    );
    const end = snapshot(renderer, terrain);
    results.push({ live, end });
    check(
      !live.pending &&
        live.frames === 1 &&
        live.listeners > 0 &&
        live.cache > 0 &&
        live.meshes > 0 &&
        live.textures > 0,
      'empty sample',
    );
    check(
      Object.values(end).every((n) => n === 0),
      'residual ' + [...listeners].map((i) => i.type),
    );
    if (round) check(JSON.stringify(live) === JSON.stringify(results[0].live), 'mount drift');
  }
  await request('/__result/pass', {
    method: 'POST',
    body: JSON.stringify({
      backend: label.textContent,
      adapter: label.title,
      dpr: devicePixelRatio,
      width: innerWidth,
      ua: navigator.userAgent,
      results,
    }),
  });
} catch (error) {
  await request('/__result/fail', {
    method: 'POST',
    body: error.stack + ' ' + JSON.stringify(results),
  });
}
`,
    120000,
    '800,600',
  );
}
