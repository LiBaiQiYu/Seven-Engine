import { fileURLToPath, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const root = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');
const runner = `
import { ForwardRenderer } from '/@fs/${root}renderer-core/src/index.ts';
import { Engine } from '/@fs/${root}core/src/index.ts';
const el = (id) => document.getElementById(id);
const stage = el('stage'),
  canvas = () => el('surface');
const shot = document.createElement('canvas');
const ctx = shot.getContext('2d', { willReadFrequently: true });
let view,
  last,
  frames = 0,
  disposed = 0,
  live = 0,
  where = 'boot',
  worst = 0;
const draw = ForwardRenderer.prototype.renderFrame,
  dispose = Engine.prototype.dispose;
const faults = [];
let device;
if (globalThis.GPUCanvasContext) {
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (options) {
    device = options.device;
    return configure.call(this, options);
  };
}
addEventListener('error', (e) => faults.push(e.message));
addEventListener('unhandledrejection', (e) => faults.push(String(e.reason)));
function check(ok, message) {
  if (!ok) throw Error(where + ' ' + message + ' ' + faults.join(' / '));
}
ForwardRenderer.prototype.renderFrame = function (...args) {
  view = args[0];
  const stats = draw.apply(this, args);
  if (this !== last) {
    last = this;
    live++;
  }
  frames++;
  shot.width = canvas().width;
  shot.height = canvas().height;
  ctx.drawImage(canvas(), 0, 0);
  return stats;
};
Engine.prototype.dispose = function () {
  const before = this.state;
  dispose.call(this);
  if (before === 'disposed') return;
  disposed++;
  if (
    this.state !== 'disposed' ||
    !last?.isDisposed ||
    last.stats.gpuMeshes ||
    last.stats.gpuTextures ||
    last.stats.activeRenderTargets
  )
    faults.push('dispose leak');
  live--;
};
const frame = () => new Promise(requestAnimationFrame);
async function ready() {
  for (let i = 0; i < 600 && stage.dataset.state === 'loading'; i++) await frame();
  await frame();
  await frame();
  check(
    stage.dataset.state === 'ready' && live === 1 && !faults.length,
    'mount ' + el('metrics').textContent,
  );
}
function change(id, value) {
  el(id).value = value;
  el(id).dispatchEvent(new Event('change'));
}
function pixel(dx, dy = 0) {
  const span = Math.min(shot.width, shot.height);
  return ctx.getImageData(shot.width / 2 + dx * span, shot.height / 2 + dy * span, 1, 1).data;
}
function pick(dx, id, dy = 0, kind = 'mouse') {
  const r = canvas().getBoundingClientRect(),
    span = Math.min(r.width, r.height);
  const prev = frames;
  for (const type of ['pointerdown', 'pointerup'])
    canvas().dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: kind,
        clientX: r.left + r.width / 2 + dx * span,
        clientY: r.top + r.height / 2 + dy * span,
        buttons: type === 'pointerdown' ? 1 : 0,
        bubbles: true,
      }),
    );
  check(
    frames === prev + 1 && el('hit').dataset.id === id,
    'pick ' + dx + ' expected ' + id + ' got ' + el('hit').dataset.id,
  );
}
const refs = new Map();
function compare(key, gpu) {
  const pixels = ctx.getImageData(0, 0, shot.width, shot.height).data;
  if (!gpu) {
    refs.set(key, pixels);
    return;
  }
  const a = refs.get(key);
  check(a?.length === pixels.length, 'missing reference');
  let outside = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.max(
        Math.abs(a[i] - pixels[i]),
        Math.abs(a[i + 1] - pixels[i + 1]),
        Math.abs(a[i + 2] - pixels[i + 2]),
      ) > 10
    )
      outside++;
  }
  const fraction = (outside * 4) / a.length;
  worst = Math.max(fraction, worst);
  check(fraction <= 0.005, 'pixel difference ' + fraction);
}
async function recover(gpu) {
  const old = device;
  let restored = false;
  const off = last.backend.onContextRestored(() => {
    restored = true;
  });
  const before = frames;
  if (gpu) {
    old.destroy();
    await old.lost;
  } else {
    const extension = canvas().getContext('webgl2').getExtension('WEBGL_lose_context');
    const lost = new Promise((resolve) =>
      canvas().addEventListener('webglcontextlost', resolve, { once: true }),
    );
    extension.loseContext();
    await lost;
    await frame();
    extension.restoreContext();
  }
  for (let i = 0; i < 600 && !restored; i++) await frame();
  off();
  check(restored && frames > before && (!gpu || old !== device), 'missing redraw after recovery');
  check(pixel(-0.285, -0.091)[1] > pixel(-0.21)[1] + 50, 'restored sprite texture');
}
async function run() {
  await ready();
  for (const gpu of [false, true]) {
    const api = gpu ? 'webgpu' : 'webgl2';
    if (gpu) {
      change('api', api);
      await ready();
    }
    for (const mode of ['2d', 'layers', 'mesh']) {
      where = api + ' ' + mode;
      document.querySelector('[data-mode="' + mode + '"]').click();
      await ready();
      check(last.backend.backendId === api, 'actual backend ' + last.backend.backendId);
      for (const [w, h, tier, scale] of [
        [720, 360, 'balanced', 1],
        [340, 510, 'balanced', 1],
        [340, 510, 'performance', 0.85],
        [340, 510, 'quality', 1],
      ]) {
        where = [api, mode, w, h, tier].join(' ');
        stage.style.width = w + 'px';
        stage.style.height = h + 'px';
        if (el('quality').value !== tier) change('quality', tier);
        await ready();
        const effective = Math.min(devicePixelRatio, tier === 'performance' ? 1.5 : 2);
        check(
          view.projectionKind === (mode === 'mesh' ? 'perspective' : 'orthographic') &&
            view.clipDepth === (gpu ? 'zero-to-one' : 'minus-one-to-one'),
          'projection',
        );
        check(last.stats.postProcessActive === (tier !== 'performance'), 'quality profile');
        check(
          shot.width === Math.round(w * effective * scale) &&
            shot.height === Math.round(h * effective * scale),
          'size ' + shot.width + 'x' + shot.height,
        );
        check(
          last.stats.submittedObjects === 2 &&
            last.stats.drawCalls >= 2 &&
            last.stats.gpuMeshes === 1 &&
            last.stats.gpuTextures === (mode === 'mesh' ? 0 : 2),
          'draw/resources',
        );
        const key = mode + w + tier;
        compare(key, gpu);
        const red = pixel(-0.21),
          blue = pixel(0.21);
        check(red[0] > red[2] + 30 && blue[2] > blue[0] + 30, 'colors ' + red + ' ' + blue);
        if (mode === '2d')
          check(pixel(-0.285, -0.091)[1] > red[1] + 50, 'sprite texture orientation');
        if (mode === 'mesh') {
          const top = pixel(0.21, -0.09);
          check(top[2] > top[0] + 30, 'upper cube');
          pick(0.21, 'blue', -0.09);
        }
        pick(-0.21, 'red');
        pick(0.21, 'blue', 0, 'touch');
        pick(0.44, '', 0.44);
        if (mode === 'layers') {
          const front = pixel(0);
          check(front[2] > front[0] + 30, 'front ' + front);
          pick(0, 'red', 0.24);
          pick(0, 'blue', -0.24);
          pick(0, 'blue');
          el('swap').click();
          compare(key + ' reversed', gpu);
          const back = pixel(0);
          check(back[0] > back[2] + 30, 'reversed ' + back);
          pick(0, 'red');
          el('swap').click();
        }
      }
      const old = canvas(),
        n = disposed;
      el('reload').click();
      await ready();
      check(!old.isConnected && disposed === n + 1 && el('hit').dataset.id === '', 'reload');
      if (mode === '2d') await recover(gpu);
      const before = frames;
      old.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
      check(frames === before, 'detached input');
      pick(-0.21, 'red');
    }
  }
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  check(!live && !faults.length, 'final disposal');
  return (
    'DPR ' +
    devicePixelRatio +
    ' / ' +
    refs.size +
    ' comparisons, worst outside tolerance ' +
    (worst * 100).toFixed(4) +
    '%, ' +
    disposed +
    ' disposals'
  );
}
const send = (status, body) => fetch('/__result/' + status, { method: 'POST', body });
addEventListener('DOMContentLoaded', () =>
  run().then(
    (s) => send('pass', s),
    (e) => send('fail', String(e)),
  ),
);
`;
for (const dpr of [1, 2])
  await runBrowserCheck(
    new URL('../apps/playground/package.json', import.meta.url),
    'dimensions.html',
    runner,
    90000,
    '1200,900',
    { dpr },
  );
