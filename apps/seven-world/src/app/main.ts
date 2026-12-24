import '../style.css';
import type { AbilitySlot } from '../data/combat-defs';
import { ARENA_V1_BLUEPRINT } from '../data/map-blueprint';
import type { DebugOverlayMode } from '../render/debug-overlay';
import { ArenaRenderer, type CameraViewPreset } from '../render/arena-renderer';
import { compileMap } from '../sim/map-compiler';
import { SIM_DT, SimWorld } from '../sim/sim-world';
import { CombatHud } from '../ui/combat-hud';
import { M0Hud } from '../ui/m0-hud';
import { ShopHud } from '../ui/shop-hud';

const ABILITY_KEY_MAP: Readonly<Record<string, AbilitySlot>> = {
  KeyQ: 'q',
  KeyW: 'w',
  KeyE: 'e',
  KeyR: 'r',
  KeyD: 'd',
};

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('viewport-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  if (!canvas || !hudRoot) {
    throw new Error('Missing #viewport-canvas or #hud-root in index.html');
  }

  const params = new URLSearchParams(window.location.search);
  const forceWebGL2 = params.get('backend') === 'webgl2';

  const compiledMap = compileMap(ARENA_V1_BLUEPRINT);
  const world = new SimWorld(compiledMap, 'blue', 0x77012026, { matchLoop: true });
  const renderer = await ArenaRenderer.create(canvas, compiledMap, forceWebGL2);

  let showTowerRanges = true;
  let lockFollow = false;
  let zoomDelta = 0;
  let panDeltaX = 0;
  let panDeltaY = 0;
  let middleDragging = false;
  let rightDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let cursorClientX = window.innerWidth * 0.5;
  let cursorClientY = window.innerHeight * 0.5;
  let lastMoveIssuedAt = 0;
  const pressedKeys = new Set<string>();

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
    renderer.setShowTowerRanges(show);
    hud.syncControls(renderer.getOverlayMode(), renderer.getCameraPreset(), showTowerRanges, lockFollow);
  };

  const setFollow = (lock: boolean): void => {
    lockFollow = lock;
    hud.syncControls(renderer.getOverlayMode(), renderer.getCameraPreset(), showTowerRanges, lockFollow);
  };

  const castAtCursor = (slot: AbilitySlot): void => {
    const snap = world.getSnapshot();
    const hit = renderer.pickGround(cursorClientX, cursorClientY);
    const enemy = renderer.pickUnitAt(cursorClientX, cursorClientY, snap.units, 1);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: {
        slot,
        ...(hit ? { targetX: hit.x, targetZ: hit.z } : {}),
        ...(enemy ? { targetId: enemy.id } : {}),
      },
    });
  };

  const useActiveItemAtCursor = (activeIndex: number): void => {
    const hit = renderer.pickGround(cursorClientX, cursorClientY);
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'useItem',
      payload: {
        activeIndex,
        ...(hit ? { targetX: hit.x, targetZ: hit.z } : {}),
      },
    });
  };

  const issueRightClickAt = (clientX: number, clientY: number, allowTargetUnit: boolean): void => {
    const snap = world.getSnapshot();
    if (allowTargetUnit) {
      const picked = renderer.pickUnitAt(clientX, clientY, snap.units, 1);
      if (picked && picked.team !== snap.activeTeam) {
        world.enqueueCommand({
          tick: world.tick,
          actorId: 0,
          kind: 'attackUnit',
          payload: { targetId: picked.id },
        });
        return;
      }
    }
    const hit = renderer.pickGround(clientX, clientY);
    if (!hit) return;

    if (allowTargetUnit) {
      const enemyStruct = snap.structures.find(
        (s) =>
          s.alive &&
          s.vulnerable &&
          s.def.team !== snap.activeTeam &&
          Math.hypot(hit.x - s.def.x, hit.z - s.def.z) <= s.def.radius + 1.1,
      );
      if (enemyStruct) {
        world.enqueueCommand({
          tick: world.tick,
          actorId: 0,
          kind: 'attackStructure',
          payload: { structureId: enemyStruct.def.id },
        });
        return;
      }
    }

    const activeGate = snap.gates.find((g) => g.def.team === snap.activeTeam && g.available);
    if (
      activeGate &&
      Math.hypot(hit.x - activeGate.def.x, hit.z - activeGate.def.z) <=
        activeGate.def.interactRadius + 0.6
    ) {
      world.enqueueCommand({
        tick: world.tick,
        actorId: 0,
        kind: 'useGate',
        payload: { gateId: activeGate.def.id },
      });
      return;
    }
    world.enqueueCommand({
      tick: world.tick,
      actorId: 0,
      kind: 'move',
      payload: { x: hit.x, z: hit.z },
    });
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
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'toggleStructure', payload: { id } });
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
    },
  });
  hud.syncControls(renderer.getOverlayMode(), renderer.getCameraPreset(), showTowerRanges, lockFollow);

  const combatHud = new CombatHud(hudRoot, {
    onCastAbility: castAtCursor,
    onResetDummies() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'resetDummies', payload: {} });
    },
  });

  const shopHud = new ShopHud(hudRoot, {
    onBuyItem(itemId) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'buyItem', payload: { itemId } });
    },
    onSellItem(slotIndex) {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'sellItem', payload: { slotIndex } });
    },
    onUseActiveItem: useActiveItemAtCursor,
    onRestartMatch() {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'restartMatch', payload: {} });
      const sp = ARENA_V1_BLUEPRINT.spawnZones.find((z) => z.team === 'blue');
      const fx = (sp?.x ?? -137.0) + 5.0;
      renderer.cameraController.focusOn({ x: fx, y: compiledMap.getHeightAt(fx, 0), z: 0 });
    },
  });

  const blueSpawn = ARENA_V1_BLUEPRINT.spawnZones.find((z) => z.team === 'blue');
  const startFocusX = (blueSpawn?.x ?? -137.0) + 5.0;
  renderer.cameraController.focusOn({
    x: startFocusX,
    y: compiledMap.getHeightAt(startFocusX, 0),
    z: 0,
  });

  const activeCanvas = renderer.canvas;
  activeCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
  activeCanvas.addEventListener('pointerdown', (e) => {
    cursorClientX = e.clientX;
    cursorClientY = e.clientY;
    if (e.button === 2) {
      rightDragging = true;
      issueRightClickAt(e.clientX, e.clientY, true);
      lastMoveIssuedAt = performance.now();
    } else if (e.button === 1) {
      e.preventDefault();
      middleDragging = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      setFollow(false);
    }
  });
  window.addEventListener('pointermove', (e) => {
    cursorClientX = e.clientX;
    cursorClientY = e.clientY;
    if (middleDragging) {
      panDeltaX += e.clientX - lastPointerX;
      panDeltaY -= e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    } else if (rightDragging) {
      const now = performance.now();
      if (now - lastMoveIssuedAt >= 90) {
        issueRightClickAt(e.clientX, e.clientY, false);
        lastMoveIssuedAt = now;
      }
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 2) rightDragging = false;
    if (e.button === 1) middleDragging = false;
  });
  activeCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomDelta += -Math.sign(e.deltaY) * Math.min(2.5, Math.abs(e.deltaY) / 100);
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    if (e.repeat && (e.code === 'Space' || e.code === 'KeyT' || e.code === 'KeyB' || e.code.startsWith('Digit'))) {
      return;
    }
    pressedKeys.add(e.code);

    const abilitySlot = ABILITY_KEY_MAP[e.code];
    if (abilitySlot) {
      castAtCursor(abilitySlot);
      return;
    }
    if (e.code === 'KeyB') {
      shopHud.toggleShop();
    } else if (e.code === 'KeyC') {
      useActiveItemAtCursor(0);
    } else if (e.code === 'KeyF') {
      useActiveItemAtCursor(1);
    } else if (e.code === 'KeyA') {
      const hit = renderer.pickGround(cursorClientX, cursorClientY);
      if (hit) {
        world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'attackMove', payload: { x: hit.x, z: hit.z } });
      }
    } else if (e.code === 'KeyS') {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'stop', payload: {} });
    } else if (e.code === 'KeyT') {
      setTowerRanges(!showTowerRanges);
    } else if (e.code === 'KeyG') {
      world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'useGate', payload: {} });
    } else if (e.code === 'KeyV') {
      setCameraPreset(renderer.getCameraPreset() === 'lol-45' ? 'flat-0' : 'lol-45');
    } else if (e.code === 'Space') {
      e.preventDefault();
      setFollow(!lockFollow);
    } else if (e.code === 'Digit1') {
      setOverlay('vision');
    } else if (e.code === 'Digit2') {
      setOverlay('elevation');
    } else if (e.code === 'Digit3') {
      setOverlay('navgrid');
    } else if (e.code === 'Digit4') {
      setOverlay('brush');
    } else if (e.code === 'Digit5') {
      setOverlay('none');
    }
  });
  window.addEventListener('keyup', (e) => pressedKeys.delete(e.code));
  window.addEventListener('resize', () => renderer.resize());

  let lastTime = performance.now();
  let accumulator = 0;
  let snapshot = world.getSnapshot();
  let rafId = 0;

  const frame = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    accumulator += dt;
    while (accumulator >= SIM_DT) {
      snapshot = world.step();
      accumulator -= SIM_DT;
    }
    const alpha = Math.max(0, Math.min(1, accumulator / SIM_DT));

    const moveX = (pressedKeys.has('ArrowRight') ? 1 : 0) - (pressedKeys.has('ArrowLeft') ? 1 : 0);
    const moveZ = (pressedKeys.has('ArrowUp') ? 1 : 0) - (pressedKeys.has('ArrowDown') ? 1 : 0);
    if ((moveX !== 0 || moveZ !== 0) && lockFollow) setFollow(false);

    const stats = renderer.render(snapshot, alpha, dt, { moveX, moveZ, panDeltaX, panDeltaY, zoomDelta }, lockFollow);
    zoomDelta = 0;
    panDeltaX = 0;
    panDeltaY = 0;
    hud.update(snapshot, stats, renderer.cameraController.target.x, renderer.cameraController.target.z);
    combatHud.update(snapshot, renderer, dt);
    shopHud.update(snapshot);

    rafId = window.requestAnimationFrame(frame);
  };

  rafId = window.requestAnimationFrame(frame);
  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    renderer.dispose();
  });
}

void bootstrap();
