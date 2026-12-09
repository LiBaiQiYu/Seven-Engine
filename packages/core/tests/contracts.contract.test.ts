import { describe, expect, it } from 'vitest';
import {
  DynamicResolutionController,
  Engine,
  type EngineContext,
  type EngineModule,
  LogLevel,
  ManualClock,
  QUALITY_PRESETS,
  computeViewportMetrics,
  createModuleToken,
} from '@ure/core';

/**
 * Contract tests (ADR-0003):
 * Prove that heavy subsystems (such as Physics) can be upgraded or completely swapped
 * behind a narrow `ModuleToken<T>` contract without touching any consumer module, and that
 * multi-device viewport & quality scaling contracts behave consistently across form factors.
 */

interface PhysicsWorldContract {
  readonly backendVersion: string;
  setBodyHeight(id: string, y: number): void;
  getBodyHeight(id: string): number;
  step(dt: number): void;
}

const PHYSICS_CONTRACT = createModuleToken<PhysicsWorldContract>('ure.physics.world');

class SimpleEulerPhysicsModule implements EngineModule {
  public readonly name = 'physics-euler-v1';
  public readonly provides = [PHYSICS_CONTRACT] as const;

  private readonly bodies = new Map<string, { y: number; vy: number }>();

  public initialize(context: EngineContext): void {
    context.registerService(PHYSICS_CONTRACT, {
      backendVersion: 'euler-v1',
      setBodyHeight: (id, y) => this.bodies.set(id, { y, vy: 0 }),
      getBodyHeight: (id) => this.bodies.get(id)?.y ?? 0,
      step: (dt) => {
        for (const body of this.bodies.values()) {
          body.vy -= 10 * dt;
          body.y = Math.max(0, body.y + body.vy * dt);
        }
      },
    });
  }

  public dispose(): void {
    this.bodies.clear();
  }
}

class SubstepVerletPhysicsModule implements EngineModule {
  public readonly name = 'physics-verlet-v2';
  public readonly provides = [PHYSICS_CONTRACT] as const;

  private readonly bodies = new Map<string, { y: number; vy: number }>();

  public initialize(context: EngineContext): void {
    context.registerService(PHYSICS_CONTRACT, {
      backendVersion: 'verlet-v2',
      setBodyHeight: (id, y) => this.bodies.set(id, { y, vy: 0 }),
      getBodyHeight: (id) => this.bodies.get(id)?.y ?? 0,
      step: (dt) => {
        const subDt = dt * 0.5;
        for (let s = 0; s < 2; s++) {
          for (const body of this.bodies.values()) {
            body.y = Math.max(0, body.y + body.vy * subDt - 0.5 * 10 * subDt * subDt);
            body.vy -= 10 * subDt;
          }
        }
      },
    });
  }

  public dispose(): void {
    this.bodies.clear();
  }
}

/** Consumer depends ONLY on `PHYSICS_CONTRACT`, never on concrete physics module names or classes. */
class CharacterSyncAdapterModule implements EngineModule {
  public readonly name = 'character-sync-adapter';
  public readonly requires = [PHYSICS_CONTRACT] as const;

  private physics: PhysicsWorldContract | null = null;
  public lastObservedY = 0;

  public initialize(context: EngineContext): void {
    this.physics = context.resolve(PHYSICS_CONTRACT);
    this.physics.setBodyHeight('hero', 10);
    this.lastObservedY = this.physics.getBodyHeight('hero');
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    if (!this.physics) return;
    this.physics.step(fixedDeltaTime);
    this.lastObservedY = this.physics.getBodyHeight('hero');
  }

  public dispose(): void {
    this.physics = null;
  }
}

