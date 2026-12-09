import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Engine,
  type EngineModule,
  LifecycleStateError,
  LogLevel,
  ManualClock,
  ManualFrameDriver,
  MemoryLogSink,
  ModuleDependencyError,
  ModuleInitializationError,
  ModuleRegistrationError,
  createModuleToken,
} from '@ure/core';

describe('ModuleManager & Engine lifecycle', () => {
  it('initializes in topological dependency order and disposes in strict reverse order', async () => {
    const events: string[] = [];
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
      frameDriver: new ManualFrameDriver(0),
    });

    const modC: EngineModule = {
      name: 'C',
      dependencies: ['B'],
      initialize: () => {
        events.push('init:C');
      },
      dispose: () => {
        events.push('dispose:C');
      },
    };
    const modA: EngineModule = {
      name: 'A',
      initialize: () => {
        events.push('init:A');
      },
      dispose: () => {
        events.push('dispose:A');
      },
    };
    const modB: EngineModule = {
      name: 'B',
      dependencies: ['A'],
      initialize: () => {
        events.push('init:B');
      },
      dispose: () => {
        events.push('dispose:B');
      },
    };

    engine.registerModule(modC).registerModule(modA).registerModule(modB);
    await engine.initialize();
    expect(engine.getModuleInitializationOrder()).toEqual(['A', 'B', 'C']);

    engine.start();
    engine.dispose();
    engine.dispose(); // idempotent

    expect(events).toEqual(['init:A', 'init:B', 'init:C', 'dispose:C', 'dispose:B', 'dispose:A']);
    expect(engine.state).toBe('disposed');
  });

  it('detects duplicate registrations, missing dependencies, and circular dependencies', async () => {
    const engineDup = new Engine({ config: { logLevel: LogLevel.Silent } });
    const dummy: EngineModule = { name: 'Dup', initialize: () => {}, dispose: () => {} };
    engineDup.registerModule(dummy);
    expect(() => engineDup.registerModule(dummy)).toThrow(ModuleRegistrationError);

    const engineMissing = new Engine({ config: { logLevel: LogLevel.Silent } });
    engineMissing.registerModule({
      name: 'Consumer',
      dependencies: ['Missing'],
      initialize: () => {},
      dispose: () => {},
    });
    await expect(engineMissing.initialize()).rejects.toThrow(ModuleDependencyError);

    const engineCycle = new Engine({ config: { logLevel: LogLevel.Silent } });
    engineCycle
      .registerModule({ name: 'X', dependencies: ['Y'], initialize: () => {}, dispose: () => {} })
      .registerModule({ name: 'Y', dependencies: ['X'], initialize: () => {}, dispose: () => {} });

    await expect(engineCycle.initialize()).rejects.toThrow(CircularDependencyError);
  });

  it('rolls back already-initialized modules when a later module fails initialize()', async () => {
    const log: string[] = [];
    const sink = new MemoryLogSink();
    const engine = new Engine({ config: { logLevel: LogLevel.Error }, logSink: sink });

    engine
      .registerModule({
        name: 'First',
        initialize: () => {
          log.push('init:First');
        },
        dispose: () => {
          log.push('rollback:First');
        },
      })
      .registerModule({
        name: 'Second',
        dependencies: ['First'],
        initialize: () => {
          log.push('init:Second');
          throw new Error('GPU unavailable');
        },
        dispose: () => {
          log.push('rollback:Second');
        },
      });

    await expect(engine.initialize()).rejects.toThrow(ModuleInitializationError);
    expect(engine.state).toBe('failed');
    expect(log).toEqual(['init:First', 'init:Second', 'rollback:First']);
  });

  it('enforces lifecycle state guards, independent module enable/disable, and isolated instances', async () => {
    const engineA = new Engine({
      config: { logLevel: LogLevel.Silent, fixedDeltaTime: 0.02 },
      clock: new ManualClock(0),
    });
    const engineB = new Engine({
      config: { logLevel: LogLevel.Silent, fixedDeltaTime: 0.02 },
      clock: new ManualClock(0),
    });

    expect(() => engineA.start()).toThrow(LifecycleStateError);

    let countA = 0;
    let countB = 0;
    const TOKEN = createModuleToken<{ id: string }>('sample');

    engineA.registerModule({
      name: 'Counter',
      provides: [TOKEN],
      initialize: (ctx) => ctx.registerService(TOKEN, { id: 'A' }),
      fixedUpdate: () => {
        countA++;
      },
      dispose: () => {},
    });
    engineB.registerModule({
      name: 'Counter',
      provides: [TOKEN],
      initialize: (ctx) => ctx.registerService(TOKEN, { id: 'B' }),
      fixedUpdate: () => {
        countB++;
      },
      dispose: () => {},
    });

    await Promise.all([engineA.initialize(), engineB.initialize()]);
    expect(engineA.resolve(TOKEN).id).toBe('A');
    expect(engineB.resolve(TOKEN).id).toBe('B');

    engineA.start();
    engineB.start();
    engineA.tick(0.04); // 2 fixed steps
    engineA.setModuleEnabled('Counter', false);
    engineA.tick(0.04); // disabled -> 0 steps
    engineB.tick(0.02); // 1 step on isolated engineB

    expect(countA).toBe(2);
    expect(countB).toBe(1);

    engineA.dispose();
    engineB.dispose();
  });
});
