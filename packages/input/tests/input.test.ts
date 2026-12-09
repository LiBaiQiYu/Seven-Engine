import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  ActionMap,
  type EventTargetLike,
  INPUT_TOKEN,
  InputManager,
  InputModule,
  type SurfaceTargetLike,
  bindDomInput,
} from '@ure/input';

class MockTarget implements SurfaceTargetLike {
  private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();

  public addEventListener(type: string, listener: (ev: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public removeEventListener(type: string, listener: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public getBoundingClientRect(): { readonly left: number; readonly top: number } {
    return { left: 100, top: 50 };
  }

  public dispatch(type: string, event: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
  }
}

describe('@ure/input state machine, gestures, ActionMap, and DOM adapter', () => {
  it('tracks keyboard edges, immutable snapshots, and ActionMap bindings', () => {
    const input = new InputManager();
    const actions = new ActionMap()
      .bindKeys('forward', ['KeyW', 'ArrowUp'])
      .bindPointerButton('fire', 1);

    input.feedKeyDown('KeyW');
    expect(input.isKeyDown('KeyW')).toBe(true);
    expect(input.wasKeyPressed('KeyW')).toBe(true);
    expect(actions.isActive('forward', input)).toBe(true);
    expect(actions.wasTriggered('forward', input)).toBe(true);

    const snapshot = input.captureSnapshot();
    input.endFrame();

    // Snapshot stays frozen & isolated after endFrame clears live edges
    expect(snapshot.justPressedKeys.has('KeyW')).toBe(true);
    expect(input.wasKeyPressed('KeyW')).toBe(false);
    expect(input.isKeyDown('KeyW')).toBe(true);

    input.feedKeyUp('KeyW');
    expect(input.wasKeyReleased('KeyW')).toBe(true);
    input.endFrame();
    expect(input.isKeyDown('KeyW')).toBe(false);
  });

  it('computes mobile 2-finger touch pinch scaleDelta and center accurately', () => {
    const input = new InputManager();
    input.feedPointerDown(1, 'touch', 100, 200, 1);
    input.feedPointerDown(2, 'touch', 200, 200, 1); // initial distance = 100
    expect(input.pinch.active).toBe(true);
    expect(input.pinch.distance).toBeCloseTo(100, 5);
    expect(input.pinch.scaleDelta).toBe(0);

    // Spread second finger to x=250 -> distance = 150 (+50% scaleDelta)
    input.feedPointerMove(2, 'touch', 250, 200, 1);
    expect(input.pinch.distance).toBeCloseTo(150, 5);
    expect(input.pinch.scaleDelta).toBeCloseTo(0.5, 5);
    expect(input.pinch.centerX).toBeCloseTo(175, 5);

    input.feedPointerUp(2, 250, 200, 0);
    expect(input.pinch.active).toBe(false);
  });

  it('normalizes structural DOM events via bindDomInput and resets stuck inputs on Engine pause', async () => {
    const surface = new MockTarget();
    const globalTarget: EventTargetLike & { dispatch(type: string, ev: unknown): void } =
      new MockTarget();
    const input = new InputManager();
    const unbind = bindDomInput(surface, globalTarget, input);

    surface.dispatch('pointerdown', {
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 140,
      clientY: 90,
      buttons: 1,
    });
    expect(input.getPointer(1)?.x).toBe(40);
    expect(input.getPointer(1)?.y).toBe(40);

    globalTarget.dispatch('keydown', { code: 'Space' });
    expect(input.isKeyDown('Space')).toBe(true);

    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });
    engine.registerModule(new InputModule(input));
    await engine.initialize();
    expect(engine.resolve(INPUT_TOKEN)).toBe(input);

    engine.start();
    engine.pause();
    expect(input.isKeyDown('Space')).toBe(false); // cleared cleanly on pause

    unbind();
    globalTarget.dispatch('keydown', { code: 'KeyA' });
    expect(input.isKeyDown('KeyA')).toBe(false); // unbound cleanly
    engine.dispose();
  });
});
