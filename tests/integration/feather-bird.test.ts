import { describe, expect, it } from 'vitest';
import { VERTEX_ATTRIBUTE_LOCATIONS } from '@ure/geometry';
import { MAX_GPU_SKIN_JOINTS } from '@ure/renderer-core/contract';
import { createFeatherParams } from '@ure/renderer-core/experimental';
import { Vector3 } from '@ure/math';
import { AudioSystem, MockAudioBackend } from '@ure/audio';
import { createBird } from '../../apps/examples/feather-bird/src/bird';
import { createFeatherBirdSound } from '../../apps/examples/feather-bird/src/scene/sound';
import type { PerchFrame } from '../../apps/examples/feather-bird/src/bird/types';
import { buildRig } from '../../apps/examples/feather-bird/src/bird/rig';
import { MOUNTAIN_GEM } from '../../apps/examples/feather-bird/src/bird/species';
import { createSolver, Pose } from '../../apps/examples/feather-bird/src/bird/pose';
import { Mind } from '../../apps/examples/feather-bird/src/bird/motion/mind';
import { PreenLayer } from '../../apps/examples/feather-bird/src/bird/motion/preen';
import { buildFeatherBuffer } from '../../apps/examples/feather-bird/src/bird/mesh-pack';
import { paletteMatrices, PALETTES } from '../../apps/examples/feather-bird/src/bird/palettes';

