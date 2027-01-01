#!/usr/bin/env node
/**
 * Real-browser dual-backend capture script for Seven World P0/P1 structure combat VFX:
 *   1. radiant_tower_fire   — Radiant T1 arcane beam + gold helix + spear bolt mid-flight
 *   2. dire_tower_fire      — Dire T1 21 Hz fractal lightning + basalt meteorite + fire/smoke wake
 *   3. backdoor_and_siege   — Dire T1 hex backdoor deflection shield + <42% low-HP damage plumes
 *   4. tower_destruction    — Dire T1 collapse shockwave distortion + bouncing debris + explosion
 *
 *   node tools/bench-seven-world-vfx.mjs --backend webgpu --quality balanced
 *   node tools/bench-seven-world-vfx.mjs --backend webgl2 --quality balanced
 */

import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL, URLSearchParams } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const backend = getArg('--backend', 'webgpu');
const quality = getArg('--quality', 'balanced');
const outDir = getArg(
  '--out-dir',
  path.join(
    'C:/Users/62507/.gemini/antigravity/brain/d1b821a3-6f2d-4cb2-a5d1-0ab306ea5550/seven-world-vfx-p1',
    backend,
  ),
);
const jsonPath = getArg('--json', '');
const appUrl = new URL('../apps/seven-world/package.json', import.meta.url);
const packagesRoot = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');

const qs = new URLSearchParams({ debug: '1', dayNight: 'day', quality });
if (backend === 'webgl2') qs.set('backend', 'webgl2');

