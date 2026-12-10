import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { ParticleEmitter, sampleCurlNoise3D } from '@ure/particles';
import { ForwardRenderer, MockRenderBackend, type RenderCameraView } from '@ure/renderer-core';
import {
  VfxManager,
  createGlacialIceRecipe,
  createIceShardMesh,
  createInfernoFireRecipe,
  createTempestLightningRecipe,
} from '@ure/vfx';

function createTestCamera(): RenderCameraView {
  const pos = new Vector3(0, 6, 12);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(50), 16 / 9, 0.1, 100);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.1,
    far: 100,
  };
}

describe('Integration: Phase 6 Stylized Particles, Curl Noise, HDR Ribbons & Ice/Fire/Lightning VFX', () => {
  it('simulates deterministic Curl Noise & velocity packing in @ure/particles', () => {
    const out = new Vector3();
    sampleCurlNoise3D(1.2, 2.4, -0.8, 1.4, 0.5, out);
    expect(out.length()).toBeGreaterThan(0.05);

    const emitter = new ParticleEmitter({
      id: 'test:curl-fire',
      maxParticles: 64,
      emissionRate: 0,
      minSpeed: 2.0,
      maxSpeed: 4.5,
      blendMode: 'premultiplied',
      billboardMode: 'stretched',
      shadingMode: 'fire',
      curlNoiseStrength: 4.5,
      curlNoiseFrequency: 1.2,
    });
    emitter.burst(24);
    emitter.update(0.2);

    expect(emitter.activeCount).toBe(24);
    const inst = emitter.getActiveInstanceSlice();
    const vels = emitter.getActiveVelocitySlice();
    expect(vels.length).toBe(24 * 3);
    // Normalized life encoded into slot 9 for procedural erosion shader
    expect(inst[9] ?? 0).toBeGreaterThan(0);
    expect(Math.hypot(vels[0] ?? 0, vels[1] ?? 0, vels[2] ?? 0)).toBeGreaterThan(0.2);
  });

  it('orchestrates Ice, Fire, and Lightning elemental VFX recipes through ForwardRenderer end-to-end', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const vfx = new VfxManager();
    vfx.bindRenderer(renderer);

    // Verify 3D Ice Shard geometry has valid faceted triangles
    const shard = createIceShardMesh('test-ice-shard');
    expect(shard.primitives[0]?.triangleCount).toBe(18);

    vfx.spawn(createInfernoFireRecipe({ duration: 4.0 }), { position: { x: -4, y: 0, z: 0 } });
    vfx.spawn(createGlacialIceRecipe({ duration: 4.2 }), { position: { x: 0, y: 0, z: 0 } });
    vfx.spawn(createTempestLightningRecipe({ duration: 1.4 }), { position: { x: 4, y: 0, z: 0 } });

    vfx.update(0.1);
    vfx.update(0.1);
    vfx.update(0.1);
    const out = vfx.collectOutputs();

    // Decals: scorch (Fire), frost (Ice), crack (Lightning)
    const patterns = new Set(out.decals.map((d) => d.pattern));
    expect(patterns.has('scorch')).toBe(true);
    expect(patterns.has('frost')).toBe(true);
    expect(patterns.has('crack')).toBe(true);

    // Stylized particle buckets: fire (premultiplied), frost (premultiplied), spark (velocity-stretched), electric
    const modes = new Set(out.billboards.map((b) => b.shadingMode));
    expect(modes.has('fire')).toBe(true);
    expect(modes.has('frost')).toBe(true);
    expect(modes.has('spark')).toBe(true);
    expect(modes.has('electric')).toBe(true);
    expect(out.billboards.some((b) => b.blendMode === 'premultiplied')).toBe(true);
    expect(out.billboards.some((b) => Boolean(b.velocityData))).toBe(true);

    // 3D Ice Shards + distortion proxies emitted as mesh submissions
    expect(out.submissions.length).toBeGreaterThanOrEqual(14);
    // Thick camera-facing fractal lightning ribbons (main bolt + 3 forked branches!)
    expect(out.ribbons.length).toBe(1);
    expect(out.ribbons[0]?.vertexCount ?? 0).toBeGreaterThan(150);

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(
      createTestCamera(),
      vp,
      out.submissions,
      undefined,
      0xffffffff,
      out.billboards,
      out.beamLines,
      out.decals,
      [],
      out.ribbons,
    );

    expect(stats.instancedBillboardCalls).toBeGreaterThanOrEqual(4);
    expect(stats.decalCalls).toBe(3);
    expect(backend.recordedRibbonVertices).toBeGreaterThan(150);

    renderer.dispose();
    backend.dispose();
  });
});
