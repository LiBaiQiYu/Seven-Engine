import './style.css';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { AUDIO_TOKEN, AudioModule, WebAudioBackend } from '@ure/audio';
import { RENDERER_TOKEN, RendererModule } from '@ure/renderer-core/pipeline';
import { getFeatherParams } from '@ure/renderer-core/experimental';
import { Vector3 } from '@ure/math';
import { exampleBackend } from '../../example-backend';
import { PALETTES } from './bird/palettes';
import { GRIP_X } from './scene/branch';
import { createFeatherBirdSound, type FeatherBirdSound } from './scene/sound';
import { createStage, type Stage, type ToneMappingSetting } from './scene/stage';
import { createSettings, type Setting } from './ui/settings';
import {
  UI_TEXT,
  applyDocumentLang,
  applyLocalizedAttributes,
  bi,
  pickText,
  persistLang,
  readInitialLang,
  type Lang,
} from './i18n';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

function currentCanvas(): HTMLCanvasElement {
  return el<HTMLCanvasElement>('surface');
}

function measure(): ViewportInput {
  const rect = currentCanvas().getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, rect.width || window.innerWidth),
    logicalHeight: Math.max(1, rect.height || window.innerHeight),
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t: number): number => t * t * (3 - 2 * t);

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const owner = new AbortController();
  const signal = owner.signal;
  const status = el('status');
  const statsEl = el('stats');
  const paletteSel = el<HTMLSelectElement>('palette');
  for (let i = 0; i < PALETTES.length; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = PALETTES[i]?.name ?? `Palette ${i}`;
    paletteSel.append(opt);
  }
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

  let stage: Stage | null = null;
  let sound: FeatherBirdSound | null = null;
  let soundEnabled = true;
  const listenerPos = new Vector3();
  const listenerFwd = new Vector3(0, 0, -1);
  const listenerUp = new Vector3(0, 1, 0);
  const bugPos = new Vector3();
  const bugVel = new Vector3();
  let surfaceEl: HTMLCanvasElement | null = null;
  const introCanvas = el<HTMLCanvasElement>('intro');
  const introCtx = introCanvas.getContext('2d');
  introCanvas.style.opacity = '0';
  let drawingMode = params.has('drawing');
  let sketchVisible = !params.has('nointro') || drawingMode;
  let revealed = false;
  let revealActive = false;
  let revealPending = false;
  let revealWarmup = 0;
  let pendingCapture = false;
  let captureAttempts = 0;
  let revealAt = 0;
  let firstSketchAt = 0;
  let pendingBranchReady: Promise<boolean> = Promise.resolve(false);
  let colorPrewarm: Promise<void> = Promise.resolve();
  let colorPrewarmOk = false;
  let paused = false;
  let demoOn = false;
  let demoT = 0;
  let demoNext = 0;
  const getStage = (): Stage | null => stage;
  const getSurface = (): HTMLCanvasElement | null => surfaceEl;
  let currentLang: Lang = readInitialLang(params);
  applyDocumentLang(currentLang);
  type StatusKey = 'loading' | 'geometry' | 'branch' | 'shaders' | 'reveal';
  let statusKey: StatusKey | null = 'loading';
  let loadPct = 6;
  const statusLabel = el('status-label');
  const statusPctEl = el('status-pct');
  const statusFillEl = el('status-fill');
  let settingsUi: ReturnType<typeof createSettings> | null = null;
  const langButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-set-lang]'));

  const renderStatus = (): void => {
    if (document.body.dataset.state === 'error') return;
    if (!statusKey) {
      status.hidden = true;
      return;
    }
    status.hidden = false;
    statusLabel.textContent = pickText(UI_TEXT[statusKey], currentLang);
    const pct = Math.max(0, Math.min(100, Math.round(loadPct)));
    statusPctEl.textContent = `${pct}%`;
    statusFillEl.style.width = `${pct}%`;
  };
  const setLoadProgress = (pct: number, key: StatusKey): void => {
    if (pct > loadPct) loadPct = Math.min(100, pct);
    statusKey = key;
    renderStatus();
  };
  const syncSoundButton = (): void => {
    const btn = document.getElementById('btn-sound');
    if (!btn) return;
    const label = pickText(soundEnabled ? UI_TEXT.mute : UI_TEXT.unmute, currentLang);
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', `${label} (M)`);
  };
  const syncFsLabel = (): void => {
    const fs = document.querySelector<HTMLButtonElement>('.fs');
    if (!fs) return;
    const clean = document.body.classList.contains('clean');
    const label = pickText(clean ? UI_TEXT.showUi : UI_TEXT.hideUi, currentLang);
    fs.setAttribute('aria-label', label);
    fs.setAttribute('title', `${label} (U)`);
  };
  const applyLang = (lang: Lang, persist: boolean): void => {
    currentLang = lang;
    applyDocumentLang(lang);
    document.title = pickText(UI_TEXT.title, lang);
    for (const btn of langButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.setLang === lang));
    }
    applyLocalizedAttributes(lang);
    renderStatus();
    syncSoundButton();
    syncFsLabel();
    settingsUi?.setLanguage(lang);
    (window as unknown as Record<string, unknown>).__lang = lang;
    if (persist) persistLang(lang);
  };
  for (const btn of langButtons) {
    btn.addEventListener(
      'click',
      () => {
        const next: Lang = btn.dataset.setLang === 'en' ? 'en' : 'zh-CN';
        applyLang(next, true);
        btn.blur();
      },
      { signal },
    );
  }
  applyLang(currentLang, false);
  document.body.classList.add('intro');
  if (sketchVisible) document.body.classList.add('sketch');

  const markSketchFrame = (): void => {
    if (!firstSketchAt) {
      firstSketchAt = performance.now();
      (window as unknown as Record<string, unknown>).__introDrawn = true;
    }
  };

  const startRevealFade = (): void => {
    if (!stage) return;
    if (surfaceEl) surfaceEl.style.opacity = '1';
    loadPct = 100;
    statusKey = null;
    renderStatus();
    document.body.classList.remove('intro');
    document.body.classList.add('sketch');
    document.body.dataset.state = 'ready';
    revealed = true;
    revealPending = false;
    revealActive = true;
    revealAt = performance.now();
    if (stage.hasLiveReveal) {
      introCanvas.style.opacity = '0';
      stage.setReveal(0);
      stage.setCameraFrozen(false);
    }
  };

  /**
   * Holds the captured sketch on the 2D overlay and renders the colour scene behind it for a
   * couple of frames. This creates/caches shaders and pipelines (a long first-frame stall on
   * WebGPU) before the fade begins, mimicking the reference `post.prerender` warm-up.
   */
  const beginRevealWarmup = (): void => {
    if (!stage) return;
    if (surfaceEl) surfaceEl.style.opacity = '1';
    introCanvas.style.opacity = '1';
    stage.setSketchMode(false);
    stage.setCameraFrozen(true);
    sketchVisible = false;
    revealWarmup = colorPrewarmOk ? 2 : 8;
  };

  const captureSketchForReveal = (): void => {
    const surface = getSurface() ?? currentCanvas();
    if (!stage || !introCtx) {
      beginRevealWarmup();
      return;
    }
    const w = Math.max(1, surface.width);
    const h = Math.max(1, surface.height);
    if (stage.backendId !== 'webgpu') {
      introCanvas.width = w;
      introCanvas.height = h;
      introCtx.setTransform(1, 0, 0, 1, 0, 0);
      introCtx.clearRect(0, 0, w, h);
      let ok = false;
      try {
        introCtx.drawImage(surface, 0, 0, w, h);
        const mid = introCtx.getImageData(w >> 1, h >> 1, 1, 1).data;
        ok = (mid[0] ?? 0) + (mid[1] ?? 0) + (mid[2] ?? 0) > 0;
      } catch {
        ok = false;
      }
      if (ok) {
        beginRevealWarmup();
        return;
      }
    }
    let url = '';
    try {
      url = surface.toDataURL('image/png');
    } catch {
      url = '';
    }
    if (!url) {
      beginRevealWarmup();
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (!introCtx) {
        beginRevealWarmup();
        return;
      }
      introCanvas.width = Math.max(1, img.naturalWidth || w);
      introCanvas.height = Math.max(1, img.naturalHeight || h);
      introCtx.setTransform(1, 0, 0, 1, 0, 0);
      introCtx.clearRect(0, 0, introCanvas.width, introCanvas.height);
      try {
        introCtx.drawImage(img, 0, 0);
      } catch {
        /* keep blank; reveal still completes */
      }
      let blank = false;
      try {
        const mid = introCtx.getImageData(
          introCanvas.width >> 1,
          introCanvas.height >> 1,
          1,
          1,
        ).data;
        blank = (mid[0] ?? 0) + (mid[1] ?? 0) + (mid[2] ?? 0) === 0;
      } catch {
        blank = false;
      }
      if (blank && captureAttempts < 3) {
        captureAttempts++;
        pendingCapture = true;
        return;
      }
      beginRevealWarmup();
    };
    img.onerror = () => beginRevealWarmup();
    img.src = url;
  };

  const tickReveal = (now: number): void => {
    if (!revealActive) return;
    const t = clamp01((now - revealAt) / 1600);
    const k = smooth(t);
    if (stage?.hasLiveReveal) {
      stage.setReveal(k);
    } else {
      introCanvas.style.opacity = String(1 - k);
    }
    if (t >= 1) {
      revealActive = false;
      introCanvas.style.opacity = '0';
      sketchVisible = false;
      document.body.classList.remove('sketch');
      stage?.setReveal(1);
      stage?.setCameraFrozen(false);
      if (params.has('demo') && !demoOn) setDemo(true);
    }
  };

  const setDrawing = (on: boolean): void => {
    if (!stage) return;
    if (!revealed) {
      drawingMode = on;
      sketchVisible = on || document.body.classList.contains('intro');
      el('btn-wire').classList.toggle('active', on);
      document.body.classList.toggle('drawing', on);
      if (on) {
        stage.setSketchMode(true);
        stage.setCameraFrozen(false);
      }
      return;
    }
    if (revealActive || revealPending) {
      revealActive = false;
      revealPending = false;
      revealWarmup = 0;
      pendingCapture = false;
      stage.setCameraFrozen(false);
    }
    drawingMode = on;
    sketchVisible = on;
    document.body.classList.remove('intro');
    document.body.classList.toggle('drawing', on);
    document.body.classList.toggle('sketch', on);
    el('btn-wire').classList.toggle('active', on);
    stage.setSketchMode(on);
    stage.setCameraFrozen(false);
    introCanvas.style.opacity = '0';
    if (surfaceEl) surfaceEl.style.opacity = '1';
  };

  const setPaused = (on: boolean): void => {
    paused = on;
    stage?.setPaused(on);
    sound?.setPaused(on);
    document.body.classList.toggle('paused', on);
    const btn = document.getElementById('btn-pause');
    if (btn) btn.classList.toggle('active', on);
  };

  const setSoundEnabled = (on: boolean): void => {
    soundEnabled = on;
    sound?.setEnabled(on);
    if (on) sound?.unlock();
    const btn = document.getElementById('btn-sound');
    if (btn) {
      btn.classList.toggle('active', on);
      btn.classList.toggle('is-muted', !on);
    }
    syncSoundButton();
  };

  const toggleHeadWire = (): void => {
    const s = getStage();
    if (!s) return;
    s.setHeadWire(!s.headWire);
  };

  const toggleClean = (): void => {
    document.body.classList.toggle('clean');
    syncFsLabel();
  };

  const demoAt = new Vector3();
  type DemoStep = [at: number, run: () => unknown];
  const inReach = (): Vector3 => {
    const s = getStage();
    if (!s) return demoAt.set(0, 1, 0);
    return s.inReachPoint(demoAt);
  };
  const DEMO: DemoStep[] = [
    [0.4, () => getStage()?.bird.ruffle('shake')],
    [
      3,
      () => {
        getStage()?.insects.spawn(inReach(), true);
      },
    ],
    [10.5, () => getStage()?.bird.sing(2.2)],
    [13.5, () => getStage()?.bird.lick(0.65, 3)],
    [15, () => getStage()?.bird.hopBy(0.26)],
    [17.5, () => getStage()?.bird.sing(1.6)],
    [
      20,
      () => {
        getStage()?.ambient.flyBy(true);
      },
    ],
    [22.5, () => getStage()?.bird.hopTo(GRIP_X)],
    [
      24.5,
      () => {
        getStage()?.spawnSeedAhead();
      },
    ],
    [
      30,
      () => {
        const b = getStage()?.bird;
        if (!b || b.busy) return false;
        b.ruffle('puff', 0.6);
        return true;
      },
    ],
    [32, () => getStage()?.bird.sing(1.4)],
  ];
  const DEMO_END = 35;
  function setDemo(on: boolean): void {
    if (!getStage()) return;
    demoOn = on;
    demoT = 0;
    demoNext = 0;
    document.body.classList.toggle('demo', on);
    const btn = document.getElementById('btn-demo');
    if (btn) btn.classList.toggle('active', on);
    if (on && paused) setPaused(false);
  }
  const updateDemo = (dt: number): void => {
    if (!demoOn) return;
    demoT += dt;
    while (demoNext < DEMO.length) {
      const step = DEMO[demoNext];
      if (!step) break;
      const [at, run] = step;
      if (demoT < at) break;
      if (run() === false && demoT - at < 4) break;
      demoNext++;
    }
    if (demoT > DEMO_END) setDemo(false);
  };

  const applyQuery = (s: Stage): void => {
    const b = s.bird;
    const num = (k: string) => (params.has(k) ? Number(params.get(k)) : null);
    if (params.has('quiet')) b.mind.quiet = true;
    const pal = num('palette');
    if (pal !== null && Number.isFinite(pal)) {
      const idx = Math.max(0, Math.min(PALETTES.length - 1, Math.round(pal)));
      b.setPalette(idx);
    }
    const pose = params.get('pose');
    const poses: Record<string, [number, number, number]> = {
      front: [0, 22, 0],
      profile: [88, 16, 0],
      up: [10, 40, 8],
      back: [-110, 10, 0],
      three: [38, 20, -4],
    };
    if (pose && poses[pose]) b.mind.pinGaze = poses[pose] ?? null;
    const gaze = params.get('gaze');
    if (gaze) {
      const parts = gaze.split(',').map(Number);
      b.mind.pinGaze = [
        Number.isFinite(parts[0]) ? (parts[0] ?? 0) : 0,
        Number.isFinite(parts[1]) ? (parts[1] ?? 0) : 0,
        Number.isFinite(parts[2]) ? (parts[2] ?? 0) : 0,
      ];
    }
    const jaw = num('jaw');
    const tongue = num('tongue');
    const arousal = num('arousal');
    const fluff = num('fluff');
    const spread = num('spread');
    const fan = num('fan');
    const blink = num('blink');
    if (
      jaw !== null ||
      tongue !== null ||
      arousal !== null ||
      fluff !== null ||
      spread !== null ||
      fan !== null ||
      blink !== null
    ) {
      const before = b.onPose;
      b.onPose = (p, m) => {
        before?.(p, m);
        if (jaw !== null && Number.isFinite(jaw)) p.jaw = jaw;
        if (tongue !== null && Number.isFinite(tongue)) p.tongueOut = tongue;
        if (arousal !== null && Number.isFinite(arousal)) m.arousal = m.baseline = arousal;
        if (fluff !== null && Number.isFinite(fluff)) p.fluff = fluff;
        if (spread !== null && Number.isFinite(spread)) {
          p.wing.L.spread = spread;
          p.wing.R.spread = spread;
        }
        if (fan !== null && Number.isFinite(fan)) p.tailFan = fan;
        if (blink !== null && Number.isFinite(blink)) {
          p.nict = blink;
          p.lidLower = blink;
          p.lidUpper = blink;
        }
      };
    }
    if (params.has('noflash')) {
      const f = getFeatherParams(b.featherMaterial);
      if (f) {
        f.flash = 0;
        f.glint = 0;
      }
    }
    const doAct = params.get('do');
    if (doAct) {
      const sideParam = params.get('side');
      for (const act of doAct.split(',')) {
        if (act === 'preen') b.preen(sideParam === 'L' ? 'L' : sideParam === 'R' ? 'R' : undefined);
        else if (act === 'ruffle') b.ruffle();
        else if (act === 'sing') b.sing(2.2);
        else if (act === 'lick') b.lick();
        else if (act === 'startle') b.startle(1);
        else if (act === 'flee') b.flee();
        else if (act === 'hop') b.hopBy(0.22);
      }
    }
    (window as unknown as Record<string, unknown>).__bird = b;
    (window as unknown as Record<string, unknown>).__stage = s;
  };

  try {
    engine
      .registerModule(
        exampleBackend(currentCanvas(), el('backend'), params.get('backend') !== 'webgl2', {
          signal,
        }),
      )
      .registerModule(new RendererModule())
      .registerModule(new AudioModule(new WebAudioBackend({ initialMasterVolume: 0.75 })))
      .registerModule({
        name: 'feather-bird',
        requires: [RENDERER_TOKEN, AUDIO_TOKEN],
        initialize: async (ctx) => {
          const renderer = ctx.resolve(RENDERER_TOKEN);
          const audio = ctx.resolve(AUDIO_TOKEN);
          const canvas = currentCanvas();
          // Let the paper/grid loading screen paint before the geometry build blocks.
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          stage = createStage(renderer, canvas, {
            viewport: ctx.getViewport(),
            debugView:
              params.get('debug') === 'normals'
                ? 'normals'
                : params.get('debug') === 'depth'
                  ? 'depth'
                  : 'none',
            useProceduralBranch: params.has('procbranch'),
            usePost: !params.has('nopost'),
            still: params.has('still'),
            hideBirdFuzz: params.has('nofuzz'),
            hideFeathers: params.has('skin'),
            onStatus: (text) => {
              if (text === '生成羽毛几何中…') {
                setLoadProgress(10, 'geometry');
              } else if (text === 'ready') {
                statusKey = null;
                renderStatus();
              } else if (text) {
                status.hidden = false;
                statusLabel.textContent = text;
              }
            },
            onProgress: (fraction, phase) => {
              const pct = Math.max(8, Math.min(96, Math.round(fraction * 100)));
              if (phase === 'ready') {
                loadPct = 100;
                statusKey = null;
                renderStatus();
              } else {
                setLoadProgress(pct, phase);
              }
            },
            onStats: (s) => {
              const set = (id: string, value: string): void => {
                const node = document.getElementById(id);
                if (node) node.textContent = value;
              };
              set('stat-fps', String(s.fps));
              set('stat-tris', s.triangles.toLocaleString('en-US'));
              set('stat-draws', String(s.drawCalls));
              statsEl.setAttribute(
                'aria-label',
                `${s.fps} FPS · ${s.triangles} tris · ${s.drawCalls} draws`,
              );
            },
            onPaletteChanged: (index) => {
              paletteSel.value = String(index);
              (window as unknown as Record<string, unknown>).__palette = index;
            },
          });
          surfaceEl = canvas;
          applyQuery(stage);
          const info = stage;
          sound = createFeatherBirdSound(audio, info.bird, {
            initialEnabled: soundEnabled,
            initialVolume: 0.75,
            initialAmbience: 0.55,
          });
          (window as unknown as Record<string, unknown>).__sound = sound;
          const unlockAudio = (): void => {
            sound?.unlock();
          };
          window.addEventListener('pointerdown', unlockAudio, { signal, capture: true });
          window.addEventListener('keydown', unlockAudio, { signal, capture: true });
          pendingBranchReady = info.branchReady;
          info.setSketchMode(sketchVisible);
          colorPrewarm = info.prewarmColorScene(signal).then((r) => {
            colorPrewarmOk = !r.cancelled && r.failedPipelines === 0;
            setLoadProgress(88, 'shaders');
          });
          if (surfaceEl) surfaceEl.style.opacity = '1';
          introCanvas.style.opacity = '0';
          paletteSel.value = String(info.bird.paletteIndex);

          paletteSel.addEventListener(
            'change',
            () => {
              info.bird.setPalette(Number(paletteSel.value));
            },
            { signal },
          );
          const bindBtn = (id: string, fn: () => void): void => {
            const btn = el<HTMLButtonElement>(id);
            btn.addEventListener(
              'click',
              () => {
                fn();
                btn.blur();
              },
              { signal },
            );
          };
          bindBtn('btn-preen', () => info.bird.preen());
          bindBtn('btn-ruffle', () => info.bird.ruffle());
          bindBtn('btn-sing', () => info.bird.sing(2.2));
          bindBtn('btn-lick', () => info.bird.lick());
          bindBtn('btn-startle', () => info.bird.startle(1));
          bindBtn('btn-seed', () => info.spawnSeedAhead());
          bindBtn('btn-gnat', () => info.letOneIn());
          bindBtn('btn-flee', () => info.bird.flee());
          bindBtn('btn-turn', () => info.turnAround());
          bindBtn('btn-demo', () => setDemo(!demoOn));
          bindBtn('btn-pause', () => setPaused(!paused));
          bindBtn('btn-reset', () => info.resetCamera());
          bindBtn('btn-wire', () => setDrawing(!drawingMode));
          bindBtn('btn-sound', () => setSoundEnabled(!soundEnabled));

          const aboutLayer = el<HTMLDivElement>('about-layer');
          const aboutOpen = el<HTMLButtonElement>('about-open');
          const aboutClose = el<HTMLButtonElement>('about-close');
          const setAbout = (on: boolean): void => {
            aboutLayer.hidden = !on;
            aboutOpen.setAttribute('aria-expanded', String(on));
            document.body.classList.toggle('about-open', on);
            if (on) aboutClose.focus();
          };
          aboutOpen.setAttribute('aria-expanded', 'false');
          aboutOpen.addEventListener('click', () => setAbout(true), { signal });
          aboutClose.addEventListener('click', () => setAbout(false), { signal });
          aboutLayer.addEventListener(
            'click',
            (ev) => {
              if (ev.target === aboutLayer) setAbout(false);
            },
            { signal },
          );
          window.addEventListener(
            'keydown',
            (ev) => {
              if (ev.key === 'Escape' && !aboutLayer.hidden) setAbout(false);
            },
            { signal },
          );

          // --- settings workbench -------------------------------------------------
          const featherParams = getFeatherParams(info.bird.featherMaterial);
          const flash0 = featherParams?.flash ?? 1;
          const glint0 = featherParams?.glint ?? 1;
          const toneMap: Record<string, ToneMappingSetting> = {
            ACES: 'aces',
            Reinhard: 'reinhard',
            None: 'none',
          };
          const settingsItems: Setting[] = [
            { kind: 'heading', label: bi('相机', 'Camera') },
            {
              kind: 'range',
              key: 'shake',
              label: bi('手持晃动', 'Camera shake'),
              value: 2.05,
              min: 0,
              max: 3.5,
              step: 0.05,
              set: (v) => info.setShake(v),
            },
            {
              kind: 'range',
              key: 'dof',
              label: bi('景深', 'Depth of field'),
              value: 85,
              min: 0,
              max: 260,
              step: 5,
              set: (v) => info.setDofAperture(v),
            },
            {
              kind: 'range',
              key: 'exposure',
              label: bi('曝光', 'Exposure'),
              value: 1.16,
              min: 0.8,
              max: 2.4,
              step: 0.05,
              set: (v) => info.setExposure(v),
            },
            { kind: 'heading', label: bi('画面', 'Image') },
            {
              kind: 'select',
              key: 'tonemap',
              label: bi('色调映射', 'Tone mapping'),
              value: 'ACES',
              options: Object.keys(toneMap),
              set: (v) => info.setToneMapping(toneMap[v] ?? 'aces'),
            },
            {
              kind: 'range',
              key: 'contrast',
              label: bi('对比度', 'Contrast'),
              value: 1.03,
              min: 0.6,
              max: 1.4,
              step: 0.01,
              set: (v) => info.setContrast(v),
            },
            {
              kind: 'range',
              key: 'sat',
              label: bi('饱和度', 'Saturation'),
              value: 0.92,
              min: 0.3,
              max: 1.4,
              step: 0.01,
              set: (v) => info.setSaturation(v),
            },
            { kind: 'heading', label: bi('鸟', 'Bird') },
            {
              kind: 'toggle',
              key: 'follow',
              label: bi('跟随指针', 'Follow pointer'),
              value: true,
              set: (v) => info.setFollowPointer(v),
            },
            {
              kind: 'range',
              key: 'mood',
              label: bi('平静 · 警觉', 'Calm · Alert'),
              value: 0.32,
              min: 0,
              max: 1,
              step: 0.01,
              set: (v) => {
                info.bird.mind.baseline = v;
              },
            },
            {
              kind: 'range',
              key: 'flash',
              label: bi('喉盾闪光', 'Gorget flash'),
              value: 1,
              min: 0,
              max: 2,
              step: 0.05,
              set: (v) => {
                if (!featherParams) return;
                featherParams.flash = flash0 * v;
                featherParams.glint = glint0 * v;
              },
            },
            {
              kind: 'toggle',
              key: 'fuzz',
              label: bi('绒羽与苔藓茸毛', 'Fuzz & moss shells'),
              value: true,
              set: (v) => info.setFuzzVisible(v),
            },
            {
              kind: 'range',
              key: 'give',
              label: bi('树枝弹性', 'Twig softness'),
              value: 1,
              min: 0,
              max: 3,
              step: 0.05,
              set: (v) => info.setTwigGive(v),
            },
            { kind: 'heading', label: bi('声音', 'Audio') },
            {
              kind: 'toggle',
              key: 'sound',
              label: bi('空间声音', 'Spatial audio'),
              value: true,
              set: (v) => setSoundEnabled(v),
            },
            {
              kind: 'range',
              key: 'volume',
              label: bi('主音量', 'Master volume'),
              value: 0.75,
              min: 0,
              max: 1,
              step: 0.05,
              set: (v) => sound?.setVolume(v),
            },
            {
              kind: 'range',
              key: 'ambience',
              label: bi('林风环境', 'Forest ambience'),
              value: 0.55,
              min: 0,
              max: 1,
              step: 0.05,
              set: (v) => sound?.setAmbience(v),
            },
            { kind: 'heading', label: bi('工作台', 'Workbench') },
            {
              kind: 'action',
              label: bi('演示', 'Demo'),
              key: 'D',
              run: () => setDemo(!demoOn),
            },
            {
              kind: 'action',
              label: bi('暂停', 'Pause'),
              key: 'P',
              run: () => setPaused(!paused),
            },
            {
              kind: 'action',
              label: bi('线稿', 'Sketch'),
              key: 'W',
              run: () => setDrawing(!drawingMode),
            },
            {
              kind: 'action',
              label: bi('头部线框', 'Head wire'),
              key: 'H',
              run: toggleHeadWire,
            },
          ];
          settingsUi = createSettings(
            settingsItems,
            params.has('still') ? { shake: 0 } : {},
            currentLang,
          );
          el('hud-top').insertBefore(settingsUi.button, el('btn-fs'));
          applyLang(currentLang, false);

          window.addEventListener(
            'keydown',
            (ev) => {
              if (
                ev.target instanceof HTMLSelectElement ||
                ev.target instanceof HTMLInputElement ||
                ev.target instanceof HTMLTextAreaElement
              )
                return;
              if (ev.code === 'Space') {
                ev.preventDefault();
                info.bird.startle(1);
                return;
              }
              if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
              if (ev.code === 'KeyF') info.bird.flee();
              else if (ev.code === 'KeyR') info.bird.ruffle('shake');
              else if (ev.code === 'KeyB') info.turnAround();
              else if (ev.code === 'KeyC') info.cyclePalette();
              else if (ev.code === 'KeyG') info.letOneIn();
              else if (ev.code === 'KeyD') setDemo(!demoOn);
              else if (ev.code === 'KeyH') toggleHeadWire();
              else if (ev.code === 'KeyP') setPaused(!paused);
              else if (ev.code === 'KeyW') setDrawing(!drawingMode);
              else if (ev.code === 'KeyS') info.bird.sing(2.2);
              else if (ev.code === 'KeyL') info.bird.lick();
              else if (ev.code === 'KeyE') info.bird.preen();
              else if (ev.code === 'KeyU') toggleClean();
              else if (ev.code === 'KeyM') setSoundEnabled(!soundEnabled);
            },
            { signal },
          );
        },
        update(dt) {
          tickReveal(performance.now());
          stage?.update(dt);
          if (stage && sound) {
            stage.getListenerFrame(listenerPos, listenerFwd, listenerUp);
            const hasBug = stage.activeBug(bugPos, bugVel);
            sound.update(
              paused ? 0 : Math.min(Math.max(dt, 0), 0.05),
              listenerPos,
              listenerFwd,
              listenerUp,
              hasBug ? bugPos : null,
              hasBug ? bugVel : null,
            );
          }
          updateDemo(paused ? 0 : Math.min(Math.max(dt, 0), 0.05));
        },
        render() {
          stage?.render();
          if (stage && sketchVisible) markSketchFrame();
          if (pendingCapture) {
            pendingCapture = false;
            captureSketchForReveal();
          }
          if (revealWarmup > 0) {
            revealWarmup--;
            if (revealWarmup === 0) startRevealFade();
          }
        },
        dispose() {
          sound?.dispose();
          sound = null;
          stage?.dispose();
          stage = null;
        },
      });

    await engine.initialize();
    signal.throwIfAborted();
    engine.start();

    // Fullscreen / clean mode (ported from the reference top-right button).
    const fsButton = document.querySelector<HTMLButtonElement>('.fs');
    const setClean = (on: boolean): void => {
      document.body.classList.toggle('clean', on);
      syncFsLabel();
    };
    if (params.has('clean')) setClean(true);
    fsButton?.addEventListener(
      'click',
      () => {
        const on = !document.body.classList.contains('clean');
        setClean(on);
        try {
          if (on && !document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.();
          } else if (!on && document.fullscreenElement) {
            void document.exitFullscreen();
          }
        } catch {
          /* no Fullscreen API (iPhone): clean mode alone */
        }
        fsButton.blur();
      },
      { signal },
    );
    document.addEventListener(
      'fullscreenchange',
      () => {
        document.body.classList.toggle('fullscreen', Boolean(document.fullscreenElement));
        if (!document.fullscreenElement) setClean(false);
      },
      { signal },
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        document.body.classList.toggle(
          'near',
          e.clientX > window.innerWidth - 140 && e.clientY < 120,
        );
      },
      { signal },
    );

    const resize = () => {
      engine.resizeViewport(measure());
      stage?.resize(engine.getViewport());
    };
    const observer = new ResizeObserver(resize);
    observer.observe(currentCanvas());
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    window.addEventListener('resize', resize, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden && engine.state === 'running') {
          sound?.setPaused(true);
          engine.pause();
        } else if (!document.hidden && engine.state === 'paused') {
          engine.resume();
          sound?.setPaused(paused);
        }
      },
      { signal },
    );
    if (params.has('nointro')) {
      document.body.classList.add('nofade');
      document.body.classList.remove('intro');
      const surf = getSurface();
      if (surf) surf.style.opacity = '1';
      introCanvas.style.opacity = '0';
      revealed = true;
      if (drawingMode) {
        sketchVisible = true;
        document.body.classList.add('drawing', 'sketch');
        el('btn-wire').classList.add('active');
        getStage()?.setSketchMode(true);
      } else {
        sketchVisible = false;
        document.body.classList.remove('drawing', 'sketch');
        getStage()?.setSketchMode(false);
      }
      getStage()?.setCameraFrozen(false);
      document.body.dataset.state = 'ready';
      loadPct = 100;
      statusKey = null;
      renderStatus();
      if (params.has('demo')) setDemo(true);
      if (drawingMode) {
        void pendingBranchReady.then(() => {
          if (!signal.aborted) {
            void getStage()
              ?.prewarmColorScene(signal)
              .then((r) => {
                colorPrewarmOk = !r.cancelled && r.failedPipelines === 0;
              });
          }
        });
      }
    } else {
      void (async () => {
        await pendingBranchReady;
        setLoadProgress(78, 'shaders');
        const branchPrewarm = signal.aborted
          ? Promise.resolve()
          : (getStage()
              ?.prewarmColorScene(signal)
              .then((r) => {
                colorPrewarmOk = !r.cancelled && r.failedPipelines === 0;
                setLoadProgress(96, 'reveal');
              }) ?? Promise.resolve());
        const first = firstSketchAt || performance.now();
        const wait = Math.max(0, 450 - (performance.now() - first));
        const minWait =
          wait > 0
            ? new Promise<void>((resolve) => {
                window.setTimeout(resolve, wait);
              })
            : Promise.resolve();
        await Promise.all([minWait, colorPrewarm, branchPrewarm]);
        setLoadProgress(100, 'reveal');
        if (drawingMode) {
          document.body.classList.remove('intro');
          document.body.classList.add('drawing', 'sketch');
          el('btn-wire').classList.add('active');
          revealed = true;
          sketchVisible = true;
          const surf = getSurface();
          if (surf) surf.style.opacity = '1';
          introCanvas.style.opacity = '0';
          getStage()?.setSketchMode(true);
          getStage()?.setCameraFrozen(false);
          document.body.dataset.state = 'ready';
          statusKey = null;
          renderStatus();
          return;
        }
        const activeStage = getStage();
        if (activeStage) {
          if (activeStage.hasLiveReveal) {
            startRevealFade();
          } else {
            revealPending = true;
            captureAttempts = 0;
            pendingCapture = true;
          }
        }
      })();
    }
  } catch (error) {
    console.error(error);
    document.body.dataset.state = 'error';
    status.hidden = false;
    statusLabel.textContent = `ERROR ${String(error)}`;
    statusPctEl.textContent = '';
    statusFillEl.style.width = '0%';
  }
}

void main();
