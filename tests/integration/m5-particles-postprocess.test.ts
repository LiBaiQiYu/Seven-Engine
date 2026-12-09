import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock } from '@ure/core';
import {
  PARTICLES_TOKEN,
  ParticleEmitter,
  ParticleModule,
  createAlpineMotesConfig,
  createEmberFountainConfig,
} from '@ure/particles';
import {
  type InstancedBillboardBatch,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  RendererModule,
} from '@ure/renderer-core';

describe('Integration (M5): @ure/particles + GPU Instanced Billboards + Bloom/FXAA Quality Scaling', () => {
  it('simulates multiple emitters, renders via instanced batches, and scales smoothly across QualityTiers', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        qualityTier: 'quality',
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new ParticleModule())
      .registerModule(new RendererModule())
      .registerModule({
        name: 'mock-gpu',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      });

    await engine.initialize();
    engine.start();

    const particles = engine.resolve(PARTICLES_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);
    const embers = new ParticleEmitter(createEmberFountainConfig('embers', { x: 0, y: 0.2, z: 0 }));
    const motes = new ParticleEmitter(createAlpineMotesConfig('motes', { x: 0, y: 3, z: 0 }));
    particles.addEmitter(embers);
    particles.addEmitter(motes);
    embers.burst(200);
    motes.burst(150);

    engine.tick(1 / 60);

    const buildBatches = (): InstancedBillboardBatch[] =>
      particles.getEmitters().map((em) => ({
        id: em.id,
        instanceData: em.getActiveInstanceSlice(),
        instanceCount: em.activeCount,
        tilesX: em.textureTilesX,
        tilesY: em.textureTilesY,
        blendMode: em.blendMode,
      }));

    const vp = engine.getViewport();
    const cam = new PerspectiveCamera({ position: { x: 0, y: 3, z: 8 } }).applyViewport(vp);

    // Quality tier: Bloom + FXAA ON, all 350+ particles active in 2 instanced draw calls
    const qStats = renderer.renderFrame(
      cam.getViewSnapshot(),
      vp,
      [],
      undefined,
      0xffffffff,
      buildBatches(),
    );
    expect(qStats.instancedBillboardCalls).toBe(2);
    expect(qStats.instancedBillboards).toBeGreaterThanOrEqual(350);
    expect(qStats.postProcessActive).toBe(true);
    expect(renderer.environment.postProcess.bloomEnabled).toBe(true);
    expect(renderer.environment.postProcess.fxaaEnabled).toBe(true);

    // Switch to mobile performance tier -> Bloom/FXAA disabled, total particles capped <= 256
    engine.setQualityTier('performance');
    engine.tick(1 / 60);
    const pStats = renderer.renderFrame(
      cam.getViewSnapshot(),
      vp,
      [],
      undefined,
      0xffffffff,
      buildBatches(),
    );
    expect(pStats.instancedBillboards).toBeLessThanOrEqual(256);
    expect(pStats.postProcessActive).toBe(false);
    expect(renderer.environment.postProcess.bloomEnabled).toBe(false);
    expect(renderer.environment.postProcess.fxaaEnabled).toBe(false);

    engine.dispose();
  });
});
