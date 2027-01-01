import { describe, expect, it } from 'vitest';
import { type AudioClipGenerator, MockAudioBackend } from '@ure/audio';
import { HERO_ROSTER } from '../../apps/seven-world/src/data/heroes-defs';
import { M2_ITEMS } from '../../apps/seven-world/src/data/items-defs';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { SevenWorldAudioDirector } from '../../apps/seven-world/src/audio/audio-director';
import { detectGroundSurface } from '../../apps/seven-world/src/audio/acoustic-world';
import { resolveAbilityEvent } from '../../apps/seven-world/src/audio/ability-audio-map';
import { buildThemeScore, THEME_DURATION_SEC } from '../../apps/seven-world/src/audio/music-score';
import { renderThemeStem, renderThemeStinger } from '../../apps/seven-world/src/audio/music-synth';
import { buildSevenWorldAudioEvents } from '../../apps/seven-world/src/audio/sfx-events';
import { registerAbilitySynthClips } from '../../apps/seven-world/src/audio/sfx-synth-abilities';
import { registerCombatSynthClips } from '../../apps/seven-world/src/audio/sfx-synth-combat';
import { registerEnvSynthClips } from '../../apps/seven-world/src/audio/sfx-synth-env';
import { registerHeroSignatureSynthClips } from '../../apps/seven-world/src/audio/sfx-synth-hero-sigs';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { SIM_DT, SimWorld } from '../../apps/seven-world/src/sim/sim-world';

