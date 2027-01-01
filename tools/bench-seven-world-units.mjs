#!/usr/bin/env node
/**
 * Real-browser Phase 2 unit modeling, GPU skinning, VAT minion & 5v5 Draw-Call capture.
 *
 *   node tools/bench-seven-world-units.mjs --backend webgpu --out-dir ...
 *   node tools/bench-seven-world-units.mjs --backend webgl2 --out-dir ...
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
const outDir = getArg(
  '--out-dir',
  `C:/Users/62507/.gemini/antigravity/brain/d1b821a3-6f2d-4cb2-a5d1-0ab306ea5550/seven-world-phase2/${backend}`,
);
const appUrl = new URL('../apps/seven-world/package.json', import.meta.url);
const packagesRoot = fileURLToPath(new URL('../packages/', import.meta.url)).replaceAll('\\', '/');

const qs = new URLSearchParams({ debug: '1', quality: 'balanced', dayNight: 'day' });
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
let lastStats = null;
let captureRequest = null;
let captureResult = null;
ForwardRenderer.prototype.renderFrame = function (...renderArgs) {
  const res = origRenderFrame.apply(this, renderArgs);
  lastStats = {
    drawCalls: res.drawCalls,
    shadowDrawCalls: res.shadowDrawCalls,
    triangles: res.triangles,
    renderSubmitTimeMs: Number((res.renderSubmitTimeMs ?? 0).toFixed(3)),
  };
  const canvas = document.getElementById('viewport-canvas');
  if (captureRequest && canvas && canvas.width > 0 && canvas.height > 0) {
    captureResult = canvas.toDataURL('image/png');
    captureRequest = null;
  }
  return res;
};

const raf = () => new Promise((r) => requestAnimationFrame(r));
async function waitFrames(n) {
  for (let i = 0; i < n; i++) await raf();
}
async function snap(id) {
  captureResult = null;
  captureRequest = id;
  let tries = 0;
  while (captureResult === null && tries < 25) {
    await raf();
    tries++;
  }
  return { id, stats: lastStats, pngDataUrl: captureResult };
}

async function run() {
  const deadline = performance.now() + 90000;
  while (!window.__sevenWorldDebug && performance.now() < deadline) await raf();
  if (!window.__sevenWorldDebug) throw new Error('Timed out waiting for __sevenWorldDebug');
  const { renderer, world } = window.__sevenWorldDebug;
  await waitFrames(18);
  const loader = document.getElementById('sw-loader');
  if (loader) loader.style.display = 'none';

  // Switch to 5v5, lock in Vanguard (skips draft), advance waves right into mid-lane clash
  world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'setTeamSize', payload: { teamSize: 5 } });
  world.enqueueCommand({ tick: world.tick, actorId: 0, kind: 'pickHero', payload: { heroId: 'hero_vanguard' } });
  world.step();
  for (let i = 0; i < 1200; i++) world.step();
  renderer.setOverlayMode('none');
  renderer.setDayNightMode('day');

  // Hide HUD so models/towers/cliffs read cleanly in close-up verification
  const hud = document.getElementById('hud-root');
  if (hud) hud.style.display = 'none';

  const shots = [];
  const origDist = renderer.cameraController.distance;
  const origPitch = renderer.cameraController.pitch;
  const snapState = world.getSnapshot();

  // 1. Live minion wave cluster (VAT melee + ranged + siege if spawned)
  const waveUnit = snapState.units.find((u) => u.alive && u.archetypeId === 'minion_siege')
    || snapState.units.find((u) => u.alive && u.archetypeId === 'minion_melee');
  if (waveUnit) {
    renderer.cameraController.focusOn({ x: waveUnit.x, y: 1.0, z: waveUnit.z });
    renderer.cameraController.distance = 16;
    renderer.cameraController.pitch = (38 * Math.PI) / 180;
    await waitFrames(16);
    shots.push(await snap('minion_wave_vat'));
  }

  // 2. Dire obsidian-caged tower crown & terraced cliff face (framed high at y=6)
  renderer.cameraController.focusOn({ x: 58, y: 5.5, z: -2 });
  renderer.cameraController.distance = 27;
  renderer.cameraController.pitch = (32 * Math.PI) / 180;
  await waitFrames(16);
  shots.push(await snap('dire_tower_crown'));

  // 3. Radiant dual-ring astrolabe prism tower crown (framed high at y=5.5)
  renderer.cameraController.focusOn({ x: -58, y: 5.5, z: 0 });
  renderer.cameraController.distance = 26;
  renderer.cameraController.pitch = (32 * Math.PI) / 180;
  await waitFrames(16);
  shots.push(await snap('radiant_tower_crown'));

  // 4. Mid-lane overview restoring camera
  renderer.cameraController.distance = origDist;
  renderer.cameraController.pitch = origPitch;
  renderer.focusCamera(0, 0);
  await waitFrames(12);
  shots.push(await snap('clash_5v5_mid'));

  await send('pass', JSON.stringify({
    backendId: renderer.backendId,
    backendLabel: renderer.backendLabel,
    unitCount: snapState.units.filter((u) => u.alive).length,
    heroCount: snapState.units.filter((u) => u.alive && u.isHero).length,
    minionCount: snapState.units.filter((u) => u.alive && !u.isHero).length,
    consoleErrors,
    webgpuErrors,
    shots,
  }));
}

run().catch(fail);
`;

mkdirSync(outDir, { recursive: true });
await runBrowserCheck(appUrl.href, `index.html?${qs.toString()}`, runner, 180000, '1440,900', {
  onResult(raw) {
    const data = JSON.parse(raw);
    console.log(
      `=== Phase 2 Units Capture [${data.backendLabel}] alive=${data.unitCount} (heroes=${data.heroCount}, minions=${data.minionCount}) errors=${data.consoleErrors.length}/${data.webgpuErrors.length} ===`,
    );
    for (const s of data.shots) {
      if (s.pngDataUrl && s.pngDataUrl.startsWith('data:image/png;base64,')) {
        const buf = Buffer.from(s.pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
        const file = path.join(outDir, `${s.id}.png`);
        writeFileSync(file, buf);
      }
      console.log(
        `  ${s.id.padEnd(20)} dc=${s.stats?.drawCalls} (sh=${s.stats?.shadowDrawCalls}) tris=${s.stats?.triangles} sub=${s.stats?.renderSubmitTimeMs}ms`,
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
