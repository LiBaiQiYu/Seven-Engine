import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, Engine, LogLevel, ManualClock } from '@ure/core';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  ForwardRenderer,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RendererModule,
} from '@ure/renderer-core';
import {
  VFX_TOKEN,
  VfxManager,
  VfxModule,
  createArcanePortalRecipe,
  createDissolveBurstRecipe,
  createEnergyBeamRecipe,
  createHologramAuraRecipe,
  createShockwaveNovaRecipe,
  emitEnergyBeamGeometry,
} from '@ure/vfx';

describe('@ure/vfx Composable VFX Subsystem (ADR-0022)', () => {
  it('spawns, updates, expires non-looping ShockwaveNova and persists looping ArcanePortal deterministically', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const vfx = new VfxManager();
    vfx.bindRenderer(renderer);

    const portal = vfx.spawn(createArcanePortalRecipe(), {
      position: { x: 0, y: 0, z: -4 },
      seed: 101,
    });
    const nova = vfx.spawn(createShockwaveNovaRecipe(), {
      position: { x: 2, y: 0, z: 1 },
      seed: 202,
    });

    expect(vfx.activeCount).toBe(2);
    expect(portal.recipeId).toBe('ure.vfx.arcane-portal');
    expect(nova.recipeId).toBe('ure.vfx.shockwave-nova');

    // Step 0.4s: both portal and shockwave nova emit decals, particles, distortion, fog, and portal disc
    for (let i = 0; i < 8; i++) vfx.update(0.05);
    const mid = vfx.collectOutputs();

    expect(mid.decals.length).toBe(2); // portal rune + nova scorch
    expect(mid.fogVolumes.length).toBe(1); // nova transient volumetric haze
    expect(mid.submissions.length).toBe(2); // portal disc + nova shockwave distortion
    expect(mid.billboards.length).toBe(2); // pooled standard + stylized velocity-stretched spark batches
    expect(vfx.stats.activeParticles).toBeGreaterThan(20);
    expect(vfx.stats.emittedDistortions).toBe(1);

    // Advance 2.5s total: one-shot ShockwaveNova expires while looping ArcanePortal continues
    for (let i = 0; i < 50; i++) vfx.update(0.05);
    const after = vfx.collectOutputs();
    expect(vfx.activeCount).toBe(1);
    expect(after.decals.length).toBe(1);
    expect(after.fogVolumes.length).toBe(0);
    expect(after.submissions.length).toBe(1); // portal disc only

    // Explicit stop + advance removes looping portal cleanly after cycle completes
    vfx.stop(portal);
    for (let i = 0; i < 90; i++) vfx.update(0.05);
    expect(vfx.activeCount).toBe(0);

    renderer.dispose();
    backend.dispose();
  });

  it('generates deterministic multi-strand energy beam geometry pinned at both endpoints', () => {
    const lineBufA = new Float32Array(256 * DEBUG_LINE_FLOATS);
    const lineBufB = new Float32Array(256 * DEBUG_LINE_FLOATS);
    const bbBufA = new Float32Array(128 * BILLBOARD_INSTANCE_FLOATS);
    const bbBufB = new Float32Array(128 * BILLBOARD_INSTANCE_FLOATS);

    const params = {
      start: { x: -3, y: 2, z: 0 },
      end: { x: 3, y: 2.5, z: -1 },
      segments: 12,
      strands: 2,
      jitterAmplitude: 0.25,
      time: 1.25,
      seed: 42,
      coreColor: { r: 0.9, g: 0.98, b: 1, a: 1 },
      glowColor: { r: 0.2, g: 0.8, b: 1, a: 1 },
      sparkSize: 0.2,
      intensityScale: 1,
    };

    const resA = emitEnergyBeamGeometry(params, lineBufA, 0, 256, bbBufA, 0, 128);
    const resB = emitEnergyBeamGeometry(params, lineBufB, 0, 256, bbBufB, 0, 128);

    // 2 strands * 12 segments * 2 vertices/segment = 48 vertices
    expect(resA.lineVertexCount).toBe(48);
    expect(resA.billboardCount).toBe(12); // 1 glowing plasma node per segment midpoint
    expect(resA).toEqual(resB);

    // Exact endpoint pinning on strand 0 first vertex & last vertex
    expect(lineBufA[0]).toBeCloseTo(-3, 5);
    expect(lineBufA[1]).toBeCloseTo(2, 5);
    expect(lineBufA[2]).toBeCloseTo(0, 5);

    const lastVertOfStrand0 = (12 * 2 - 1) * DEBUG_LINE_FLOATS;
    expect(lineBufA[lastVertOfStrand0]).toBeCloseTo(3, 5);
    expect(lineBufA[lastVertOfStrand0 + 1]).toBeCloseTo(2.5, 5);
    expect(lineBufA[lastVertOfStrand0 + 2]).toBeCloseTo(-1, 5);
  });

  it('supports dynamic setTargetPosition on EnergyBeam, DissolveBurst, HologramAura, and Engine VfxModule', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });

    engine
      .registerModule({
        name: 'mock-backend',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      })
      .registerModule(new RendererModule())
      .registerModule(new VfxModule());

    await engine.initialize();
    const vfx = engine.resolve(VFX_TOKEN);

    const beam = vfx.spawn(createEnergyBeamRecipe(), {
      position: { x: -4, y: 3, z: 0 },
      targetPosition: { x: 4, y: 3, z: 0 },
      seed: 7,
    });
    vfx.spawn(createDissolveBurstRecipe(), { position: { x: 1, y: 0, z: 2 }, seed: 9 });
    const aura = vfx.spawn(createHologramAuraRecipe(), {
      position: { x: 3, y: 0, z: 2 },
      seed: 11,
    });

    vfx.setTargetPosition(beam, { x: 5, y: 4.5, z: -1 });
    vfx.update(0.1);
    const out = vfx.collectOutputs();

    expect(out.beamLines).not.toBeNull();
    expect(out.beamLines?.vertexCount).toBe(64); // 2 strands * 16 segments * 2
    expect(out.decals.length).toBe(2); // dissolve impact-ring + hologram rune
    expect(vfx.stats.activeInstances).toBe(3);

    vfx.kill(aura);
    expect(vfx.activeCount).toBe(2);

    engine.dispose();
    expect(vfx.activeCount).toBe(0);
  });
});
