import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { RENDERER_TOKEN, RendererModule } from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { RideMotion, type Era } from './motion';
import { createStage } from './stage';

function el<T extends HTMLElement = HTMLElement>(id: string) {
  const node = document.querySelector<T>('#' + id);
  if (!node) throw Error('Missing ' + id);
  return node;
}

function measure(): ViewportInput {
  const rect = el('surface').getBoundingClientRect();
  const css = getComputedStyle(document.documentElement);
  const inset = (key: string) => parseFloat(css.getPropertyValue('--' + key)) || 0;
  return {
    logicalWidth: Math.max(1, rect.width),
    logicalHeight: Math.max(1, rect.height),
    devicePixelRatio: window.devicePixelRatio || 1,
    safeArea: {
      left: inset('left'),
      right: inset('right'),
      top: inset('top'),
      bottom: inset('bottom'),
    },
  };
}

async function boot() {
  const owner = new AbortController(),
    signal = owner.signal;
  const params = new URLSearchParams(location.search);
  const initial = measure();
  const engine = new Engine({
    config: {
      qualityTier: initial.logicalWidth < 780 ? 'balanced' : 'quality',
      logLevel: LogLevel.Warn,
      initialViewport: initial,
      dynamicResolutionEnabled: false,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => requestAnimationFrame(cb),
      (id) => cancelAnimationFrame(id),
    ),
  });
  const rides = {
    rock: RideMotion.story('rock'),
    brass: RideMotion.story('brass'),
    coast: RideMotion.story('coast'),
  };
  let era: Era = params.get('era') === 'brass' ? 'brass' : 'rock';
  let chapterStart = 0;
  let orbit = false;
  function storyTime() {
    if (orbit) return 58 + rides.coast.travelTime - chapterStart;
    return era === 'coast'
      ? 43 + rides.coast.travelTime - chapterStart
      : era === 'brass'
        ? 28 + rides.brass.travelTime - chapterStart
        : rides.rock.travelTime;
  }
  function seek(seconds: number) {
    orbit = false;
    rides.rock.reset();
    rides.brass.reset();
    rides.coast.reset();
    rides.rock.advance(seconds, 48);
    rides.brass.advance(seconds, 48);
    rides.coast.advance(seconds, 48);
    rpm.valueAsNumber = shown = 48;
    reading.textContent = '48';
  }
  function chapter() {
    return storyTime() >= 58 - 1e-9
      ? 'orbit'
      : storyTime() >= 43 - 1e-9
        ? 'coast'
        : storyTime() >= 28 - 1e-9
          ? 'brass'
          : rides.rock.travelTime >= 14 - 1e-9
            ? 'ink'
            : 'rock';
  }
  function highlight() {
    const name = chapter();
    document.body.dataset.era = name;
    const flying = name === 'orbit';
    el('rate-label').textContent = flying ? '推力' : '踏频';
    el('rate-unit').textContent = flying ? '%' : 'RPM';
    rpm.setAttribute('aria-label', flying ? '目标推力' : '目标踏频');
    rpm.setAttribute(
      'aria-valuetext',
      flying ? Math.round((100 * rpm.valueAsNumber) / 96) + '%' : rpm.value + ' RPM',
    );
    reading.textContent = String(flying ? Math.round((100 * shown) / 96) : shown);
    for (const id of ['rock', 'ink', 'brass', 'coast', 'orbit'])
      el(id).setAttribute('aria-pressed', String(id === name));
  }
  let paused = params.get('paused') === '1',
    slow = false;
  let stage: Awaited<ReturnType<typeof createStage>> | undefined;
  const rpm = el<HTMLInputElement>('rpm'),
    reading = el('reading');
  let shown = 48;
  rpm.addEventListener('input', highlight, { signal });
  if (params.get('era') === 'ink') seek(14);
  if (era === 'brass') {
    seek(28);
    chapterStart = rides.brass.travelTime;
  }
  if (params.get('era') === 'coast') {
    seek(43);
    era = 'coast';
    chapterStart = rides.coast.travelTime;
  }
  if (params.get('era') === 'orbit') {
    seek(58);
    era = 'coast';
    orbit = true;
    chapterStart = rides.coast.travelTime;
  }
  let timeout = 0;
  const wake = () => {
    clearTimeout(timeout);
    document.body.classList.remove('idle');
    if (!paused && !document.body.classList.contains('clean')) {
      timeout = window.setTimeout(() => {
        if (!document.querySelector(':focus-visible')) document.body.classList.add('idle');
      }, 3000);
    }
  };
  const redraw = () => stage?.invalidate();
  function advance(dt: number) {
    if (!stage || stage.lost()) return;
    const target = rpm.valueAsNumber;
    const before = chapter();
    rides.rock.advance(dt, target);
    rides.brass.advance(dt, target);
    rides.coast.advance(dt, target);
    if (storyTime() >= 76 - 1e-9) {
      const extra = storyTime() - 76;
      rides.rock.wrap(extra);
      rides.brass.wrap(extra);
      rides.coast.wrap(extra);
      era = 'rock';
      orbit = false;
    }
    if (before !== chapter()) highlight();
    const value = Math.round(rides[era].rpm);
    if (value !== shown) {
      shown = value;
      reading.textContent = String(chapter() === 'orbit' ? Math.round((100 * value) / 96) : value);
    }
    redraw();
  }
  function updateUi() {
    highlight();
    el('play').setAttribute('aria-label', paused ? '播放' : '暂停');
    document.body.classList.toggle('paused', paused);
    el('slow').setAttribute('aria-pressed', String(slow));
    wake();
    redraw();
  }
  function dispose() {
    owner.abort();
    clearTimeout(timeout);
    engine.dispose();
  }
  window.addEventListener(
    'pagehide',
    (ev) => {
      if (!ev.persisted) dispose();
    },
    { signal },
  );
  if (import.meta.hot) import.meta.hot.dispose(dispose);
  try {
    engine
      .registerModule(
        exampleBackend(
          el<HTMLCanvasElement>('surface'),
          el('backend'),
          params.get('backend') !== 'webgl2',
          { signal, singleSample: true },
        ),
      )
      .registerModule(new RendererModule())
      .registerModule({
        name: 'ride',
        requires: [RENDERER_TOKEN],
        async initialize(ctx) {
          stage = await createStage(ctx, signal);
        },
        update(dt) {
          if (!paused) advance(slow ? dt * 0.25 : dt);
        },
        render() {
          stage?.draw(rides.rock, rides.brass, rides.coast, storyTime());
        },
        dispose() {
          stage?.dispose();
          stage = undefined;
        },
      });
    await engine.initialize();
    signal.throwIfAborted();
    const canvas = el<HTMLCanvasElement>('surface');
    const resize = () => {
      engine.resizeViewport(measure());
      redraw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    window.addEventListener('resize', resize, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden && engine.state === 'running') engine.pause();
        else if (!document.hidden && engine.state === 'paused') {
          engine.resume();
          redraw();
        }
      },
      { signal },
    );

    const actions: Record<string, () => void> = {
      restart() {
        era = 'rock';
        seek(0);
      },
      ink() {
        era = 'rock';
        seek(14);
      },
      rock() {
        orbit = false;
        if (rides.rock.travelTime >= 12) seek(0);
        era = 'rock';
      },
      orbit() {
        chapterStart = rides.coast.travelTime;
        era = 'coast';
        orbit = true;
      },
      coast() {
        orbit = false;
        chapterStart = rides.coast.travelTime;
        era = 'coast';
      },
      brass() {
        orbit = false;
        chapterStart = rides.brass.travelTime;
        era = 'brass';
      },
      play() {
        paused = !paused;
      },
      step() {
        paused = true;
        advance(1 / 30);
      },
      slow() {
        slow = !slow;
      },
      clean() {
        document.body.classList.toggle('clean');
      },
      full() {
        const action = document.fullscreenElement
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen();
        void action.catch(() => {
          el('full').hidden = true;
        });
      },
    };
    if (!document.fullscreenEnabled) el('full').hidden = true;
    for (const [id, run] of Object.entries(actions)) {
      el(id).addEventListener(
        'click',
        () => {
          run();
          updateUi();
        },
        { signal },
      );
    }
    const keys = new Map([
      ['KeyP', 'play'],
      ['KeyR', 'restart'],
      ['Space', 'play'],
      ['Digit1', 'rock'],
      ['Digit2', 'ink'],
      ['Digit3', 'brass'],
      ['Digit4', 'coast'],
      ['Digit5', 'orbit'],
      ['Period', 'step'],
      ['KeyS', 'slow'],
      ['KeyF', 'full'],
      ['KeyH', 'clean'],
    ]);
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
        const id = keys.get(event.code);
        if (id) {
          event.preventDefault();
          if (!event.repeat || id === 'step') el(id).click();
        } else if (
          (event.code === 'ArrowLeft' || event.code === 'ArrowRight') &&
          event.target !== rpm
        ) {
          event.preventDefault();
          rpm.valueAsNumber += event.code === 'ArrowLeft' ? -4 : 4;
          highlight();
          wake();
        }
      },
      { signal },
    );
    canvas.addEventListener(
      'click',
      () => {
        document.body.classList.remove('clean');
        wake();
      },
      { signal },
    );
    document.addEventListener('pointermove', wake, { signal });
    document.addEventListener('pointerdown', wake, { signal });
    document.addEventListener('focusin', wake, { signal });
    document.addEventListener('focusout', wake, { signal });
    resize();
    updateUi();
    engine.render();
    document.body.dataset.state = 'ready';
    engine.start();
  } catch (error) {
    if (signal.aborted) return;
    dispose();
    document.body.dataset.state = 'error';
    el('status').textContent = '启动失败 · ' + String(error);
    console.error(error);
  }
}
void boot();