const runner = `
import { ForwardRenderer } from '/@fs/${packagesRoot}renderer-core/src/index.ts';

const consoleErrors = [];
const webgpuErrors = [];
const origError = console.error.bind(console);
console.error = (...items) => {
  const txt = items.map(String).join(' ');
  consoleErrors.push(txt);
  if (txt.includes('[SevenWorld WebGPU]')) webgpuErrors.push(txt);
  origError(...items);
};
addEventListener('error', (e) => consoleErrors.push('window.error: ' + e.message));
addEventListener('unhandledrejection', (e) => consoleErrors.push('unhandledrejection: ' + String(e.reason)));

const send = (status, body) => fetch('/__result/' + status, { method: 'POST', body });
const fail = (err) => send('fail', String(err && err.stack ? err.stack : err));

const origRenderFrame = ForwardRenderer.prototype.renderFrame;
let lastFrameStats = null;
let capturePending = false;
let captureResult = null;
ForwardRenderer.prototype.renderFrame = function (...renderArgs) {
  const res = origRenderFrame.apply(this, renderArgs);
  lastFrameStats = {
    triangles: res.triangles,
    drawCalls: res.drawCalls,
    shadowDrawCalls: res.shadowDrawCalls,
    renderSubmitTimeMs: Number((res.renderSubmitTimeMs ?? 0).toFixed(3)),
  };
  const canvas = document.getElementById('viewport-canvas');
  if (capturePending && canvas && canvas.width > 0 && canvas.height > 0) {
    captureResult = canvas.toDataURL('image/png');
    capturePending = false;
  }
  return res;
};

const raf = () => new Promise((r) => requestAnimationFrame(r));
const waitFrames = async (n) => {
  for (let i = 0; i < n; i++) await raf();
};

async function capture(id, extra = {}) {
  captureResult = null;
  capturePending = true;
  let tries = 0;
  while (captureResult === null && tries < 24) {
    await raf();
    tries++;
  }
  return {
    id,
    ...extra,
    ...(lastFrameStats ?? {}),
    pngDataUrl: captureResult,
  };
}

function getCameraCenter(x, z, renderer) {
  if (typeof renderer.focusCamera === 'function') {
    renderer.focusCamera(x, z);
  } else {
    renderer.cameraController.focusOn({ x, y: renderer.cameraController.target.y, z });
  }
}

async function run() {
  const deadline = performance.now() + 90000;
  while (!window.__sevenWorldDebug && performance.now() < deadline) await raf();
  if (!window.__sevenWorldDebug) throw new Error('Timed out waiting for __sevenWorldDebug');

  const { renderer, world } = window.__sevenWorldDebug;
  await waitFrames(25);
  const loader = document.getElementById('sw-loader');
  if (loader) loader.style.display = 'none';
  if (typeof renderer.setOverlayMode === 'function') renderer.setOverlayMode('none');
  if (typeof renderer.setDayNightMode === 'function') renderer.setDayNightMode('day');
  await waitFrames(10);

  // Dismiss pre-match draft modal if open so live rAF simulation advances normally.
  const confirmBtn = document.querySelector('.draft-confirm-btn, [data-draft-confirm]');
  if (confirmBtn instanceof HTMLElement) confirmBtn.click();
  // Step past simTimeSec=0.5 guard if modal remained open.
  for (let i = 0; i < 20; i++) world.step();

  // Helper: intercept renderer.render for a single frame to append one synthetic combatEvent
  // alongside the real mutated structure state (because sim-world clears pendingEvents on step).
  const origRender = renderer.render.bind(renderer);
  const queuedEvents = [];
  let injectTick = 100000;
  renderer.render = (snapshot, alpha, dt, camInput, follow) => {
    if (queuedEvents.length > 0 && snapshot) {
      const injected = {
        ...snapshot,
        tick: injectTick++,
        combatEvents: [...snapshot.combatEvents, ...queuedEvents],
      };
      queuedEvents.length = 0;
      return origRender(injected, alpha, dt, camInput, follow);
    }
    return origRender(snapshot, alpha, dt, camInput, follow);
  };

  const initSnap = world.step();
  const blueT1 = initSnap.structures.find((s) => s.def.team === 'blue' && s.def.kind === 'outer');
  const redT1 = initSnap.structures.find((s) => s.def.team === 'red' && s.def.kind === 'outer');
  if (!blueT1 || !redT1) throw new Error('Could not find outer T1 towers in snapshot');

  const shots = [];

  // 1. Radiant T1 firing arcane spear + gold helix beam
  getCameraCenter(blueT1.def.x + 3.5, blueT1.def.z, renderer);
  world.spawnMinion('red', 'melee', blueT1.def.x + 8.5, blueT1.def.z + 1.5);
  world.spawnMinion('red', 'ranged', blueT1.def.x + 9.2, blueT1.def.z - 1.2);
  let sawBlueShot = false;
  for (let i = 0; i < 90; i++) {
    const snap = world.step();
    const hasShot = snap.projectiles.some((p) => p.kind === 'tower-shot' && p.team === 'blue');
    if (hasShot) {
      for (let k = 0; k < 4; k++) {
        world.step();
        await waitFrames(1);
      }
      sawBlueShot = true;
      break;
    }
    await waitFrames(1);
  }
  shots.push(await capture('radiant_tower_fire', { sawBlueShot, x: blueT1.def.x, z: blueT1.def.z }));

  // 2. Dire T1 firing volcanic meteorite + 21 Hz fractal lightning arc
  getCameraCenter(redT1.def.x - 3.5, redT1.def.z, renderer);
  world.spawnMinion('blue', 'melee', redT1.def.x - 8.5, redT1.def.z + 1.2);
  world.spawnMinion('blue', 'siege', redT1.def.x - 9.8, redT1.def.z - 1.6);
  let sawRedShot = false;
  for (let i = 0; i < 90; i++) {
    const snap = world.step();
    const hasShot = snap.projectiles.some((p) => p.kind === 'tower-shot' && p.team === 'red');
    if (hasShot) {
      for (let k = 0; k < 4; k++) {
        world.step();
        await waitFrames(1);
      }
      sawRedShot = true;
      break;
    }
    await waitFrames(1);
  }
  shots.push(await capture('dire_tower_fire', { sawRedShot, x: redT1.def.x, z: redT1.def.z }));

  // 3. Dire T1 backdoor deflection shield + <42% HP battle-damage smoke & sparks
  for (const u of world.getAllUnits()) {
    if (u.team === 'blue' && !u.isHero && Math.abs(u.x - redT1.def.x) < 28) {
      u.alive = false;
      u.hp = 0;
    }
  }
  const redState = world.structures.getState(redT1.def.id);
  if (redState) {
    redState.hp = Math.floor(redState.maxHp * 0.34);
  }
  // Build up low-HP battle damage plumes over several frames.
  await waitFrames(28);
  const redBaseY = world.map ? world.map.getHeightAt(redT1.def.x, redT1.def.z) : 0.8;
  queuedEvents.push({
    kind: 'structureHit',
    tick: -999,
    sourceId: world.getPlayer().id,
    structureId: redT1.def.id,
    damage: 120,
    backdoorActive: true,
    isRanged: true,
    x: redT1.def.x - redT1.def.radius * 0.9,
    y: redBaseY + 2.8,
    z: redT1.def.z + 0.5,
  });
  await waitFrames(3);
  const redSnap = world.getSnapshot();
  const redNow = redSnap.structures.find((s) => s.def.id === redT1.def.id);
  shots.push(
    await capture('backdoor_and_siege', {
      redHpPct: redNow ? Number(((redNow.hp / redNow.maxHp) * 100).toFixed(1)) : null,
      backdoorActive: redNow ? redNow.backdoorActive : null,
      x: redT1.def.x,
      z: redT1.def.z,
    }),
  );

  // 4. Dire T1 collapse shockwave distortion + bouncing stone debris + fire/smoke explosion
  const redState2 = world.structures.getState(redT1.def.id);
  if (redState2) {
    redState2.hp = 0;
    redState2.alive = false;
  }
  queuedEvents.push({
    kind: 'structureDestroyed',
    tick: -998,
    structureId: redT1.def.id,
    team: 'red',
    isNexus: false,
    x: redT1.def.x,
    y: redBaseY,
    z: redT1.def.z,
  });
  await waitFrames(7);
  const destroySnap = world.getSnapshot();
  const redAfter = destroySnap.structures.find((s) => s.def.id === redT1.def.id);
  shots.push(
    await capture('tower_destruction', {
      redAlive: redAfter ? redAfter.alive : null,
      x: redT1.def.x,
      z: redT1.def.z,
    }),
  );

  await send(
    'pass',
    JSON.stringify({
      backendId: renderer.backendId,
      backendLabel: renderer.backendLabel,
      qualityTier: typeof renderer.getQualityTier === 'function' ? renderer.getQualityTier() : quality,
      canvasWidth: renderer.canvas.width,
      canvasHeight: renderer.canvas.height,
      consoleErrors,
      webgpuErrors,
      shots,
    }),
  );
}

run().catch(fail);
`;

