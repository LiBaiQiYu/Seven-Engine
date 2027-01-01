#!/usr/bin/env node
/**
 * Real-browser dual-backend capture script for Seven World Phase 4 VFX (P2–P4):
 *   1. hero_projectiles_slashes — 5 skillshot meshes + hero melee crescent/ribbon slashes
 *   2. hero_zones_aoe           — bru_w_maelstrom, con_e_frost, mar_r_volley, ass_e_smoke, enc_r_sanctuary + detonations
 *   3. status_effects           — stun, root, slow, silence, disarm, shield, stasis, grievous, revealed
 *   4. river_splash_and_blink   — river splash ripples + blink/dash warp streaks + Enigma channeling Black Hole
 *   5. clash_5v5_vfx            — full 5v5 clash exercising all VFX banks concurrently
 *
 *   node tools/bench-seven-world-vfx-p4.mjs --backend webgpu --quality balanced --out-dir ...
 *   node tools/bench-seven-world-vfx-p4.mjs --backend webgl2 --quality balanced --out-dir ...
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
    'C:/Users/62507/.gemini/antigravity/brain/d1b821a3-6f2d-4cb2-a5d1-0ab306ea5550/seven-world-phase4',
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

function focusAt(x, z, renderer) {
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
  for (let i = 0; i < 20; i++) world.step();

  let injectedOverride = null;
  const origRender = renderer.render.bind(renderer);
  renderer.render = (snapshot, alpha, dt, camInput, follow) => {
    const out = injectedOverride && snapshot ? injectedOverride(snapshot) : snapshot;
    return origRender(out, alpha, dt, camInput, follow);
  };

  const baseSnap0 = world.step();
  const baseY = world.map ? world.map.getHeightAt(0, 0) : 0.8;
  const riverY = world.map ? world.map.blueprint.waterLevel : -1.35;
  const shots = [];

  // Build reusable showcase unit template from player snapshot
  const playerUnit = baseSnap0.units.find((u) => u.isPlayer) ?? baseSnap0.units[0];
  const makeUnit = (id, heroId, team, x, z, y, overrides = {}) => ({
    ...playerUnit,
    id,
    heroId,
    isPlayer: id === playerUnit.id,
    isHero: true,
    team,
    alive: true,
    visibleToActiveTeam: true,
    x,
    y,
    z,
    prevX: x - 0.1,
    prevY: y,
    prevZ: z,
    yaw: team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5,
    prevYaw: team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5,
    stunned: false,
    inStasis: false,
    shield: 0,
    debuffFlags: [],
    castPhase: 'none',
    castAbilityId: null,
    castProgress: 0,
    ...overrides,
  });

  // 1. P2/P3 Skillshot projectiles & melee slashes
  focusAt(0, 0, renderer);
  let projTick = 10000;
  injectedOverride = (base) => {
    const units = [
      makeUnit(901, 'hero_vanguard', 'blue', -8, -1.5, baseY),
      makeUnit(902, 'hero_controller', 'blue', -8, 1.5, baseY),
      makeUnit(903, 'hero_marksman', 'blue', -11, -3.0, baseY),
      makeUnit(904, 'hero_assassin', 'red', 7, -1.5, baseY),
      makeUnit(905, 'hero_enchanter', 'blue', -11, 3.0, baseY),
      makeUnit(906, 'hero_bruiser', 'red', 3, 1.0, baseY),
    ];
    const projectiles = [
      { id: 7001, sourceId: 901, team: 'blue', abilityId: 'van_q_wave', x: -1.5, y: baseY + 0.65, z: -2.0, prevX: -2.6, prevZ: -2.0, radius: 0.85, heightLayer: 'ground', damageType: 'physical', isAutoAttack: false, targetStructureId: null, kind: 'skillshot' },
      { id: 7002, sourceId: 902, team: 'blue', abilityId: 'con_q_orb', x: -0.5, y: baseY + 1.15, z: 0.5, prevX: -1.7, prevZ: 0.5, radius: 0.8, heightLayer: 'air', damageType: 'magical', isAutoAttack: false, targetStructureId: null, kind: 'skillshot' },
      { id: 7003, sourceId: 903, team: 'blue', abilityId: 'mar_q_pierce', x: 1.5, y: baseY + 1.15, z: -3.2, prevX: 0.2, prevZ: -3.2, radius: 0.65, heightLayer: 'air', damageType: 'physical', isAutoAttack: false, targetStructureId: null, kind: 'skillshot' },
      { id: 7004, sourceId: 904, team: 'red', abilityId: 'ass_q_shuriken', x: 0.8, y: baseY + 1.05, z: -0.6, prevX: 2.0, prevZ: -0.6, radius: 0.65, heightLayer: 'ground', damageType: 'physical', isAutoAttack: false, targetStructureId: null, kind: 'skillshot' },
      { id: 7005, sourceId: 905, team: 'blue', abilityId: 'enc_q_lumen', x: -2.5, y: baseY + 1.2, z: 3.1, prevX: -3.5, prevZ: 3.1, radius: 0.8, heightLayer: 'air', damageType: 'magical', isAutoAttack: false, targetStructureId: null, kind: 'skillshot' },
      { id: 7006, sourceId: 903, team: 'blue', abilityId: '', x: -5.5, y: baseY + 1.1, z: -2.6, prevX: -6.4, prevZ: -2.6, radius: 0.35, heightLayer: 'air', damageType: 'physical', isAutoAttack: true, targetStructureId: null, kind: 'unit-auto' },
    ];
    const events = projTick === 10000 ? [
      { kind: 'meleeSlash', tick: projTick, sourceId: 901, x: -6.2, y: baseY + 1.0, z: -1.5, yaw: Math.PI * 0.5, radius: 2.4, team: 'blue', style: 'vanguard' },
      { kind: 'meleeSlash', tick: projTick, sourceId: 906, x: 2.2, y: baseY + 1.0, z: 1.0, yaw: -Math.PI * 0.5, radius: 2.5, team: 'red', style: 'bruiser' },
      { kind: 'meleeSlash', tick: projTick, sourceId: 904, x: 5.5, y: baseY + 1.0, z: -1.5, yaw: -Math.PI * 0.5, radius: 2.2, team: 'red', style: 'assassin' },
    ] : [];
    return { ...base, tick: projTick, units, projectiles, delayedAoes: [], zones: [], vortices: [], combatEvents: events };
  };
  await waitFrames(1);
  projTick = 10001;
  await waitFrames(4);
  shots.push(await capture('hero_projectiles_slashes'));

  // 2. Active elemental zones + delayed AOE detonations
  let zoneTick = 20000;
  injectedOverride = (base) => {
    const units = [
      makeUnit(911, 'hero_bruiser', 'red', -8.0, -3.2, baseY),
      makeUnit(912, 'hero_controller', 'blue', -1.0, 2.8, baseY),
      makeUnit(913, 'hero_marksman', 'blue', 7.5, -2.5, baseY),
      makeUnit(914, 'hero_assassin', 'red', 7.5, 2.8, baseY),
      makeUnit(915, 'hero_enchanter', 'blue', -7.8, 3.0, baseY),
    ];
    const zones = [
      { id: 801, sourceId: 911, team: 'red', abilityId: 'bru_w_maelstrom', x: -8.0, y: baseY, z: -3.2, radius: 4.5, remainingSec: 2.5, durationSec: 3.5, isHealZone: false, visualStyle: 'default' },
      { id: 802, sourceId: 912, team: 'blue', abilityId: 'con_e_frost', x: -1.0, y: baseY, z: 2.8, radius: 4.6, remainingSec: 3.0, durationSec: 4.0, isHealZone: false, visualStyle: 'default' },
      { id: 803, sourceId: 913, team: 'blue', abilityId: 'mar_r_volley', x: 7.5, y: baseY, z: -2.5, radius: 4.6, remainingSec: 2.5, durationSec: 3.5, isHealZone: false, visualStyle: 'default' },
      { id: 804, sourceId: 914, team: 'red', abilityId: 'ass_e_smoke', x: 7.5, y: baseY, z: 2.8, radius: 4.2, remainingSec: 2.2, durationSec: 3.2, isHealZone: false, visualStyle: 'default' },
      { id: 805, sourceId: 915, team: 'blue', abilityId: 'enc_r_sanctuary', x: -7.8, y: baseY, z: 3.0, radius: 4.8, remainingSec: 2.2, durationSec: 3.0, isHealZone: true, visualStyle: 'heal' },
    ];
    const events = zoneTick === 20000 ? [
      { kind: 'aoeDetonate', tick: zoneTick, abilityId: 'bru_r_cleave', radius: 4.0, x: -3.2, y: baseY, z: -3.2 },
      { kind: 'aoeDetonate', tick: zoneTick, abilityId: 'ass_r_execute', radius: 3.6, x: 3.0, y: baseY, z: 0.4 },
    ] : [];
    return { ...base, tick: zoneTick, units, projectiles: [], delayedAoes: [], zones, vortices: [], combatEvents: events };
  };
  await waitFrames(1);
  zoneTick = 20001;
  await waitFrames(12);
  shots.push(await capture('hero_zones_aoe'));

  // 3. P4 Status effects lineup (stun, root, slow, silence, disarm, shield, stasis, grievous, revealed)
  let statusTick = 30000;
  injectedOverride = (base) => {
    const units = [
      makeUnit(921, 'hero_vanguard', 'blue', -12, -1.5, baseY, { stunned: true, debuffFlags: ['stun'] }),
      makeUnit(922, 'hero_bruiser', 'red', -8, 1.5, baseY, { debuffFlags: ['root'] }),
      makeUnit(923, 'hero_controller', 'blue', -4, -1.5, baseY, { debuffFlags: ['slow'] }),
      makeUnit(924, 'hero_marksman', 'red', 0, 1.5, baseY, { debuffFlags: ['silence'] }),
      makeUnit(925, 'hero_assassin', 'blue', 4, -1.5, baseY, { debuffFlags: ['disarm'] }),
      makeUnit(926, 'hero_enchanter', 'blue', 8, 1.5, baseY, { shield: 220 }),
      makeUnit(927, 'hero_enigma', 'red', 12, -1.5, baseY, { inStasis: true, debuffFlags: ['grievous', 'revealed'] }),
    ];
    return { ...base, tick: statusTick, units, projectiles: [], delayedAoes: [], zones: [], vortices: [], combatEvents: [] };
  };
  await waitFrames(16);
  shots.push(await capture('status_effects'));

  // 4. River splash + dash/blink warp streaks + Enigma channeling Black Hole
  focusAt(0, -8, renderer);
  let riverTick = 40000;
  injectedOverride = (base) => {
    const units = [
      makeUnit(931, 'hero_enigma', 'blue', -7.2, -9.2, riverY + 0.05, { castPhase: 'channel', castAbilityId: 'eni_r_blackhole', castProgress: 0.55 }),
      makeUnit(932, 'hero_controller', 'blue', 6.5, -10.0, riverY + 0.05),
      makeUnit(933, 'hero_assassin', 'red', 8.5, -6.5, riverY + 0.05),
      makeUnit(934, 'hero_bruiser', 'red', 0.2, -12.0, riverY + 0.05),
    ];
    const vortices = [
      { id: 501, sourceId: 931, team: 'blue', abilityId: 'eni_r_blackhole', x: 0.5, y: riverY + 0.05, z: -9.5, outerPullRadius: 7.2, controlRadius: 4.2, durationSec: 3.2, remainingSec: 1.8, elapsedSec: 1.4, channeled: true, visionRadius: 8.5 },
    ];
    const events = riverTick === 40000 ? [
      { kind: 'blink', tick: riverTick, unitId: 932, abilityId: 'con_d_blink', fromX: -2.0, fromZ: -12.8, toX: 6.5, toZ: -10.0 },
      { kind: 'dash', tick: riverTick, unitId: 933, fromX: 3.0, fromZ: -5.8, toX: 8.5, toZ: -6.5 },
      { kind: 'pullTether', tick: riverTick, sourceId: 934, targetId: 932, fromX: 0.2, fromZ: -12.0, toX: 6.5, toZ: -10.0 },
      { kind: 'aoeDetonate', tick: riverTick, abilityId: 'van_e_quake', radius: 3.8, x: 4.5, y: riverY + 0.05, z: -12.0 },
    ] : [];
    return { ...base, tick: riverTick, units, projectiles: [], delayedAoes: [], zones: [], vortices, combatEvents: events };
  };
  await waitFrames(1);
  riverTick = 40001;
  await waitFrames(5);
  shots.push(await capture('river_splash_and_blink'));

  // 5. Restore real simulation for 5v5 clash VFX check
  injectedOverride = null;
  focusAt(0, 0, renderer);
  await waitFrames(18);
  shots.push(await capture('clash_5v5_vfx'));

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
      `=== Seven World P4 VFX [${backend}] (${data.backendLabel}, ${data.canvasWidth}x${data.canvasHeight}, quality=${data.qualityTier}) errors=${data.consoleErrors.length}/${data.webgpuErrors.length} ===`,
    );
    for (const s of savedShots) {
      console.log(
        `  ${s.id.padEnd(26)} dc=${s.drawCalls} (sh=${s.shadowDrawCalls}) tris=${s.triangles} sub=${s.renderSubmitTimeMs}ms`,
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
