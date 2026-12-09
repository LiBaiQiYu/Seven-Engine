import { bench, describe } from 'vitest';
import { EventBus, ObjectPool, TimeSystem } from '@ure/core';

const time = new TimeSystem({
  fixedDeltaTime: 1 / 60,
  maxFrameDelta: 0.1,
  maxFixedStepsPerFrame: 5,
});
let sink = 0;

const bus = new EventBus<{ tick: { value: number } }>();
bus.on('tick', (payload) => {
  sink += payload.value;
});
const payload = { value: 1 };

const pool = new ObjectPool({
  factory: () => ({ x: 0, y: 0, z: 0 }),
  reset: (v) => {
    v.x = 0;
    v.y = 0;
    v.z = 0;
  },
  initialSize: 64,
});

describe('@ure/core hot-path micro-benchmarks', () => {
  bench('TimeSystem.step (steady 60Hz frame)', () => {
    time.step(1 / 60, (dt) => {
      sink += dt;
    });
  });

  bench('EventBus.emit (single listener, steady dispatch)', () => {
    bus.emit('tick', payload);
  });

  bench('ObjectPool.acquire + release (warm pool)', () => {
    const item = pool.acquire();
    item.x = sink;
    pool.release(item);
  });
});
