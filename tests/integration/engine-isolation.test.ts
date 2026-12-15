import { it, expect } from 'vitest';
import { Engine, LogLevel, ManualClock, ManualFrameDriver } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import {
  MockRenderBackend,
  RendererModule,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  Material,
} from '@ure/renderer-core';

it('keeps same-id resources and frame schedules isolated across disposal', async () => {
  const box = createBoxGeometry({ width: 1, height: 1, depth: 1 });
  async function make(start: number) {
    const driver = new ManualFrameDriver(start);
    const engine = new Engine({
      clock: new ManualClock(start),
      frameDriver: driver,
      config: { logLevel: LogLevel.Silent },
    });
    const backend = new MockRenderBackend();
    const camera = new PerspectiveCamera().setPosition(0, 0, 5).applyViewport(engine.getViewport());
    const updates: number[] = [];
    const draws: number[] = [];
    engine
      .registerModule({
        name: 'mock',
        provides: [RENDER_BACKEND_TOKEN],
        initialize(ctx) {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose() {
          backend.dispose();
        },
      })
      .registerModule(new RendererModule())
      .registerModule({
        name: 'scene',
        requires: [RENDERER_TOKEN],
        initialize(ctx) {
          ctx.resolve(RENDERER_TOKEN).uploadMesh(box);
        },
        update(dt) {
          updates.push(dt);
        },
        render() {
          const renderer = engine.resolve(RENDERER_TOKEN);
          const mesh = renderer.getMeshHandle(box.id);
          if (!mesh) throw Error('missing mesh');
          draws.push(
            renderer.renderFrame(camera.getViewSnapshot(), engine.getViewport(), [
              {
                mesh,
                material: new Material({ id: 'box', shadingModel: 'unlit' }),
                worldMatrix: new Matrix4(),
                worldBounds: box.bounds,
              },
            ]).drawCalls,
          );
        },
        dispose() {},
      });
    await engine.initialize();
    engine.start();
    return { engine, driver, updates, draws, renderer: engine.resolve(RENDERER_TOKEN) };
  }
  const a = await make(100),
    b = await make(2000);
  a.driver.stepBy(10);
  b.driver.stepBy(20);
  expect(a.renderer.getMeshHandle(box.id)).not.toBe(b.renderer.getMeshHandle(box.id));
  const late = Promise.resolve().then(() => a.renderer.uploadMesh(box));
  a.engine.dispose();
  a.driver.stepBy(10);
  b.driver.stepBy(30);
  expect(a.updates).toEqual([0.01]);
  expect(b.updates).toEqual([0.02, 0.03]);
  expect(a.draws).toHaveLength(1);
  expect(b.draws).toHaveLength(2);
  expect(Math.min(...a.draws, ...b.draws)).toBeGreaterThan(0);
  expect(b.renderer.stats.gpuMeshes).toBe(1);
  b.engine.dispose();
  expect(b.renderer.stats.gpuMeshes).toBe(0);
  expect(b.renderer.stats.activeRenderTargets).toBe(0);
  await expect(late).rejects.toThrow(/disposed/);
  expect(a.renderer.stats.gpuMeshes).toBe(0);
});