describe('Contract: Low-coupling module replacement via ModuleToken<T>', () => {
  const implementations: Array<() => EngineModule> = [
    () => new SimpleEulerPhysicsModule(),
    () => new SubstepVerletPhysicsModule(),
  ];

  for (const createPhysics of implementations) {
    it(`satisfies PhysicsWorldContract with zero consumer edits (${createPhysics().name})`, async () => {
      const adapter = new CharacterSyncAdapterModule();
      const engine = new Engine({
        config: { logLevel: LogLevel.Silent, fixedDeltaTime: 1 / 60 },
        clock: new ManualClock(0),
      });

      // Register consumer BEFORE provider to verify token-driven topological sorting
      engine.registerModule(adapter).registerModule(createPhysics());
      await engine.initialize();
      engine.start();

      for (let i = 0; i < 30; i++) {
        engine.tick(1 / 60);
      }

      // After 0.5s under g=-10 from y=10, height drops to ~8.75m for both solvers
      expect(adapter.lastObservedY).toBeLessThan(9.0);
      expect(adapter.lastObservedY).toBeGreaterThan(8.4);

      engine.dispose();
    });
  }
});

describe('Contract: Multi-device responsive viewport and dynamic resolution', () => {
  it('computes safe physical render buffers across mobile, foldable, tablet, and ultrawide screens', () => {
    // High-DPR notched portrait mobile on performance tier (DPR clamped 3 -> 1.5, scale 0.85)
    const mobilePortrait = computeViewportMetrics(
      {
        logicalWidth: 390,
        logicalHeight: 844,
        devicePixelRatio: 3,
        safeArea: { top: 59, bottom: 34 },
      },
      QUALITY_PRESETS.performance,
    );
    expect(mobilePortrait.orientation).toBe('portrait');
    expect(mobilePortrait.effectiveDpr).toBe(1.5);
    expect(mobilePortrait.physicalWidth).toBe(Math.round(390 * 1.5 * 0.85));
    expect(mobilePortrait.safeHeight).toBe(844 - 59 - 34);

    // Rotated landscape phone on balanced tier (DPR clamped 3 -> 2.0)
    const mobileLandscape = computeViewportMetrics(
      {
        logicalWidth: 844,
        logicalHeight: 390,
        devicePixelRatio: 3,
        safeArea: { left: 59, right: 34 },
      },
      QUALITY_PRESETS.balanced,
    );
    expect(mobileLandscape.orientation).toBe('landscape');
    expect(mobileLandscape.effectiveDpr).toBe(2);
    expect(mobileLandscape.safeWidth).toBe(844 - 59 - 34);

    // Square foldable
    const foldable = computeViewportMetrics(
      { logicalWidth: 717, logicalHeight: 717, devicePixelRatio: 2.5 },
      QUALITY_PRESETS.balanced,
    );
    expect(foldable.orientation).toBe('square');

    // Ultrawide desktop
    const ultrawide = computeViewportMetrics(
      { logicalWidth: 3440, logicalHeight: 1440, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    expect(ultrawide.aspectRatio).toBeCloseTo(3440 / 1440, 4);
    expect(ultrawide.physicalWidth).toBe(3440);

    // Collapsed background tab guard (0x0 -> never produces 0 or NaN)
    const collapsed = computeViewportMetrics(
      { logicalWidth: 0, logicalHeight: 0, devicePixelRatio: 0 },
      QUALITY_PRESETS.balanced,
    );
    expect(collapsed.physicalWidth).toBe(1);
    expect(collapsed.physicalHeight).toBe(1);
    expect(Number.isFinite(collapsed.aspectRatio)).toBe(true);
  });

  it('scales resolution smoothly under GPU load and respects manual override', () => {
    const controller = new DynamicResolutionController({
      minScale: 0.6,
      maxScale: 1.0,
      initialScale: 1.0,
      targetFrameTimeMs: 16.67,
      cooldownFrames: 5,
      stepSize: 0.1,
    });

    // Simulate sustained slow frames (28ms > 16.67*1.15)
    for (let i = 0; i < 20; i++) {
      controller.update(28);
    }
    expect(controller.scale).toBeLessThan(1.0);
    expect(controller.scale).toBeGreaterThanOrEqual(0.6);

    // Manual override locks resolution regardless of frame times
    controller.setManualScale(0.95);
    controller.update(40);
    expect(controller.scale).toBe(0.95);

    // Releasing manual override lets fast frames recover toward maxScale
    controller.setManualScale(null);
    for (let i = 0; i < 40; i++) {
      controller.update(8);
    }
    expect(controller.scale).toBeCloseTo(1.0, 5);
  });
});
