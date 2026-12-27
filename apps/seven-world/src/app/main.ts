import '../style.css';
import { parseWaterDebugView } from '@ure/renderer-core';
import { ARENA_V1_BLUEPRINT } from '../data/map-blueprint';
import type { DebugOverlayMode } from '../render/debug-overlay';
import { ArenaRenderer, type CameraViewPreset } from '../render/arena-renderer';
import { compileMap } from '../sim/map-compiler';
import { SIM_DT, SimWorld } from '../sim/sim-world';
import { CombatHud } from '../ui/combat-hud';
import { DotaHud } from '../ui/dota-hud';
import { DraftHud } from '../ui/draft-hud';
import { M0Hud } from '../ui/m0-hud';
import { ShopHud } from '../ui/shop-hud';
import { AudioDebugPanel } from '../ui/audio-debug-panel';
import { SevenWorldAudioDirector } from '../audio/audio-director';
import { CAST_MODE_LABELS, MobaInputController } from './input-controller';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('viewport-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  if (!canvas || !hudRoot) {
    throw new Error('Missing #viewport-canvas or #hud-root in index.html');
  }

  const loaderEl = document.getElementById('sw-loader');
  const loaderBar = document.getElementById('sw-loader-bar');
  const loaderRing = document.getElementById('sw-loader-ring');
  const loaderText = document.getElementById('sw-loader-text');
  const loaderPct = document.getElementById('sw-loader-pct');
  const loaderStages = loaderEl
    ? Array.from(loaderEl.querySelectorAll<HTMLElement>('.swl-stage'))
    : [];
  let loaderShownPct = 6;
  let loaderTargetPct = 6;
  let loaderRaf = 0;
  const paintLoaderProgress = (value: number): void => {
    const p = Math.max(0, Math.min(100, value));
    if (loaderBar) loaderBar.style.width = `${p.toFixed(2)}%`;
    if (loaderRing) loaderRing.style.strokeDashoffset = `${(100 - p).toFixed(2)}`;
    if (loaderPct) loaderPct.textContent = `${String(Math.round(p)).padStart(2, '0')}%`;
    loaderEl?.style.setProperty('--sw-progress', `${p.toFixed(1)}%`);
  };
  const animateLoaderProgress = (): void => {
    const diff = loaderTargetPct - loaderShownPct;
    if (Math.abs(diff) < 0.08) {
      loaderShownPct = loaderTargetPct;
      paintLoaderProgress(loaderShownPct);
      syncLoaderStages(loaderShownPct);
      loaderRaf = 0;
      return;
    }
    loaderShownPct += diff * 0.22;
    paintLoaderProgress(loaderShownPct);
    syncLoaderStages(loaderShownPct);
    loaderRaf = window.requestAnimationFrame(animateLoaderProgress);
  };
  const syncLoaderStages = (pct: number): void => {
    if (loaderStages.length === 0) return;
    let activeIndex = -1;
    for (let i = 0; i < loaderStages.length; i++) {
      const threshold = Number(loaderStages[i]?.dataset.threshold ?? 100);
      if (pct < threshold) {
        activeIndex = i;
        break;
      }
    }
    for (let i = 0; i < loaderStages.length; i++) {
      const stage = loaderStages[i];
      if (!stage) continue;
      const done = activeIndex === -1 || i < activeIndex;
      const active = i === activeIndex;
      stage.classList.toggle('is-done', done);
      stage.classList.toggle('is-active', active);
      const stateEl = stage.querySelector<HTMLElement>('.swl-stage-state');
      if (stateEl) stateEl.textContent = done ? 'LOCKED' : active ? 'ACTIVE' : 'WAIT';
    }
  };
  const setProgress = (pct: number, label: string): void => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    loaderTargetPct = Math.max(loaderTargetPct, clamped);
    if (loaderText) loaderText.textContent = label;
    if (clamped >= 100) loaderEl?.classList.add('swl-loader--ready');
    if (!loaderRaf) loaderRaf = window.requestAnimationFrame(animateLoaderProgress);
  };
  const nextFrame = (): Promise<void> =>
    new Promise((resolve) => window.requestAnimationFrame(() => resolve()));

  const params = new URLSearchParams(window.location.search);
  const forceWebGL2 = params.get('backend') === 'webgl2';
  const requestedHero = params.get('hero') ?? undefined;

  setProgress(15, '正在编译地图与导航网格...');
  await nextFrame();
  const compiledMap = compileMap(ARENA_V1_BLUEPRINT);
  const world = new SimWorld(compiledMap, 'blue', 0x77012026, {
    matchLoop: true,
    aiHeroes: true,
    enableAugments: true,
    ...(requestedHero ? { playerHeroId: requestedHero } : {}),
  });
  const renderer = await ArenaRenderer.create(canvas, compiledMap, forceWebGL2, setProgress);
  renderer.setWaterDebugView(parseWaterDebugView(params.get('waterDebug')));
  const dayNightParam = params.get('dayNight');
  if (
    dayNightParam === 'auto' ||
    dayNightParam === 'day' ||
    dayNightParam === 'dusk' ||
    dayNightParam === 'night'
  ) {
    renderer.setDayNightMode(dayNightParam);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'setDayNightMode',
      payload: { mode: dayNightParam },
    });
  }
  const cycleDayNight = (): void => {
    const next = renderer.cycleDayNightMode();
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'setDayNightMode',
      payload: { mode: next },
    });
  };
  const audioDirector = new SevenWorldAudioDirector(compiledMap);
  audioDirector.setAmbientAnchors({
    braziers: renderer.getBrazierAnchors(),
    waterfalls: renderer.getWaterfallAnchors(),
    lava: renderer.getLavaAnchors(),
    shrines: renderer.getShrineAnchors(),
  });
  const audioDebugPanel = new AudioDebugPanel(hudRoot);
  if (params.get('audioDebug') === '1' || params.get('debug') === '1') {
    audioDebugPanel.setVisible(params.get('audioDebug') === '1');
  }
  if (params.get('debug') === '1') {
    (
      window as Window & {
        __sevenWorldDebug?: {
          readonly renderer: ArenaRenderer;
          readonly world: SimWorld;
          readonly audio: SevenWorldAudioDirector;
        };
      }
    ).__sevenWorldDebug = { renderer, world, audio: audioDirector };
  }

  // Tower ranges are hidden by default; hold Alt to reveal, T optionally pins them on.
  let showTowerRanges = false;
  let towerRangeHeld = false;
  let lockFollow = false;
  let zoomDelta = 0;
  let panDeltaX = 0;
  let panDeltaY = 0;

  const applyTowerRangeVisibility = (): void => {
    renderer.setShowTowerRanges(showTowerRanges || towerRangeHeld);
  };

  const setOverlay = (mode: DebugOverlayMode): void => {
    renderer.setOverlayMode(mode);
    hud.syncControls(mode, renderer.getCameraPreset(), showTowerRanges, lockFollow);
  };

  const setCameraPreset = (preset: CameraViewPreset): void => {
    renderer.setCameraPreset(preset);
    hud.syncControls(renderer.getOverlayMode(), preset, showTowerRanges, lockFollow);
  };

  const setTowerRanges = (show: boolean): void => {
    showTowerRanges = show;
    applyTowerRangeVisibility();
    hud.syncControls(
      renderer.getOverlayMode(),
      renderer.getCameraPreset(),
      showTowerRanges,
      lockFollow,
    );
  };

  const setTowerRangeHeld = (held: boolean): void => {
    if (towerRangeHeld === held) return;
    towerRangeHeld = held;
    applyTowerRangeVisibility();
  };

  const setFollow = (lock: boolean): void => {
    lockFollow = lock;
    hud.syncControls(
      renderer.getOverlayMode(),
      renderer.getCameraPreset(),
      showTowerRanges,
      lockFollow,
    );
  };

  const hud = new M0Hud(hudRoot, renderer.backendLabel, compiledMap, {
    onOverlayMode: setOverlay,
    onCameraPreset: setCameraPreset,
    onToggleTowerRanges: setTowerRanges,
    onToggleFollow: setFollow,
    onSwitchTeam(team) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'switchTeam', payload: { team } });
    },
    onTeleport(x, z) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'teleport', payload: { x, z } });
      renderer.cameraController.focusOn({ x, y: compiledMap.getHeightAt(x, z), z });
    },
    onToggleStructure(id) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'toggleStructure',
        payload: { id },
      });
    },
    onUseGate() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'useGate', payload: {} });
    },
    onMinimapFocus(x, z) {
      setFollow(false);
      renderer.cameraController.focusOn({ x, y: compiledMap.getHeightAt(x, z), z });
    },
    onMinimapMove(x, z) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'move', payload: { x, z } });
      renderer.spawnOrderPing(x, z, 'move');
      audioDirector.playUiOrder('move');
    },
  });
  hud.syncControls(
    renderer.getOverlayMode(),
    renderer.getCameraPreset(),
    showTowerRanges,
    lockFollow,
  );

  const combatHud = new CombatHud(hudRoot);

  const shopHud = new ShopHud(hudRoot, {
    onBuyItem(itemId) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'buyItem', payload: { itemId } });
      audioDirector.playUiShop('buy');
    },
    onRestartMatch() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'restartMatch', payload: {} });
      audioDirector.resetMatch();
      const sp = ARENA_V1_BLUEPRINT.spawnZones.find((z) => z.team === 'blue');
      const fx = (sp?.x ?? -137.0) + 1.5;
      renderer.cameraController.focusOn({ x: fx, y: compiledMap.getHeightAt(fx, 0), z: 0 });
    },
  });

  let inputCtrl: MobaInputController | null = null;
  const dotaHud = new DotaHud(hudRoot, {
    onCastAbility(slot) {
      inputCtrl?.handleHudAbilityClick(slot);
    },
    onResetDummies() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'resetDummies', payload: {} });
    },
    onUseActiveItem(activeIndex) {
      if (!inputCtrl) return;
      const hit = renderer.pickGround(inputCtrl.cursorClientX, inputCtrl.cursorClientY);
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'useItem',
        payload: {
          activeIndex,
          ...(hit ? { targetX: hit.x, targetZ: hit.z } : {}),
        },
      });
    },
    onSellItem(slotIndex) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'sellItem',
        payload: { slotIndex },
      });
      audioDirector.playUiShop('sell');
    },
    onToggleShop() {
      shopHud.toggleShop();
      audioDirector.playUiClick();
    },
    onToggleMute() {
      audioDirector.unlock();
      return audioDirector.toggleMute();
    },
    onSetBusVolume(bus, volume) {
      audioDirector.unlock();
      audioDirector.setBusVolume(bus, volume);
    },
    onSetSpatialMode(mode) {
      audioDirector.unlock();
      audioDirector.setSpatialMode(mode);
    },
    onCycleDayNight() {
      cycleDayNight();
    },
    onUseGate() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'useGate', payload: {} });
    },
    onHoverAbility(ability) {
      inputCtrl?.setHudHoveredAbility(ability);
    },
    onCycleCastMode() {
      return inputCtrl ? CAST_MODE_LABELS[inputCtrl.cycleCastMode()] : '';
    },
  });

  const draftHud = new DraftHud(hudRoot, {
    onPickHero(heroId) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'pickHero', payload: { heroId } });
    },
    onRerollHero() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'rerollHero', payload: {} });
    },
    onPickAugment(augmentId) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'pickAugment',
        payload: { augmentId },
      });
    },
    onRerollAugment() {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'rerollAugment',
        payload: {},
      });
    },
    onSetTeamSize(teamSize) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'setTeamSize',
        payload: { teamSize },
      });
    },
  });

  inputCtrl = new MobaInputController({
    canvas: renderer.canvas,
    world,
    renderer,
    map: compiledMap,
    isModalBlocking: () => draftHud.isModalOpen(),
    onUnlockAudio: () => audioDirector.unlock(),
    onInspectUnit: (id) => dotaHud.setInspectedUnit(id),
    onInspectStructure: (id) => dotaHud.setInspectedStructure(id),
    onArmedSlotChange: (slot) => dotaHud.setArmedAbility(slot),
    onSlotPulse: (slot) => dotaHud.triggerSlotPulse(slot),
    onCastModeChange: (mode) => dotaHud.setCastModeLabel(CAST_MODE_LABELS[mode]),
    onToggleShop: () => shopHud.toggleShop(),
    onCycleDayNight: cycleDayNight,
    onToggleTowerRanges: () => setTowerRanges(!showTowerRanges),
    onTowerRangeHold: setTowerRangeHeld,
    onToggleCameraPreset: () =>
      setCameraPreset(renderer.getCameraPreset() === 'lol-45' ? 'flat-0' : 'lol-45'),
    onToggleFollow: () => setFollow(!lockFollow),
    onSetOverlay: setOverlay,
    onPanZoomDelta: (px, py, z) => {
      panDeltaX += px;
      panDeltaY += py;
      zoomDelta += z;
    },
    onDisableFollowForPan: () => setFollow(false),
  });
  dotaHud.setCastModeLabel(CAST_MODE_LABELS[inputCtrl.getCastMode()]);

  const blueSpawn = ARENA_V1_BLUEPRINT.spawnZones.find((z) => z.team === 'blue');
  const startFocusX = (blueSpawn?.x ?? -137.0) + 1.5;
  renderer.cameraController.focusOn({
    x: startFocusX,
    y: compiledMap.getHeightAt(startFocusX, 0),
    z: 0,
  });

  window.addEventListener('resize', () => renderer.resize());
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F8') {
      e.preventDefault();
      audioDebugPanel.toggle();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audioDirector.suspend();
    else audioDirector.resume();
  });

  let lastTime = performance.now();
  let accumulator = 0;
  let snapshot = world.getSnapshot();
  let rafId = 0;
  let loaderDismissed = false;
  let loaderReady = false;
  const loaderStartedAt = performance.now();

  const dismissLoader = (): void => {
    if (loaderDismissed) return;
    if (!loaderReady) {
      loaderReady = true;
      setProgress(100, '准备就绪');
    }
    // Keep the futuristic boot sequence visible briefly even on warm caches.
    if (performance.now() - loaderStartedAt < 950) return;
    loaderDismissed = true;
    if (!loaderEl) return;
    loaderEl.classList.add('swl-loader--hidden');
    window.setTimeout(() => loaderEl.remove(), 720);
  };

  const frame = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    if (snapshot.simTimeSec < 0.5 && draftHud.isModalOpen()) {
      accumulator = 0;
      snapshot = world.flushPreMatchCommands();
    } else {
      accumulator += dt;
      while (accumulator >= SIM_DT) {
        snapshot = world.step();
        accumulator -= SIM_DT;
      }
    }
    const alpha = Math.max(0, Math.min(1, accumulator / SIM_DT));

    inputCtrl.updateFrame(snapshot, alpha);

    const keys = inputCtrl.pressedKeys;
    const moveX = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
    const moveZ = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
    if ((moveX !== 0 || moveZ !== 0) && lockFollow) setFollow(false);

    const stats = renderer.render(
      snapshot,
      alpha,
      dt,
      { moveX, moveZ, panDeltaX, panDeltaY, zoomDelta },
      lockFollow,
    );
    zoomDelta = 0;
    panDeltaX = 0;
    panDeltaY = 0;
    hud.update(
      snapshot,
      stats,
      renderer.cameraController.target.x,
      renderer.cameraController.target.z,
    );
    combatHud.update(snapshot, renderer, dt, alpha);
    dotaHud.update(snapshot, dt, renderer.getDayNightState());
    shopHud.update(snapshot);
    draftHud.update(snapshot);
    audioDirector.update(
      snapshot,
      dt,
      renderer.getCameraAudioPose(),
      renderer.getDayNightState().nightFactor,
    );
    if (audioDebugPanel.isVisible()) {
      audioDebugPanel.update(audioDirector.getDebugSnapshot(), now);
    }
    dismissLoader();

    rafId = window.requestAnimationFrame(frame);
  };

  rafId = window.requestAnimationFrame(frame);
  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    audioDirector.dispose();
    renderer.dispose();
  });
}

void bootstrap();
