import { describe, expect, it } from 'vitest';
import {
  AnimationClip,
  AnimationPlayer,
  AnimationStateMachine,
  KeyframeTrack,
  Skeleton,
  SkeletonInstance,
} from '@ure/animation';

function createTestPlayer(): AnimationPlayer {
  const skeleton = new Skeleton('HeroRig', [{ name: 'Root', parentIndex: -1 }]);
  const instance = new SkeletonInstance(skeleton);
  const player = new AnimationPlayer('hero-player', instance);

  const idle = new AnimationClip(
    'Idle',
    'Idle',
    [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 1],
        values: [0, 0, 0, 0, 0.1, 0],
      }),
    ],
    1.0,
  );
  const walk = new AnimationClip(
    'Walk',
    'Walk',
    [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 0.8],
        values: [0, 0, 0, 0, 0.4, 0],
      }),
    ],
    0.8,
  );
  const wave = new AnimationClip(
    'Wave',
    'Wave',
    [
      new KeyframeTrack({
        boneIndex: 0,
        property: 'translation',
        times: [0, 0.5],
        values: [0, 0, 0, 0, 0.8, 0],
      }),
    ],
    0.5,
  );

  player.addClip(idle).addClip(walk).addClip(wave);
  return player;
}

describe('@ure/animation AnimationStateMachine', () => {
  it('transitions smoothly between Idle <-> Walk via bool/float parameters and invokes lifecycle hooks', () => {
    const player = createTestPlayer();
    const events: string[] = [];

    const fsm = new AnimationStateMachine(player)
      .addState({
        name: 'Idle',
        clipId: 'Idle',
        wrapMode: 'loop',
        onEnter: (prev) => events.push(`enter:Idle<-${prev ?? 'none'}`),
        onExit: (next) => events.push(`exit:Idle->${next}`),
      })
      .addState({
        name: 'Walk',
        clipId: 'Walk',
        wrapMode: 'loop',
        speed: 1.25,
        onEnter: (prev) => events.push(`enter:Walk<-${prev ?? 'none'}`),
      })
      .addTransition({
        from: 'Idle',
        to: 'Walk',
        duration: 0.15,
        condition: (p) => p.getBool('moving') && p.getFloat('speed') > 0.2,
      })
      .addTransition({
        from: 'Walk',
        to: 'Idle',
        duration: 0.2,
        condition: (p) => !p.getBool('moving') || p.getFloat('speed') <= 0.2,
      })
      .start('Idle');

    expect(fsm.currentState).toBe('Idle');
    expect(player.getActiveClipIds()).toContain('Idle');

    fsm.setBool('moving', true).setFloat('speed', 4.5);
    fsm.update(0.016);
    expect(fsm.currentState).toBe('Walk');
    expect(player.getActiveClipIds()).toContain('Walk');

    // Step animation player past crossfade duration so Walk reaches full weight
    player.update(0.25);
    expect(player.getActiveClipIds()).toEqual(['Walk']);

    fsm.setBool('moving', false);
    fsm.update(0.016);
    expect(fsm.currentState).toBe('Idle');
    expect(events).toEqual([
      'enter:Idle<-none',
      'exit:Idle->Walk',
      'enter:Walk<-Idle',
      'enter:Idle<-Walk',
    ]);
  });

  it('supports wildcard trigger transitions, auto-consumes triggers, and respects hasExitTime', () => {
    const player = createTestPlayer();
    const fsm = new AnimationStateMachine(player)
      .addState({ name: 'Idle', clipId: 'Idle', wrapMode: 'loop' })
      .addState({ name: 'Walk', clipId: 'Walk', wrapMode: 'loop' })
      .addState({ name: 'Wave', clipId: 'Wave', wrapMode: 'once' })
      .addTransition({
        from: '*',
        to: 'Wave',
        trigger: 'wave',
        priority: 10,
        duration: 0.1,
      })
      .addTransition({
        from: 'Wave',
        to: 'Idle',
        hasExitTime: true,
        exitTime: 0.8,
        duration: 0.12,
      })
      .start('Walk');

    fsm.setTrigger('wave');
    expect(fsm.hasTrigger('wave')).toBe(true);
    fsm.update(0.016);

    expect(fsm.currentState).toBe('Wave');
    expect(fsm.hasTrigger('wave')).toBe(false);

    // Not yet reached 80% of 0.5s clip (0.4s)
    fsm.update(0.2);
    expect(fsm.currentState).toBe('Wave');

    // Exceed exitTime -> automatically returns to Idle
    fsm.update(0.25);
    expect(fsm.currentState).toBe('Idle');
  });

  it('throws EngineError when starting or forcing an unregistered state', () => {
    const player = createTestPlayer();
    const fsm = new AnimationStateMachine(player).addState({ name: 'Idle', clipId: 'Idle' });
    expect(() => fsm.start('NonExistent')).toThrow(/not registered/);
  });
});
