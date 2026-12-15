// Frozen subset of @ure/core 0.1.0 at 48ea5ce. New contracts get a separate fixture.
import { Engine, LogLevel, ManualClock, ManualFrameDriver, createModuleToken } from '@ure/core';

const driver = new ManualFrameDriver(500);
const engine = new Engine({
  clock: new ManualClock(500),
  frameDriver: driver,
  config: { logLevel: LogLevel.Silent },
});
const token = createModuleToken<{ elapsed: number }>('consumer.clock');
const service = { elapsed: 0 };
let disposed = 0;
engine.registerModule({
  name: 'clock',
  provides: [token],
  initialize(ctx) {
    ctx.registerService(token, service);
  },
  update(dt) {
    service.elapsed += dt;
  },
  dispose() {
    disposed++;
  },
});
await engine.initialize();
engine.start();
driver.stepBy(20);
if (engine.resolve(token).elapsed !== 0.02) throw Error('Expected 20 ms of simulation');
engine.dispose();
engine.dispose();
driver.stepBy(20);
if (disposed !== 1 || driver.isRunning || service.elapsed !== 0.02) throw Error('Invalid disposal');