mkdirSync(outDir, { recursive: true });
await runBrowserCheck(appUrl.href, `index.html?${qs.toString()}`, runner, 180000, '1440,900', {
  onResult(raw) {
    const data = JSON.parse(raw);
    const savedShots = [];
    for (const s of data.shots) {
      const { pngDataUrl, ...meta } = s;
      let file = null;
      if (pngDataUrl && pngDataUrl.startsWith('data:image/png;base64,')) {
        const buf = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
        file = path.join(outDir, `${s.id}.png`);
        writeFileSync(file, buf);
      }
      savedShots.push({ ...meta, screenshot: file });
    }
    const report = {
      backendId: data.backendId,
      backendLabel: data.backendLabel,
      qualityTier: data.qualityTier,
      canvasWidth: data.canvasWidth,
      canvasHeight: data.canvasHeight,
      consoleErrors: data.consoleErrors,
      webgpuErrors: data.webgpuErrors,
      shots: savedShots,
    };
    if (jsonPath) {
      mkdirSync(path.dirname(path.resolve(jsonPath)), { recursive: true });
      writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    }
    console.log(
      `=== Seven World P1 VFX [${backend}] (${data.backendLabel}, ${data.canvasWidth}x${data.canvasHeight}, quality=${data.qualityTier}) ===`,
    );
    for (const s of savedShots) {
      console.log(
        `  ${s.id.padEnd(20)} dc=${s.drawCalls} (sh=${s.shadowDrawCalls}) tris=${s.triangles} sub=${s.renderSubmitTimeMs}ms | ${JSON.stringify(
          Object.fromEntries(
            Object.entries(s).filter(
              ([k]) =>
                ![
                  'id',
                  'screenshot',
                  'drawCalls',
                  'shadowDrawCalls',
                  'triangles',
                  'renderSubmitTimeMs',
                ].includes(k),
            ),
          ),
        )}`,
      );
    }
    if (data.consoleErrors.length > 0 || data.webgpuErrors.length > 0) {
      console.log('Errors:', {
        consoleErrors: data.consoleErrors,
        webgpuErrors: data.webgpuErrors,
      });
    }
    console.log(`Screenshots saved to: ${outDir}`);
  },
});
