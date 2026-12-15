import { describe, expect, it } from 'vitest';
import {
  PHYSICS_120_BODY_COUNT,
  PHYSICS_120_CHECKPOINTS,
  PHYSICS_120_SETTLE_STEPS,
  recordPhysics120TimeSeries,
} from '../performance/physics-120-workload';

describe('URE-0012 deterministic 120-body active vs natural-sleep workloads', () => {
  it('replays identical active, sleeping, and contact time series for the same seed', () => {
    const activeA = recordPhysics120TimeSeries(false, 60);
    const activeB = recordPhysics120TimeSeries(false, 60);
    expect(activeA).toEqual(activeB);

    const sleepA = recordPhysics120TimeSeries(true, 60);
    const sleepB = recordPhysics120TimeSeries(true, 60);
    expect(sleepA).toEqual(sleepB);
  });

  it('keeps all 120 bodies active in the active group while allowing full natural sleep in the sleep group', () => {
    const totalSteps = PHYSICS_120_SETTLE_STEPS + 60;
    const activeSeries = recordPhysics120TimeSeries(false, totalSteps);
    const sleepSeries = recordPhysics120TimeSeries(true, totalSteps);

    // Step 1 starts from identical initial state with all 120 bodies active.
    expect(activeSeries[0]).toEqual(sleepSeries[0]);
    expect(activeSeries[0]?.activeBodyCount).toBe(PHYSICS_120_BODY_COUNT);
    expect(activeSeries[0]?.sleepingBodyCount).toBe(0);

    // Active group keeps all 120 dynamic bodies awake across the entire sequence & timed window.
    for (const sample of activeSeries) {
      expect(sample.activeBodyCount).toBe(PHYSICS_120_BODY_COUNT);
      expect(sample.sleepingBodyCount).toBe(0);
    }
    const timedActive = activeSeries.slice(PHYSICS_120_SETTLE_STEPS);
    expect(timedActive.every((s) => s.contactCount > 0)).toBe(true);

    // Natural-sleep group transitions from active to fully settled sleep within the settle window.
    const timedSleep = sleepSeries.slice(PHYSICS_120_SETTLE_STEPS);
    expect(timedSleep.every((s) => s.sleepingBodyCount === PHYSICS_120_BODY_COUNT)).toBe(true);
    expect(timedSleep.every((s) => s.activeBodyCount === 0)).toBe(true);
    expect(timedSleep.every((s) => s.contactCount === 0)).toBe(true);

    const firstAllSleep = sleepSeries.find(
      (s) => s.sleepingBodyCount === PHYSICS_120_BODY_COUNT,
    )?.step;
    expect(firstAllSleep).toBe(156);
    expect(
      PHYSICS_120_CHECKPOINTS.every((step) => activeSeries[step - 1]?.activeBodyCount === 120),
    ).toBe(true);
  });
});
