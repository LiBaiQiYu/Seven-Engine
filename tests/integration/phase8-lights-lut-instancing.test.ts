import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  COLOR_LUT_SIZE,
  type ColorGradingLutPreset,
  ForwardRenderer,
  MAX_FORWARD_LIGHTS,
  MESH_INSTANCE_FLOATS,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  applyDayNightToEnvironment,
  createColorGradingLutDesc,
  createPointLight,
  createSpotLight,
  evaluateDayNightCycle,
  packMeshInstance,
  packMeshInstanceTRS,
} from '@ure/renderer-core';

function createCameraView(): RenderCameraView {
  const pos = new Vector3(0, 8, 12);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(50), 16 / 9, 0.2, 80, 'minus-one-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.2,
    far: 80,
  };
}

describe('Phase 8 Integration: 32-Light UBO, Dual 3D LUT Day/Night Cycle & Generic GPU Instancing (ADR-0026)', () => {
  it('generates valid 256×16 3D LUT strips for all 6 presets with identity neutral & distinct night cooling', () => {
    const presets: readonly ColorGradingLutPreset[] = [
      'neutral',
      'dota-day',
      'dota-dusk',
      'dota-night',
      'warm-filmic',
      'arcane-cool',
    ];
    for (const preset of presets) {
      const lut = createColorGradingLutDesc(`p8:lut:${preset}`, preset);
      expect(lut.width).toBe(COLOR_LUT_SIZE * COLOR_LUT_SIZE);
      expect(lut.height).toBe(COLOR_LUT_SIZE);
      expect(lut.data?.length).toBe(256 * 16 * 4);
      expect(lut.wrapS).toBe('clamp-to-edge');
    }

    // Verify neutral preset maps mid-gray (8, 8, 8) accurately back to itself
    const neutralData = createColorGradingLutDesc('p8:n', 'neutral').data as Uint8Array;
    const midIdx = (8 * 256 + (8 * 16 + 8)) * 4;
    const expected = Math.round((8 / 15) * 255);
    expect(Math.abs((neutralData[midIdx] ?? 0) - expected)).toBeLessThanOrEqual(1);
    expect(Math.abs((neutralData[midIdx + 1] ?? 0) - expected)).toBeLessThanOrEqual(1);
    expect(Math.abs((neutralData[midIdx + 2] ?? 0) - expected)).toBeLessThanOrEqual(1);

    // Verify dota-night cools mid-gray toward cobalt blue (B > R)
    const nightData = createColorGradingLutDesc('p8:night', 'dota-night').data as Uint8Array;
    expect(nightData[midIdx + 2] ?? 0).toBeGreaterThan((nightData[midIdx] ?? 0) + 20);
  });

  it('evaluates smooth cyclic Day/Dusk/Night atmosphere & switches dual LUT slots cleanly', () => {
    const noon = evaluateDayNightCycle(0.5);
    const dusk = evaluateDayNightCycle(0.76);
    const midnight = evaluateDayNightCycle(0.0);

    expect(noon.nightFactor).toBeCloseTo(0, 2);
    expect(noon.lutPair).toBe('day-dusk');
    expect(dusk.sunColor.r).toBeGreaterThan(dusk.sunColor.b);
    expect(midnight.nightFactor).toBeCloseTo(1, 2);
    expect(midnight.lutPair).toBe('dusk-night');
    expect(midnight.sunColor.b).toBeGreaterThan(midnight.sunColor.r);

    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    const lutDay = renderer.uploadTexture(createColorGradingLutDesc('p8:day', 'dota-day'));
    const lutDusk = renderer.uploadTexture(createColorGradingLutDesc('p8:dusk', 'dota-dusk'));
    const lutNight = renderer.uploadTexture(createColorGradingLutDesc('p8:night', 'dota-night'));

    applyDayNightToEnvironment(renderer.environment, midnight, {
      day: lutDay,
      dusk: lutDusk,
      night: lutNight,
    });
    expect(renderer.environment.postProcess.lutTextureA).toBe(lutDusk);
    expect(renderer.environment.postProcess.lutTextureB).toBe(lutNight);
    expect(renderer.environment.postProcess.lutBlend).toBeCloseTo(1, 2);

    renderer.dispose();
    backend.dispose();
  });

  it('packs column-major instance transforms and routes 32 lights + InstancedMeshBatch + LUT through ForwardRenderer', () => {
    expect(MAX_FORWARD_LIGHTS).toBe(32);

    const buf = new Float32Array(2 * MESH_INSTANCE_FLOATS);
    const mat = new Matrix4().makeTranslation(3, 1.5, -4);
    packMeshInstance(buf, 0, mat, { r: 0.8, g: 0.9, b: 1.0, a: 1 });
    expect(buf[12]).toBeCloseTo(3);
    expect(buf[13]).toBeCloseTo(1.5);
    expect(buf[14]).toBeCloseTo(-4);
    expect(buf[16]).toBeCloseTo(0.8);

    packMeshInstanceTRS(buf, 1, { x: -2, y: 0.5, z: 5 }, Math.PI * 0.5, 2, 3, 2, {
      r: 1,
      g: 0.5,
      b: 0.25,
      a: 1,
    });
    expect(buf[MESH_INSTANCE_FLOATS + 5]).toBeCloseTo(3);
    expect(buf[MESH_INSTANCE_FLOATS + 12]).toBeCloseTo(-2);
    expect(buf[MESH_INSTANCE_FLOATS + 17]).toBeCloseTo(0.5);

    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'p8:prop' }));
    const propMat = new Material({ id: 'p8:prop-mat', castShadow: true });

    for (let i = 0; i < 20; i++) {
      renderer.environment.pointLights.push(
        createPointLight({ x: i, y: 2, z: 0 }, { r: 1, g: 0.8, b: 0.4, a: 1 }, 5, 10),
      );
    }
    renderer.environment.spotLights.push(
      createSpotLight({ x: 0, y: 6, z: 0 }, { x: 0, y: -1, z: 0 }, { r: 0.4, g: 0.9, b: 1, a: 1 }),
    );
    renderer.environment.postProcess.lutTextureA = renderer.uploadTexture(
      createColorGradingLutDesc('p8:lut-a', 'dota-day'),
    );

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(
      createCameraView(),
      vp,
      [],
      undefined,
      0xffffffff,
      [],
      null,
      [],
      [],
      [],
      [
        {
          id: 'p8:grove',
          mesh,
          material: propMat,
          instanceData: buf,
          instanceCount: 2,
          castShadow: true,
          version: 1,
        },
      ],
    );

    expect(stats.instancedMeshCalls).toBe(1);
    expect(stats.instancedMeshInstances).toBe(2);
    expect(backend.recordedInstancedMeshes).toBe(2);
    expect(backend.recordedInstancedShadows).toBe(2);
    expect(backend.postProcessHadLut).toBe(true);

    renderer.dispose();
    backend.dispose();
  });
});
