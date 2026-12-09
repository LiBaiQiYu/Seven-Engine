import { describe, expect, it } from 'vitest';
import {
  ANIMATION_TOKEN,
  AnimationClip,
  AnimationModule,
  AnimationPlayer,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';
import { Engine, LogLevel, ManualClock } from '@ure/core';

describe('Contract: @ure/animation AnimationModule isolation & Engine lifecycle', () => {
  it('runs multiple isolated Engine instances deterministically via ANIMATION_TOKEN', async () => {
    const createEnginePair = async () => {
      const engine = new Engine({
        config: { logLevel: LogLevel.Silent, fixedDeltaTime: 1 / 60 },
        clock: new ManualClock(0),
      });
      engine.registerModule(new AnimationModule({ updatePhase: 'fixedUpdate' }));
      await engine.initialize();
      engine.start();

      const skel = new Skeleton('rig', [{ name: 'Root', parentIndex: -1 }]);
      const player = new AnimationPlayer('p1', new SkeletonInstance(skel));
      player.play(
        new AnimationClip('move', 'Move', [
          new KeyframeTrack({
            boneIndex: 0,
            property: 'translation',
            times: [0, 1],
            values: [0, 0, 0, 10, 0, 0],
          }),
        ]),
      );
      engine.resolve(ANIMATION_TOKEN).register(player);
      return { engine, player };
    };

    const a = await createEnginePair();
    const b = await createEnginePair();

    // Advance engine A by 0.5s (30 ticks) while B advances by 0.25s (15 ticks)
    for (let i = 0; i < 30; i++) a.engine.tick(1 / 60);
    for (let i = 0; i < 15; i++) b.engine.tick(1 / 60);

    expect(a.player.skeletonInstance.pose.translations[0]).toBeCloseTo(5, 3);
    expect(b.player.skeletonInstance.pose.translations[0]).toBeCloseTo(2.5, 3);

    const sysA = a.engine.resolve(ANIMATION_TOKEN);
    const statsA = sysA.getStats();
    expect(statsA.activeInstances).toBe(1);
    expect(statsA.totalBonesEvaluated).toBe(1);

    a.engine.dispose();
    b.engine.dispose();
    expect(sysA.getStats().activeInstances).toBe(0);
  });
});
