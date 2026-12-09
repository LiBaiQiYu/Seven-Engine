import { describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  DisposableRegistry,
  EventBus,
  LogLevel,
  Logger,
  ManagedResource,
  MemoryLogSink,
  ObjectPool,
  ResourceDisposedError,
  ResourceInUseError,
} from '@ure/core';

describe('EventBus', () => {
  type TestEvents = {
    ping: { value: number };
    done: string;
  };

  it('supports on, once, off, and safe mutation during emit', () => {
    const bus = new EventBus<TestEvents>();
    const log: string[] = [];

    const unsubSelf = bus.on('ping', ({ value }) => {
      log.push(`self:${value}`);
      unsubSelf();
      bus.on('ping', ({ value: next }) => log.push(`added:${next}`));
    });
    bus.once('ping', ({ value }) => log.push(`once:${value}`));

    bus.emit('ping', { value: 1 });
    expect(log).toEqual(['self:1', 'once:1']);

    bus.emit('ping', { value: 2 });
    expect(log).toEqual(['self:1', 'once:1', 'added:2']);
    expect(bus.listenerCount('ping')).toBe(1);

    bus.clear();
    expect(bus.listenerCount()).toBe(0);
  });
});

describe('Logger', () => {
  it('filters by level and propagates shared level changes to child loggers', () => {
    const sink = new MemoryLogSink();
    const root = new Logger('Engine', LogLevel.Warn, sink, () => 100);
    const child = root.child('Physics');

    child.info('ignored info');
    child.warn('visible warning', { bodies: 10 });
    expect(sink.entries).toHaveLength(1);
    expect(sink.entries[0]?.scope).toBe('Engine:Physics');
    expect(sink.entries[0]?.timestampMs).toBe(100);

    root.setLevel(LogLevel.Debug);
    child.debug('now visible');
    expect(sink.entries).toHaveLength(2);
  });
});

describe('ObjectPool', () => {
  it('reuses instances, tracks stats, and enforces maxSize', () => {
    const pool = new ObjectPool({
      factory: () => ({ x: 0 }),
      reset: (item) => {
        item.x = 0;
      },
      initialSize: 2,
      maxSize: 2,
    });

    const a = pool.acquire();
    const b = pool.acquire();
    const c = pool.acquire();
    a.x = 10;
    b.x = 20;
    c.x = 30;

    expect(pool.getStats()).toEqual({
      active: 3,
      pooled: 0,
      peakActive: 3,
      createdTotal: 3,
      droppedTotal: 0,
    });

    pool.release(a);
    pool.release(b);
    pool.release(c); // Exceeds maxSize=2 -> dropped

    expect(a.x).toBe(0);
    expect(pool.getStats()).toEqual({
      active: 0,
      pooled: 2,
      peakActive: 3,
      createdTotal: 3,
      droppedTotal: 1,
    });
  });
});

describe('ManagedResource & DisposableRegistry', () => {
  it('protects against premature disposal and use-after-dispose, and disposes LIFO', () => {
    let cleaned = false;
    const res = new ManagedResource('tex-01', 'texture', () => {
      cleaned = true;
    });

    expect(res.retain()).toBe(1);
    expect(() => res.dispose()).toThrow(ResourceInUseError);

    res.markLost();
    expect(res.state).toBe('lost');
    res.markRestored();
    expect(res.state).toBe('active');

    expect(res.release()).toBe(0);
    res.dispose();
    expect(cleaned).toBe(true);
    expect(res.isDisposed).toBe(true);
    expect(() => res.retain()).toThrow(ResourceDisposedError);

    const order: string[] = [];
    const registry = new DisposableRegistry();
    registry.register({
      isDisposed: false,
      dispose: () => order.push('first'),
    });
    registry.register({
      isDisposed: false,
      dispose: () => {
        order.push('faulty');
        throw new Error('cleanup failure');
      },
    });
    registry.register({
      isDisposed: false,
      dispose: () => order.push('third'),
    });

    const errs = registry.disposeAll();
    expect(order).toEqual(['third', 'faulty', 'first']);
    expect(errs).toHaveLength(1);
  });
});

describe('CapabilityRegistry', () => {
  it('detects runtime features and registers backend capabilities without platform type leakage', () => {
    const caps = new CapabilityRegistry();
    expect(typeof caps.runtime.highResolutionTime).toBe('boolean');

    caps.registerBackend('webgl2', {
      instancing: true,
      maxTextureSize: 4096,
      shadingLanguage: 'GLSL ES 3.00',
    });

    expect(caps.hasBackend('webgl2')).toBe(true);
    expect(caps.hasFeature('webgl2', 'instancing')).toBe(true);
    expect(caps.getLimit('webgl2', 'maxTextureSize')).toBe(4096);
    expect(caps.getLimit('webgl2', 'missing', 128)).toBe(128);
    expect(caps.snapshot().backends['webgl2']?.['shadingLanguage']).toBe('GLSL ES 3.00');
  });
});