describe('feather-bird example port contracts', () => {
  it('builds the reference 84-bone hummingbird rig within the 128-joint GPU palette', () => {
    const rig = buildRig(MOUNTAIN_GEM);
    expect(rig.list).toHaveLength(84);
    expect(rig.list.length).toBeLessThanOrEqual(MAX_GPU_SKIN_JOINTS);
    expect(rig.wings.L.primaries).toHaveLength(MOUNTAIN_GEM.wing.primaries);
    expect(rig.wings.R.secondaries).toHaveLength(MOUNTAIN_GEM.wing.secondaries);
    expect(rig.rectrices).toHaveLength(MOUNTAIN_GEM.tail.rectrices * 2);
    for (const name of ['hips', 'head', 'gular', 'sternum', 'bill', 'jaw', 'tail', 'tarsus.L']) {
      expect(rig.index(name)).toBeTypeOf('number');
    }
    const joints = rig.updateMatrices();
    expect(joints).toHaveLength(84 * 16);
    expect(Array.from(joints).every((v) => Number.isFinite(v))).toBe(true);
  });

  it('drives feather params and bone matrices from a posed bird solver', () => {
    const rig = buildRig(MOUNTAIN_GEM);
    const feather = createFeatherParams();
    const solve = createSolver(rig, feather);
    const pose = new Pose();
    pose.fluff = 0.25;
    pose.lift[2] = 0.4;
    pose.gorget = 0.5;
    pose.crest = 0.3;
    pose.wing.L.spread = 0.75;
    pose.wing.R.out = 0.2;
    pose.wing.R.twist = 0.15;
    pose.tailFan = 0.6;
    pose.headYaw = 0.4;
    pose.jaw = 0.5;
    pose.tongueOut = 0.7;
    solve(pose);
    expect(feather.fluff).toBeCloseTo(0.25, 5);
    expect(feather.lift[2]).toBeCloseTo(0.4, 5);
    expect(feather.lift[0]).toBeCloseTo(0.27, 5);
    expect(feather.gorget).toBeCloseTo(0.5, 5);
    expect(feather.crest).toBeCloseTo(0.3, 5);
    expect(feather.wingSpread[0]).toBeCloseTo(0.75, 5);
    expect(feather.wingOut[2]).toBeCloseTo(0.2, 5);
    expect(feather.wingOut[3]).toBeCloseTo(0.15, 5);
    expect(feather.wingSpan.some((v) => Math.abs(v) > 0.01)).toBe(true);
    rig.updateMatrices();
    expect(solve.billReach).toBeGreaterThan(0.3);
    expect(solve.tip.length()).toBeGreaterThan(0.3);
    expect(Array.from(rig.jointMatrices).every((v) => Number.isFinite(v))).toBe(true);
  });

  it('packs the ADR-0107 feather vertex contract into CUSTOM_0..CUSTOM_7', () => {
    const buffer = buildFeatherBuffer({
      pos: [0.1, 0.2, 0.3],
      nor: [0, 1, 0],
      uv: [0.25, 0.5],
      root: [0.01, 0.02, 0.03],
      hinge: [0, 0, 1],
      data: [0.37, 2.5, 0.8, 3],
      iriN: [0.4, 0.5, 0.6],
      cBase: [0.1, 0.2, 0.3, 0.4],
      cTip: [0.5, 0.6, 0.7, 0.8],
      cIri: [0.9, 0.8, 0.7, 0.5],
      cIri2: [0.2, 0.3, 0.4, 0.6],
      si: [7, 0, 0, 0],
      sw: [1, 0, 0, 0],
      idx: [0, 0, 0],
    });
    expect(buffer.vertexCount).toBe(1);
    expect(buffer.strideBytes).toBe(40 * 4);
    const bySemantic = new Map(buffer.attributes.map((a) => [a.semantic, a]));
    const order = [
      'CUSTOM_0',
      'CUSTOM_1',
      'CUSTOM_2',
      'CUSTOM_3',
      'CUSTOM_4',
      'CUSTOM_5',
      'CUSTOM_6',
      'CUSTOM_7',
    ] as const;
    order.forEach((semantic, i) => {
      const attr = bySemantic.get(semantic);
      expect(attr?.offsetBytes).toBe((8 + i * 4) * 4);
      expect(attr?.location).toBe(VERTEX_ATTRIBUTE_LOCATIONS[semantic]);
    });
    const d = buffer.data;
    const expectNear = (offset: number, expected: number[]) => {
      expected.forEach((value, i) => {
        expect(d[offset + i]).toBeCloseTo(value, 5);
      });
    };
    expectNear(0, [0.1, 0.2, 0.3, 0, 1, 0, 0.25, 0.5]);
    expectNear(8, [0.01, 0.02, 0.03, 0.37]);
    expectNear(12, [0, 0, 1, 2.5]);
    expectNear(16, [0.8, 3, 0, 0]);
    expectNear(20, [0.4, 0.5, 0.6, 0]);
    expectNear(24, [0.1, 0.2, 0.3, 0.4]);
    expectNear(28, [0.5, 0.6, 0.7, 0.8]);
    expectNear(32, [0.9, 0.8, 0.7, 0.5]);
    expectNear(36, [0.2, 0.3, 0.4, 0.6]);
  });

  it('keeps the reference palette matrices as identity for the baseline species', () => {
    const base = PALETTES[0];
    expect(base).toBeDefined();
    if (!base) return;
    const mats = paletteMatrices(base);
    expect(mats).toHaveLength(4);
    for (const m of mats) {
      const e = m.elements;
      expect(e[0]).toBeCloseTo(1, 5);
      expect(e[4]).toBeCloseTo(1, 5);
      expect(e[8]).toBeCloseTo(1, 5);
      expect(Math.abs(e[1] ?? 0) + Math.abs(e[2] ?? 0) + Math.abs(e[3] ?? 0)).toBeLessThan(1e-5);
    }
  });

  it('runs the ported hop / flee state machines and palette transition', () => {
    const bird = createBird();
    const flatPerch = (x: number, out: PerchFrame): PerchFrame => {
      out.point.set(x, 0.03, 0.02);
      out.up.set(0, 1, 0);
      out.tangent.set(1, 0, 0);
      out.radius = 0.04;
      return out;
    };
    bird.rootPosition.set(0.2, 0.03, 0.02);
    bird.setPerch(flatPerch, [-0.25, 0.65]);
    bird.update(0);
    expect(bird.perched).toBe(true);
    expect(bird.hopBy(0.18)).toBe(true);
    for (let i = 0; i < 50; i++) bird.update(1 / 60);
    expect(bird.rootPosition.x).toBeCloseTo(0.38, 2);
    expect(bird.busy).toBe(false);
    expect(bird.flee()).toBe(true);
    for (let i = 0; i < 80; i++) bird.update(1 / 60);
    expect(bird.fleeing).toBe(true);
    expect(bird.visible).toBe(false);
    const before = bird.paletteIndex;
    expect(bird.changePalette()).toBe((before + 1) % PALETTES.length);
    for (let i = 0; i < 60; i++) bird.update(1 / 60);
    expect(bird.paletteIndex).toBe((before + 1) % PALETTES.length);
  }, 20_000);

  it('lets the bird forage and swallow a seed placed in reach', () => {
    const bird = createBird({ seed: 11 });
    const flatPerch = (x: number, out: PerchFrame): PerchFrame => {
      out.point.set(x, 0.03, 0.02);
      out.up.set(0, 1, 0);
      out.tangent.set(1, 0, 0);
      out.radius = 0.04;
      return out;
    };
    bird.mind.quiet = true;
    bird.rootPosition.set(0.2, 0.03, 0.02);
    bird.setPerch(flatPerch, [-0.25, 0.65]);
    bird.update(0);
    const picked: number[] = [];
    const swallowed: number[] = [];
    bird.onPick = (id) => picked.push(id);
    bird.onSwallow = (id) => swallowed.push(id);
    const head = new Vector3();
    bird.headPosition(head);
    const food = {
      id: 42,
      position: new Vector3(head.x + 0.28, head.y + 0.06, head.z + 0.5),
      velocity: new Vector3(),
    };
    bird.setFood([food]);
    for (let i = 0; i < 300 && swallowed.length === 0; i++) {
      bird.setFood(picked.length === 0 ? [food] : []);
      bird.update(1 / 60);
    }
    expect(picked).toContain(42);
    expect(swallowed).toContain(42);
  }, 20_000);

  it('keeps neck elongation, throat radius, and bill reach bounded during preening', () => {
    for (const side of ['L', 'R'] as const) {
      const rig = buildRig(MOUNTAIN_GEM);
      const feather = createFeatherParams();
      const solve = createSolver(rig, feather);
      const mind = new Mind(MOUNTAIN_GEM, 42);
      mind.quiet = true;
      const preen = new PreenLayer(mind, rig, solve.billReach);
      const pose = new Pose();

      const chestRest = rig.rest.chest?.worldPos;
      const neck1Rest = rig.rest.neck1?.worldPos;
      const neck2Rest = rig.rest.neck2?.worldPos;
      const headRest = rig.rest.head?.worldPos;
      expect(chestRest && neck1Rest && neck2Rest && headRest).toBeTruthy();
      if (!chestRest || !neck1Rest || !neck2Rest || !headRest) return;

      const restCH = chestRest.distanceTo(headRest);
      const restN1H = neck1Rest.distanceTo(headRest);
      const restN2H = neck2Rest.distanceTo(headRest);

      const bonePos = (name: string): Vector3 => {
        const m = rig.worldMatrices[rig.index(name)]?.elements;
        return new Vector3(m?.[12] ?? 0, m?.[13] ?? 0, m?.[14] ?? 0);
      };

      const skinLoft = (s: number, ang: number): { rest: Vector3; now: Vector3 } => {
        const p = rig.loft.point(s, ang, new Vector3());
        const sk = rig.loft.skin(s, ang);
        const out = new Vector3();
        const jm = rig.jointMatrices;
        for (let i = 0; i < 4; i++) {
          const w = sk.weights[i] ?? 0;
          if (!w) continue;
          const bName = sk.bones[i];
          if (!bName) continue;
          const o = rig.index(bName) * 16;
          out.x +=
            w *
            ((jm[o] ?? 0) * p.x +
              (jm[o + 4] ?? 0) * p.y +
              (jm[o + 8] ?? 0) * p.z +
              (jm[o + 12] ?? 0));
          out.y +=
            w *
            ((jm[o + 1] ?? 0) * p.x +
              (jm[o + 5] ?? 0) * p.y +
              (jm[o + 9] ?? 0) * p.z +
              (jm[o + 13] ?? 0));
          out.z +=
            w *
            ((jm[o + 2] ?? 0) * p.x +
              (jm[o + 6] ?? 0) * p.y +
              (jm[o + 10] ?? 0) * p.z +
              (jm[o + 14] ?? 0));
        }
        return { rest: p, now: out };
      };

      const rimRest = rig.loft.point(4.5, 0, new Vector3());
      const restRimRadius = rimRest.distanceTo(chestRest);

      let maxCH = 0;
      let maxN1H = 0;
      let maxN2H = 0;
      let minRimRatio = Infinity;
      let maxCircRatio = 0;
      let maxTipErr = 0;

      expect(preen.start(mind, side)).toBe(true);
      for (let step = 0; step <= 270; step++) {
        mind.dt = 1 / 60;
        mind.t = step / 60;
        pose.reset();
        preen.update(mind, pose);
        solve(pose);
        rig.updateMatrices();

        const pC = bonePos('chest');
        const pN1 = bonePos('neck1');
        const pN2 = bonePos('neck2');
        const pH = bonePos('head');
        maxCH = Math.max(maxCH, pC.distanceTo(pH) / restCH);
        maxN1H = Math.max(maxN1H, pN1.distanceTo(pH) / restN1H);
        maxN2H = Math.max(maxN2H, pN2.distanceTo(pH) / restN2H);

        const rimNow = skinLoft(4.5, 0).now;
        minRimRatio = Math.min(minRimRatio, rimNow.distanceTo(pC) / restRimRadius);

        for (let k = 0; k < 12; k++) {
          const p0 = skinLoft(5.5, (k / 12) * Math.PI * 2);
          const p1 = skinLoft(5.5, ((k + 1) / 12) * Math.PI * 2);
          maxCircRatio = Math.max(
            maxCircRatio,
            p0.now.distanceTo(p1.now) / p0.rest.distanceTo(p1.rest),
          );
        }

        if (pose.reachWeight > 0.99) {
          maxTipErr = Math.max(maxTipErr, solve.tip.distanceTo(pose.reachTarget));
        }
      }

      expect(maxCH).toBeLessThanOrEqual(1.18);
      expect(maxN1H).toBeLessThanOrEqual(1.32);
      expect(maxN2H).toBeLessThanOrEqual(1.32);
      expect(minRimRatio).toBeGreaterThanOrEqual(0.9);
      expect(maxCircRatio).toBeLessThanOrEqual(1.45);
      expect(maxTipErr).toBeLessThanOrEqual(0.03);
    }
  });

  it('drives spatial audio cues (chirps, flight Doppler hum, ruffle, head-shadow) via @ure/audio', () => {
    const backend = new MockAudioBackend();
    const audio = new AudioSystem(backend);
    const bird = createBird({ seed: 7 });
    bird.mind.quiet = true;
    const flatPerch = (x: number, out: PerchFrame): PerchFrame => {
      out.point.set(x, 0.03, 0.02);
      out.up.set(0, 1, 0);
      out.tangent.set(1, 0, 0);
      out.radius = 0.04;
      return out;
    };
    bird.rootPosition.set(0.2, 0.03, 0.02);
    bird.setPerch(flatPerch, [-0.25, 0.65]);
    bird.update(0);

    const sound = createFeatherBirdSound(audio, bird);
    expect(sound.unlock()).toBe(true);
    expect(backend.registeredClips.has('fb:forest-ambience')).toBe(true);
    expect(backend.registeredClips.has('fb:wing-hum')).toBe(true);

    const camPos = new Vector3(1.5, 0.85, 3.0);
    const camFwd = new Vector3(-0.4, -0.1, -0.9).normalize();
    const camUp = new Vector3(0, 1, 0);

    // Singing emits spatial voice chirps.
    expect(bird.sing(1.4)).toBe(true);
    for (let i = 0; i < 60; i++) {
      bird.update(1 / 60);
      sound.update(1 / 60, camPos, camFwd, camUp);
    }
    expect(sound.getSnapshot().forestActive).toBe(true);
    expect(sound.getSnapshot().chirpsPlayed).toBeGreaterThan(0);

    // Ruffle & preen trigger feather rustles.
    const rustlesBefore = sound.getSnapshot().rustlesPlayed;
    bird.ruffle('shake', 0.7);
    bird.update(1 / 60);
    sound.update(1 / 60, camPos, camFwd, camUp);
    expect(sound.getSnapshot().rustlesPlayed).toBeGreaterThan(rustlesBefore);

    // Fleeing activates spatial wing hum with Doppler shift.
    expect(bird.flee()).toBe(true);
    let sawHum = false;
    let sawDoppler = false;
    for (let i = 0; i < 55; i++) {
      bird.update(1 / 60);
      sound.update(1 / 60, camPos, camFwd, camUp);
      const snap = sound.getSnapshot();
      if (snap.wingHumActive && snap.wingHumGain > 0.01) {
        sawHum = true;
        if (Math.abs(snap.wingHumPitch - 1) > 0.02) {
          sawDoppler = true;
          break;
        }
      }
    }
    expect(sawHum).toBe(true);
    expect(sawDoppler).toBe(true);

    // Rear-hemisphere head shadow lowers low-pass cutoff when listener faces away from live source.
    const hum = audio.getSource('fb.wing-hum');
    expect(hum).toBeDefined();
    expect(hum?.state).toBe('playing');
    const srcPos = hum?.position ?? new Vector3(0.2, 0.5, 0);
    const lPos = new Vector3(srcPos.x, srcPos.y, srcPos.z + 2.0);
    sound.update(1 / 60, lPos, new Vector3(0, 0, -1), camUp);
    const frontCut = hum?.effectiveLowpassHz ?? 20000;
    sound.update(1 / 60, lPos, new Vector3(0, 0, 1), camUp);
    const backCut = hum?.effectiveLowpassHz ?? 20000;
    expect(backCut).toBeLessThan(frontCut);

    sound.dispose();
    audio.dispose();
  }, 20_000);
});
