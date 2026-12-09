import { describe, expect, it } from 'vitest';
import { ConfigurationError, ManualClock, TimeSystem } from '@ure/core';

describe('TimeSystem', () => {
  it('runs accumulator fixed steps accurately and computes interpolation alpha', () => {
    const time = new TimeSystem({
      fixedDeltaTime: 0.02,
      maxFrameDelta: 0.2,
      maxFixedStepsPerFrame: 5,
    });
    const ticks: number[] = [];

    // 0.05s -> 2 fixed steps (0.04s) + 0.01s residual (alpha = 0.5)
    const res = time.step(0.05, (_dt, tick) => ticks.push(tick));
    expect(res.fixedStepsExecuted).toBe(2);
    expect(ticks).toEqual([1, 2]);
    expect(time.fixedTickCount).toBe(2);
    expect(time.simulationTime).toBeCloseTo(0.04, 6);
    expect(res.alpha).toBeCloseTo(0.5, 6);
    expect(res.wasClamped).toBe(false);
    expect(res.droppedAccumulator).toBe(false);
  });

  it('clamps tab-switch spikes and guards against Spiral of Death', () => {
    const time = new TimeSystem({
      fixedDeltaTime: 1 / 60,
      maxFrameDelta: 0.25,
      maxFixedStepsPerFrame: 4,
    });

    // Simulate returning from a 12-second background tab pause
    const res = time.step(12.0);
    expect(res.wasClamped).toBe(true);
    expect(res.unscaledDeltaTime).toBeCloseTo(0.25, 6);
    expect(res.fixedStepsExecuted).toBe(4);
    expect(res.droppedAccumulator).toBe(true);
    expect(res.alpha).toBe(0);
  });

  it('handles pause, resume, timeScale, and invalid deltas cleanly', () => {
    const time = new TimeSystem({ fixedDeltaTime: 0.01 });
    time.setTimeScale(0.5);
    const halfSpeed = time.step(0.04); // scaled = 0.02 -> 2 steps
    expect(halfSpeed.fixedStepsExecuted).toBe(2);

    time.setPaused(true);
    const pausedStep = time.step(0.5);
    expect(pausedStep.fixedStepsExecuted).toBe(0);
    expect(pausedStep.deltaTime).toBe(0);

    time.resetAccumulator();
    time.setPaused(false);
    const badDelta = time.step(Number.NaN);
    expect(badDelta.fixedStepsExecuted).toBe(0);
    expect(badDelta.deltaTime).toBe(0);

    const negDelta = time.step(-1);
    expect(negDelta.deltaTime).toBe(0);
  });

  it('validates configuration bounds and supports deterministic ManualClock', () => {
    expect(() => new TimeSystem({ fixedDeltaTime: 0 })).toThrow(ConfigurationError);
    expect(() => new TimeSystem({ maxFixedStepsPerFrame: 0 })).toThrow(ConfigurationError);

    const clock = new ManualClock(1000);
    clock.advance(16.5);
    expect(clock.now()).toBe(1016.5);
  });

  it('maintains steady 60Hz fixed ticks without IEEE-754 timestamp drift stutter at high uptime', () => {
    const time = new TimeSystem({ fixedDeltaTime: 1 / 60 });
    const clock = new ManualClock(36_000_000); // 10 hours uptime
    let last = clock.now();

    for (let i = 0; i < 60; i++) {
      clock.advance(1000 / 60);
      const now = clock.now();
      const res = time.step((now - last) / 1000);
      last = now;
      expect(res.fixedStepsExecuted).toBe(1);
    }
    expect(time.fixedTickCount).toBe(60);
  });
});
