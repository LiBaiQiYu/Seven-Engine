import { bench, describe } from 'vitest';
import {
  AnimationClip,
  AnimationPlayer,
  AnimationStateMachine,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import {
  Heightmap,
  HeightmapViewshedSolver,
  type ViewshedObserver,
  type ViewshedOccluder,
} from '@ure/terrain';

function buildArenaHeightmap(): Heightmap {
  const n = 65;
  const heights = new Float32Array(n * n);
  for (let gz = 0; gz < n; gz++) {
    const wz = -18 + (gz / 64) * 36;
    for (let gx = 0; gx < n; gx++) {
      const wx = -18 + (gx / 64) * 36;
      const s = Math.abs((wx - wz) * Math.SQRT1_2);
      heights[gz * n + gx] = s < 3.5 ? 0 : s < 8.5 ? 0.9 : 2.65;
    }
  }
  return new Heightmap({
    widthSamples: n,
    depthSamples: n,
    worldWidth: 36,
    worldDepth: 36,
    heights,
  });
}

const hm = buildArenaHeightmap();
const forestOccluders: ViewshedOccluder[] = Array.from({ length: 84 }, (_, i) => {
  const ang = (i / 84) * Math.PI * 2;
  const ring = i % 2 === 0 ? 11.5 : 14.2;
  return { x: Math.cos(ang) * ring, z: Math.sin(ang) * ring, radius: 0.68, height: 3.3 };
});
const solver64 = new HeightmapViewshedSolver(hm, { gridWidth: 64, gridHeight: 64 });
const solver80 = new HeightmapViewshedSolver(hm, { gridWidth: 80, gridHeight: 80 });
const solver128Forest = new HeightmapViewshedSolver(hm, {
  gridWidth: 128,
  gridHeight: 128,
  polarRays: 360,
  occluders: forestOccluders,
});
const observersSingle: ViewshedObserver[] = [
  { x: -1.4, z: 1.4, radius: 9.2, eyeHeight: 0.9, maxElevationGain: 1.05 },
];
const observersMulti: ViewshedObserver[] = [
  { x: -1.4, z: 1.4, radius: 9.2, eyeHeight: 0.9, maxElevationGain: 1.05 },
  { x: 6.6, z: 2.4, radius: 9.8, eyeHeight: 1.15, maxElevationGain: 1.15 },
  { x: -6.6, z: -2.4, radius: 9.8, eyeHeight: 1.15, maxElevationGain: 1.15 },
  { x: 8.2, z: -8.2, radius: 9.8, eyeHeight: 1.15, maxElevationGain: 1.15 },
];

const skel = new Skeleton('BenchRig', [{ name: 'Root', parentIndex: -1 }]);
const player = new AnimationPlayer('bench', new SkeletonInstance(skel));
player
  .addClip(
    new AnimationClip('Idle', 'Idle', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [0, 0, 0, 0, 0.1, 0],
      }),
    ]),
  )
  .addClip(
    new AnimationClip('Walk', 'Walk', [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 0.8],
        values: [0, 0, 0, 0, 0.3, 0],
      }),
    ]),
  );
const fsm = new AnimationStateMachine(player)
  .addState({ name: 'Idle', clipId: 'Idle' })
  .addState({ name: 'Walk', clipId: 'Walk' })
  .addTransition({ from: 'Idle', to: 'Walk', condition: (p) => p.getBool('moving') })
  .addTransition({ from: 'Walk', to: 'Idle', condition: (p) => !p.getBool('moving') })
  .start('Idle');

describe('Viewshed & AnimationStateMachine Performance Benchmarks', () => {
  bench('HeightmapViewshedSolver 64x64 (1 hero observer)', () => {
    solver64.evaluate(observersSingle);
  });

  bench('HeightmapViewshedSolver 80x80 (1 hero + 3 wards)', () => {
    solver80.evaluate(observersMulti);
  });

  bench('HeightmapViewshedSolver 128x128 Polar (84 forest trees, 1 hero + 3 wards)', () => {
    solver128Forest.evaluate(observersMulti);
  });

  bench('AnimationStateMachine.update (1,000 ticks steady state)', () => {
    for (let i = 0; i < 1000; i++) {
      fsm.update(1 / 60);
    }
  });
});