describe('Seven World MOBA Audio Integration & Stress Suite', () => {
  it('aligns spatial stereo panning accurately under both lol-45 (-45°) and flat-0 (0°) cameras', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x1234, { matchLoop: true, aiHeroes: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    director.unlock();

    const snap = world.getSnapshot();
    // 1. Default lol-45 camera centered at origin -> screen-right is (+X, +Z)
    director.update(
      snap,
      SIM_DT,
      { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
      0,
    );
    const r45 = director.audio.triggerEvent('skill.fire.cast', {
      position: { x: 14, y: 0, z: 14 },
      priority: 0,
    });
    const l45 = director.audio.triggerEvent('skill.frost.cast', {
      position: { x: -14, y: 0, z: -14 },
      priority: 0,
    });
    expect(r45?.effectivePan ?? 0).toBeGreaterThan(0.75);
    expect(l45?.effectivePan ?? 0).toBeLessThan(-0.75);

    // 2. Orthogonal flat-0 camera centered at origin -> screen-right is (+X, 0)
    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const r0 = director.audio.triggerEvent('skill.lightning.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    const l0 = director.audio.triggerEvent('skill.arcane.cast', {
      position: { x: -14, y: 0, z: 0 },
      priority: 0,
    });
    expect(r0?.effectivePan ?? 0).toBeGreaterThan(0.75);
    expect(l0?.effectivePan ?? 0).toBeLessThan(-0.75);

    // 3. Listener is anchored strictly to the camera target, even when a player hero is nearby.
    const hero = snap.units.find((u) => u.isPlayer);
    expect(hero).toBeDefined();
    if (hero) {
      const camX = hero.x + 2;
      const camZ = hero.z + 3;
      director.update(
        snap,
        SIM_DT,
        { targetX: camX, targetY: hero.y, targetZ: camZ, yaw: 0, distance: 32 },
        0,
      );
      const lp = director.getDebugSnapshot().listener.position;
      expect(lp.x).toBeCloseTo(camX, 5);
      expect(lp.z).toBeCloseTo(camZ, 5);
    }

    // 4. Moving the camera pan position flips a fixed world sound across the screen center.
    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const rightOfCam = director.audio.triggerEvent('skill.shadow.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    expect(rightOfCam?.effectivePan ?? 0).toBeGreaterThan(0.4);

    director.update(snap, SIM_DT, { targetX: 28, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    const leftOfCam = director.audio.triggerEvent('skill.light.cast', {
      position: { x: 14, y: 0, z: 0 },
      priority: 0,
    });
    expect(leftOfCam?.effectivePan ?? 0).toBeLessThan(-0.3);

    director.dispose();
  });

  it('switches reverb zones accurately and distinguishes all 5 ground footstep surfaces', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x5678, { matchLoop: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    director.unlock();
    const snap = world.getSnapshot();

    expect(detectGroundSurface(map, 0, 0)).toBe('stone'); // bridge
    expect(detectGroundSurface(map, -50, 0)).toBe('dirt'); // main lane
    expect(detectGroundSurface(map, -30, -9)).toBe('grass'); // brush
    expect(detectGroundSurface(map, 0, -12)).toBe('water'); // river shallows
    expect(detectGroundSurface(map, -140.5, 10.5)).toBe('wood'); // shop deck

    director.update(snap, SIM_DT, { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 32 }, 0);
    expect(director.getDebugSnapshot().reverb.preset).toBe('stone-bridge');

    director.update(
      snap,
      SIM_DT,
      { targetX: 0, targetY: -1.4, targetZ: -12, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('waterside');

    director.update(
      snap,
      SIM_DT,
      { targetX: -120, targetY: 2.4, targetZ: 0, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('chamber');

    director.update(
      snap,
      SIM_DT,
      { targetX: -45, targetY: 0, targetZ: 0, yaw: 0, distance: 32 },
      0,
    );
    expect(director.getDebugSnapshot().reverb.preset).toBe('canyon');

    director.dispose();
  });

  it('starts 4-layer ambient soundscape with bounded brazier pooling across 28+ braziers', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x7711, { matchLoop: true });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, { backend, headlessMusicStub: true });
    const fakeBraziers = Array.from({ length: 28 }, (_, i) => ({
      x: -120 + i * 9,
      y: 1.5,
      z: i % 2 === 0 ? -9 : 9,
    }));
    director.setAmbientAnchors({
      braziers: fakeBraziers,
      waterfalls: [
        { x: -0.5, y: -6, z: -17.5 },
        { x: -0.5, y: -6, z: 17.5 },
      ],
      lava: [{ x: 24, y: -24, z: -46 }],
      shrines: [{ x: -95, y: 2, z: -10 }],
    });
    director.unlock();
    director.update(
      world.getSnapshot(),
      SIM_DT,
      { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
      0.2,
    );

    const ids = [...backend.activeVoices.keys()];
    expect(ids).toContain('env.global.wind');
    expect(ids).toContain('env.waterfall.0');
    expect(ids).toContain('env.river.0');
    expect(ids.filter((id) => id.startsWith('env.brazier.pool.')).length).toBe(4);
    expect(ids.filter((id) => id.startsWith('__music_layer_')).length).toBe(4);

    director.dispose();
  });

  it('handles 300 ticks of heavy 3v3 teamfight audio under strict voice cap and CPU budget', () => {
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const world = new SimWorld(map, 'blue', 0x9988, {
      matchLoop: true,
      aiHeroes: true,
      enableAugments: true,
    });
    const backend = new MockAudioBackend();
    const director = new SevenWorldAudioDirector(map, {
      backend,
      headlessMusicStub: true,
      maxVoices: 36,
      maxOneShots: 32,
    });
    director.unlock();

    const t0 = performance.now();
    for (let tick = 0; tick < 300; tick++) {
      const snap = world.step();
      director.update(
        snap,
        SIM_DT,
        { targetX: 0, targetY: 0, targetZ: 0, yaw: -Math.PI / 4, distance: 32 },
        0.3,
      );
      // Inject burst combat spam every 5th tick to stress voice manager
      if (tick % 5 === 0) {
        for (let k = 0; k < 20; k++) {
          director.audio.triggerEvent('attack.hit.physical', {
            position: { x: -10 + k, y: 0, z: (k % 3) - 1 },
          });
        }
        director.audio.triggerEvent('skill.physical.wallslam', {
          position: { x: 2, y: 0, z: 0 },
          priority: 0,
        });
      }
      expect(backend.activeVoices.size).toBeLessThanOrEqual(36);
    }
    const elapsedMs = performance.now() - t0;
    const dbg = director.getDebugSnapshot();
    expect(dbg.peakActiveVoices).toBeLessThanOrEqual(36);
    expect(dbg.coalescedCount + dbg.culledCount + dbg.stolenCount).toBeGreaterThan(0);
    // Entire 300-tick sim + heavy audio stress should stay fast (<< 2ms/tick audio overhead)
    expect(elapsedMs / 300).toBeLessThan(12);

    // Original music score sanity check
    const notes = buildThemeScore();
    expect(THEME_DURATION_SEC).toBeCloseTo(128.0, 4);
    expect(notes.length).toBeGreaterThan(400);
    const instruments = new Set(notes.map((n) => n.instrument));
    expect(instruments.size).toBeGreaterThanOrEqual(10);

    director.dispose();
  });

  it('passes complete DSP signal-quality, DC offset, loop-seam, and variation audit at 44.1 kHz', () => {
    const generators = new Map<string, AudioClipGenerator>();
    const reg = (id: string, gen: AudioClipGenerator): void => {
      generators.set(id, gen);
    };
    registerCombatSynthClips(reg);
    registerAbilitySynthClips(reg);
    registerHeroSignatureSynthClips(reg);
    registerEnvSynthClips(reg);

    const events = buildSevenWorldAudioEvents();
    const loopClipIds = new Set<string>([
      'sw:env.wind.canyon',
      'sw:env.biome.radiant',
      'sw:env.biome.dire',
      'sw:env.biome.river',
      'sw:env.waterfall',
      'sw:env.river.flow',
      'sw:env.brazier.fire',
      'sw:env.shrine.hum',
      'sw:env.rune.hum',
      'sw:env.detail.wind.gust',
    ]);
    for (const ev of events) {
      for (const cid of ev.clips) {
        expect(generators.has(cid), `Missing generator for event ${ev.id} clip ${cid}`).toBe(true);
        if (ev.loop) loopClipIds.add(cid);
      }
    }

    const renderedMono = new Map<string, Float32Array>();
    for (const [clipId, gen] of generators) {
      const pcm = gen(44100);
      const channels = pcm instanceof Float32Array ? [pcm] : pcm;
      expect(channels.length, clipId).toBeGreaterThanOrEqual(1);
      for (let c = 0; c < channels.length; c++) {
        const ch = channels[c];
        expect(ch, `${clipId}[${c}]`).toBeDefined();
        if (!ch) continue;
        expect(ch.length, `${clipId}[${c}]`).toBeGreaterThanOrEqual(128);
        let peak = 0;
        let sum = 0;
        let nonFiniteIdx = -1;
        for (let i = 0; i < ch.length; i++) {
          const s = ch[i] ?? 0;
          if (!Number.isFinite(s) && nonFiniteIdx < 0) nonFiniteIdx = i;
          const a = Math.abs(s);
          if (a > peak) peak = a;
          sum += s;
        }
        expect(nonFiniteIdx, `${clipId}[${c}] finite`).toBe(-1);
        const mean = sum / ch.length;
        expect(peak, `${clipId}[${c}] peak`).toBeGreaterThanOrEqual(0.18);
        expect(peak, `${clipId}[${c}] peak`).toBeLessThanOrEqual(0.99);
        expect(Math.abs(mean), `${clipId}[${c}] DC`).toBeLessThan(0.025);
        if (loopClipIds.has(clipId)) {
          const seam = Math.abs((ch[0] ?? 0) - (ch[ch.length - 1] ?? 0));
          expect(seam, `${clipId}[${c}] loop seam`).toBeLessThan(0.08);
        }
        if (c === 0) renderedMono.set(clipId, ch);
      }
    }

    // Verify dual-variant clips are genuinely distinct (not duplicated).
    for (const [clipId, ch0] of renderedMono) {
      if (!clipId.endsWith('.0')) continue;
      const peer = renderedMono.get(`${clipId.slice(0, -2)}.1`);
      if (!peer) continue;
      const minLen = Math.min(ch0.length, peer.length);
      let diffSq = 0;
      for (let i = 0; i < minLen; i++) {
        const d = (ch0[i] ?? 0) - (peer[i] ?? 0);
        diffSq += d * d;
      }
      expect(Math.sqrt(diffSq / Math.max(1, minLen)), `${clipId} vs .1`).toBeGreaterThan(1e-3);
    }
  });

  it('routes all 7 heroes & active items accurately including Enigma void vortex, Marksman volley, stasis & radar', () => {
    const eventsById = new Map(buildSevenWorldAudioEvents().map((e) => [e.id, e]));
    const allAbilities = [
      ...HERO_ROSTER.flatMap((h) => h.abilities.map((a) => a.id)),
      ...M2_ITEMS.flatMap((it) => (it.active ? [it.active.id] : [])),
    ];
    for (const abId of allAbilities) {
      for (const stage of ['cast', 'prep', 'detonate', 'loop'] as const) {
        const evId = resolveAbilityEvent(abId, stage);
        const def = eventsById.get(evId);
        expect(def, `${abId} (${stage}) -> ${evId}`).toBeDefined();
        if (stage === 'loop') {
          expect(def?.loop, `${abId} loop event ${evId} must have loop: true`).toBe(true);
        }
      }
    }

    // Enigma live simulation audio bridge verification
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const enigmaWorld = new SimWorld(map, 'blue', 0x4209, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const enigmaBackend = new MockAudioBackend();
    const enigmaDirector = new SevenWorldAudioDirector(map, {
      backend: enigmaBackend,
      headlessMusicStub: true,
    });
    enigmaDirector.unlock();

    const triggeredClips = new Set<string>();
    const origStart = enigmaBackend.startVoice.bind(enigmaBackend);
    enigmaBackend.startVoice = (sourceId, clipId, params) => {
      triggeredClips.add(clipId);
      origStart(sourceId, clipId, params);
    };

    const dummy = enigmaWorld.getUnit(102);
    expect(dummy).toBeDefined();
    if (!dummy) return;
    enigmaWorld.enqueueCommand({
      tick: enigmaWorld.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: dummy.x - 5, z: dummy.z },
    });
    enigmaDirector.update(
      enigmaWorld.step(),
      SIM_DT,
      { targetX: dummy.x, targetY: 0, targetZ: dummy.z, yaw: 0, distance: 30 },
      0,
    );

    const castSlot = (
      slot: 'q' | 'w' | 'e' | 'r' | 'd',
      tx: number,
      tz: number,
      tid?: number,
    ): void => {
      enigmaWorld.enqueueCommand({
        tick: enigmaWorld.tick,
        actorId: 0,
        kind: 'castAbility',
        payload: {
          slot,
          targetX: tx,
          targetZ: tz,
          ...(tid !== undefined ? { targetId: tid } : {}),
        },
      });
    };
    const pump = (ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        enigmaDirector.update(
          enigmaWorld.step(),
          SIM_DT,
          { targetX: dummy.x, targetY: 0, targetZ: dummy.z, yaw: 0, distance: 30 },
          0,
        );
      }
    };

    castSlot('q', dummy.x, dummy.z, dummy.id);
    pump(12);
    castSlot('w', dummy.x - 2, dummy.z);
    pump(12);
    castSlot('e', dummy.x, dummy.z);
    pump(12);
    expect(
      [...enigmaBackend.activeVoices.values()].some((v) => v.clipId === 'sw:sig.void-pulse-loop'),
    ).toBe(true);
    expect(
      triggeredClips.has('sw:skill.lightning-cast.0') ||
        triggeredClips.has('sw:skill.lightning-cast.1'),
    ).toBe(false);

    castSlot('r', dummy.x, dummy.z);
    pump(14);
    expect(triggeredClips.has('sw:sig.void-blackhole-open')).toBe(true);
    expect([...enigmaBackend.activeVoices.keys()].some((k) => k.startsWith('__vortex_'))).toBe(
      true,
    );
    expect(triggeredClips.has('sw:sig.void-blackhole-loop')).toBe(true);

    // Interrupt Black Hole with stun -> loop stops and collapse SFX plays
    enigmaWorld.applyModifierToUnit(
      enigmaWorld.getPlayer().id,
      {
        id: 'test_stun',
        label: '打断',
        polarity: 'debuff',
        dispelTier: 'strong',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 0.4,
        statusFlags: ['stun'],
      },
      999,
    );
    pump(4);
    expect(triggeredClips.has('sw:sig.void-blackhole-collapse')).toBe(true);
    expect([...enigmaBackend.activeVoices.keys()].some((k) => k.startsWith('__vortex_'))).toBe(
      false,
    );

    pump(20);
    // Count void-blink vs generic warp-blink on Enigma D
    const blinkBefore = [...triggeredClips].filter((c) =>
      c.startsWith('sw:skill.warp-blink.'),
    ).length;
    castSlot('d', dummy.x - 10, dummy.z);
    pump(4);
    const hasVoidBlink = [...triggeredClips].some((c) => c.startsWith('sw:sig.void-blink.'));
    const blinkAfter = [...triggeredClips].filter((c) =>
      c.startsWith('sw:skill.warp-blink.'),
    ).length;
    expect(hasVoidBlink).toBe(true);
    expect(blinkAfter).toBe(blinkBefore);
    expect([...triggeredClips].some((c) => c.startsWith('sw:sig.void-malefice.'))).toBe(true);
    expect([...triggeredClips].some((c) => c.startsWith('sw:sig.void-summon.'))).toBe(true);

    // Stasis transition cue
    enigmaWorld.applyModifierToUnit(
      enigmaWorld.getPlayer().id,
      {
        id: 'test_stasis',
        label: '凝滞',
        polarity: 'buff',
        dispelTier: 'undispellable',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: 0.5,
        statusFlags: ['stasis'],
      },
      enigmaWorld.getPlayer().id,
    );
    pump(2);
    expect(triggeredClips.has('sw:skill.stasis')).toBe(true);

    // Standalone vision zone -> radar scan SFX (requires matchLoop: true for shop economy)
    enigmaDirector.dispose();
    const scanWorld = new SimWorld(map, 'blue', 0x4210, {
      matchLoop: true,
      aiHeroes: false,
      playerHeroId: 'hero_enigma',
    });
    const scanBackend = new MockAudioBackend();
    const scanDirector = new SevenWorldAudioDirector(map, {
      backend: scanBackend,
      headlessMusicStub: true,
    });
    scanDirector.unlock();
    const scanClips = new Set<string>();
    const origScanStart = scanBackend.startVoice.bind(scanBackend);
    scanBackend.startVoice = (sourceId, clipId, params) => {
      scanClips.add(clipId);
      origScanStart(sourceId, clipId, params);
    };
    const scanPlayer = scanWorld.getPlayer();
    if (scanPlayer.economy) scanPlayer.economy.gold += 2000;
    scanWorld.enqueueCommand({
      tick: scanWorld.tick,
      actorId: 0,
      kind: 'buyItem',
      payload: { itemId: 'item_starlight_scanner' },
    });
    scanDirector.update(
      scanWorld.step(),
      SIM_DT,
      { targetX: -137, targetY: 0, targetZ: 0, yaw: 0, distance: 30 },
      0,
    );
    scanWorld.enqueueCommand({
      tick: scanWorld.tick,
      actorId: 0,
      kind: 'useItem',
      payload: { activeIndex: 0, targetX: -125, targetZ: 0 },
    });
    for (let i = 0; i < 3; i++) {
      scanDirector.update(
        scanWorld.step(),
        SIM_DT,
        { targetX: -137, targetY: 0, targetZ: 0, yaw: 0, distance: 30 },
        0,
      );
    }
    expect([...scanClips].some((c) => c.startsWith('sw:sig.radar-scan.'))).toBe(true);
    scanDirector.dispose();

    // Marksman Q & R Volley loop verification (must NOT loop nature heal chord!)
    const marWorld = new SimWorld(map, 'blue', 0x5209, {
      matchLoop: false,
      aiHeroes: false,
      playerHeroId: 'hero_marksman',
    });
    const marBackend = new MockAudioBackend();
    const marDirector = new SevenWorldAudioDirector(map, {
      backend: marBackend,
      headlessMusicStub: true,
    });
    marDirector.unlock();
    const marClips = new Set<string>();
    const origMarStart = marBackend.startVoice.bind(marBackend);
    marBackend.startVoice = (sourceId, clipId, params) => {
      marClips.add(clipId);
      origMarStart(sourceId, clipId, params);
    };
    const marPlayer = marWorld.getPlayer();
    marWorld.enqueueCommand({
      tick: marWorld.tick,
      actorId: 0,
      kind: 'teleport',
      payload: { x: 0, z: 0 },
    });
    marDirector.update(
      marWorld.step(),
      SIM_DT,
      { targetX: 0, targetY: 0, targetZ: 0, yaw: 0, distance: 30 },
      0,
    );
    marWorld.enqueueCommand({
      tick: marWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: 10, targetZ: 0 },
    });
    for (let i = 0; i < 8; i++) {
      marDirector.update(
        marWorld.step(),
        SIM_DT,
        { targetX: marPlayer.x, targetY: 0, targetZ: marPlayer.z, yaw: 0, distance: 30 },
        0,
      );
    }
    expect([...marClips].some((c) => c.startsWith('sw:sig.bow-pierce.'))).toBe(true);
    marWorld.enqueueCommand({
      tick: marWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'r', targetX: marPlayer.x + 6, targetZ: marPlayer.z },
    });
    for (let i = 0; i < 12; i++) {
      marDirector.update(
        marWorld.step(),
        SIM_DT,
        { targetX: marPlayer.x, targetY: 0, targetZ: marPlayer.z, yaw: 0, distance: 30 },
        0,
      );
    }
    expect(marClips.has('sw:sig.bow-volley-loop')).toBe(true);
    expect([...marClips].some((c) => c.startsWith('sw:skill.nature-heal.'))).toBe(false);

    // Skillshot hit confirmation (mar_q_pierce), bounty, hero-kill & draft UI cues
    const pierceTarget = marWorld.spawnMinion('red', 'melee', marPlayer.x + 5, marPlayer.z);
    pierceTarget.hp = 120;
    marPlayer.abilityCooldowns.set('q', 0);
    marWorld.enqueueCommand({
      tick: marWorld.tick,
      actorId: 0,
      kind: 'castAbility',
      payload: { slot: 'q', targetX: pierceTarget.x, targetZ: pierceTarget.z },
    });
    for (let i = 0; i < 16; i++) {
      marDirector.update(
        marWorld.step(),
        SIM_DT,
        { targetX: marPlayer.x, targetY: 0, targetZ: marPlayer.z, yaw: 0, distance: 30 },
        0,
      );
    }
    expect([...marClips].some((c) => c.startsWith('sw:sig.bow-pierce-hit.'))).toBe(true);
    expect(marClips.has('sw:ui.bounty')).toBe(true);

    const enemyHero = marWorld.spawnMinion('red', 'super', marPlayer.x + 3, marPlayer.z);
    marDirector.audio.triggerEvent('combat.hero.kill', { priority: 0 });
    marDirector.playUiDraft('pick');
    marDirector.playUiDraft('reroll');
    marDirector.playUiDraft('augment');
    expect(enemyHero.alive).toBe(true);
    expect(marClips.has('sw:out.hero-kill')).toBe(true);
    expect(marClips.has('sw:ui.draft-pick')).toBe(true);
    expect(marClips.has('sw:ui.draft-reroll')).toBe(true);
    expect(marClips.has('sw:ui.augment-pick')).toBe(true);
    marDirector.dispose();
  });

  it('masters music-synth stems & victory stinger with zero clipping, low DC, and seamless loops', () => {
    const cases: readonly {
      label: string;
      isStem: boolean;
      left: Float32Array;
      right: Float32Array;
    }[] = [
      { label: 'normal', isStem: true, ...renderThemeStem('normal', 16000) },
      { label: 'combat', isStem: true, ...renderThemeStem('combat', 16000) },
      { label: 'victory', isStem: false, ...renderThemeStinger('victory', 16000) },
    ];
    for (const c of cases) {
      let peak = 0;
      let sumL = 0;
      let sumR = 0;
      let nonFinite = 0;
      for (let i = 0; i < c.left.length; i++) {
        const l = c.left[i] ?? 0;
        const r = c.right[i] ?? 0;
        if (!Number.isFinite(l) || !Number.isFinite(r)) nonFinite++;
        const a = Math.max(Math.abs(l), Math.abs(r));
        if (a > peak) peak = a;
        sumL += l;
        sumR += r;
      }
      expect(nonFinite, `${c.label} finite`).toBe(0);
      expect(peak, `${c.label} peak`).toBeGreaterThanOrEqual(0.25);
      expect(peak, `${c.label} peak`).toBeLessThanOrEqual(0.96);
      expect(Math.abs(sumL / c.left.length), `${c.label} DC L`).toBeLessThan(0.01);
      expect(Math.abs(sumR / c.right.length), `${c.label} DC R`).toBeLessThan(0.01);
      if (c.isStem) {
        const last = c.left.length - 1;
        const wrapJumpL = Math.abs((c.left[0] ?? 0) - (c.left[last] ?? 0));
        const wrapJumpR = Math.abs((c.right[0] ?? 0) - (c.right[last] ?? 0));
        const clickL = Math.abs(
          (c.left[0] ?? 0) - (c.left[last] ?? 0) - ((c.left[last] ?? 0) - (c.left[last - 1] ?? 0)),
        );
        const clickR = Math.abs(
          (c.right[0] ?? 0) -
            (c.right[last] ?? 0) -
            ((c.right[last] ?? 0) - (c.right[last - 1] ?? 0)),
        );
        expect(wrapJumpL, `${c.label} seam L`).toBeLessThan(0.025);
        expect(wrapJumpR, `${c.label} seam R`).toBeLessThan(0.025);
        expect(clickL, `${c.label} click L`).toBeLessThan(0.015);
        expect(clickR, `${c.label} click R`).toBeLessThan(0.015);
      }
    }
  }, 15000);
});
