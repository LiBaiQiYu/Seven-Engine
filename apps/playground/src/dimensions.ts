import { Engine, LogLevel, type QualityTier } from '@ure/core';
import { INPUT_TOKEN, InputModule, bindDomInput } from '@ure/input';
import { RENDERER_TOKEN, RendererModule } from '@ure/renderer-core';
import { exampleBackend } from '../../examples/example-backend';
import { createDimensionScene, type Dimension } from './dimension-scene';
import { measureCanvasViewport } from './viewport';

function el<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.querySelector<T>('#' + id);
  if (!node) throw Error('Missing ' + id);
  return node;
}

function startLab() {
  const stage = el('stage'),
    label = el('backend'),
    hit = el('hit'),
    metrics = el('metrics');
  const api = el<HTMLSelectElement>('api'),
    quality = el<HTMLSelectElement>('quality');
  const swap = el<HTMLButtonElement>('swap');
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
  const descriptions = {
    '2d': '正交精灵 · 点击图案，点击空白取消选择',
    layers: '正交叠层 · 点击交叠处，交换前后层后再试',
    mesh: '透视网格 · 点击立方体的正面、顶面或侧面',
  };
  const params = new URLSearchParams(location.search);
  if (params.get('backend') === 'webgpu') api.value = 'webgpu';
  let mode: Dimension = '2d';
  let active: AbortController | undefined;
  function tier(): QualityTier {
    return quality.value === 'performance'
      ? 'performance'
      : quality.value === 'quality'
        ? 'quality'
        : 'balanced';
  }
  function resetHit(id = '') {
    hit.dataset['id'] = id;
    hit.textContent = id === 'red' ? '已选 · 朱红' : id === 'blue' ? '已选 · 靛蓝' : '未选择';
  }
  async function mount() {
    active?.abort();
    const owner = (active = new AbortController());
    const signal = owner.signal;
    stage.dataset['state'] = 'loading';
    label.textContent = '初始化中';
    label.title = '';
    metrics.textContent = '';
    swap.hidden = mode !== 'layers';
    swap.disabled = true;
    el('description').textContent = descriptions[mode];
    for (const button of buttons)
      button.setAttribute('aria-pressed', String(button.dataset['mode'] === mode));
    resetHit();
    const initial = document.createElement('canvas');
    initial.id = 'surface';
    initial.setAttribute('aria-label', '点选场景中的对象');
    stage.replaceChildren(initial);
    const engine = new Engine({
      config: {
        qualityTier: tier(),
        initialViewport: measureCanvasViewport(initial),
        logLevel: LogLevel.Warn,
      },
    });
    signal.addEventListener('abort', () => engine.dispose(), { once: true });
    try {
      engine
        .registerModule(new InputModule())
        .registerModule(
          exampleBackend(initial, label, api.value === 'webgpu', { signal, singleSample: true }),
        )
        .registerModule(new RendererModule());
      await engine.initialize();
      if (signal.aborted) return;
      const canvas = el<HTMLCanvasElement>('surface');
      const renderer = engine.resolve(RENDERER_TOKEN);
      const scene = createDimensionScene(renderer, mode);
      const input = engine.resolve(INPUT_TOKEN);
      const unbind = bindDomInput(canvas, window, input, { preventContextMenu: true });
      signal.addEventListener('abort', unbind, { once: true });

      // Only redraw on interaction, resize or restoration. No idle animation loop.
      function draw() {
        if (signal.aborted || renderer.backend.isContextLost) return;
        const vp = engine.getViewport();
        const calls = scene.draw(vp);
        metrics.textContent =
          vp.physicalWidth + ' × ' + vp.physicalHeight + ' px · ' + calls + ' draws';
      }
      function resize() {
        if (signal.aborted) return;
        engine.resizeViewport(measureCanvasViewport(canvas));
        draw();
      }
      function applyQuality() {
        engine.setQualityTier(tier());
        draw();
      }
      const off = renderer.backend.onContextRestored(() => {
        scene.refreshHandles();
        draw();
      });
      signal.addEventListener('abort', off, { once: true });
      canvas.addEventListener(
        'pointerup',
        (event) => {
          const point = input.getPointer(event.pointerId);
          if (point?.justReleased) {
            resetHit(scene.pick(point.x, point.y, engine.getViewport()));
            draw();
          }
          input.endFrame();
        },
        { signal },
      );
      quality.addEventListener('change', applyQuality, { signal });
      swap.addEventListener(
        'click',
        () => {
          scene.swap();
          resetHit();
          draw();
        },
        { signal },
      );
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      signal.addEventListener('abort', () => observer.disconnect(), { once: true });
      window.addEventListener('resize', resize, { signal });
      if (engine.getQualityProfile().tier !== tier()) engine.setQualityTier(tier());
      resize();
      swap.disabled = false;
      stage.dataset['state'] = 'ready';
    } catch (error) {
      if (signal.aborted) return;
      owner.abort();
      stage.dataset['state'] = 'error';
      label.textContent = '加载失败';
      metrics.textContent = String(error);
      console.error(error);
    }
  }
  for (const button of buttons)
    button.addEventListener('click', () => {
      const value = button.dataset['mode'];
      if (value === '2d' || value === 'layers' || value === 'mesh') {
        mode = value;
        void mount();
      }
    });
  api.addEventListener('change', () => void mount());
  el('reload').addEventListener('click', () => void mount());
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) active?.abort();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void mount();
  });
  void mount();
}
startLab();
