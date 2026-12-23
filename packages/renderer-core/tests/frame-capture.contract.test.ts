import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import {
  ForwardRenderer,
  MockRenderBackend,
  flipRowsRgba8InPlace,
  floatToUnorm8,
  halfFloatToUnorm8,
  normalizeCaptureRegion,
} from '../src';

function float32ToBits16(v: number): number {
  if (v === 0) return 0;
  if (v === 1) return 0x3c00;
  if (v === 0.5) return 0x3800;
  if (v === 2) return 0x4000;
  return 0;
}

describe('cross-backend captureFrame contract (ADR-0117)', () => {
  it('normalizes capture regions and converts pixel formats accurately', () => {
    expect(normalizeCaptureRegion(100, 50)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(normalizeCaptureRegion(100, 50, { x: -10, y: 10, width: 40, height: 60 })).toEqual({
      x: 0,
      y: 10,
      width: 30,
      height: 40,
    });
    expect(normalizeCaptureRegion(100, 50, { x: 120, y: 0, width: 10, height: 10 })).toBeNull();
    expect(normalizeCaptureRegion(0, 50)).toBeNull();

    expect(floatToUnorm8(-0.2)).toBe(0);
    expect(floatToUnorm8(0.5)).toBe(128);
    expect(floatToUnorm8(2.0)).toBe(255);

    expect(halfFloatToUnorm8(float32ToBits16(0))).toBe(0);
    expect(halfFloatToUnorm8(float32ToBits16(0.5))).toBe(128);
    expect(halfFloatToUnorm8(float32ToBits16(1))).toBe(255);
    expect(halfFloatToUnorm8(float32ToBits16(2))).toBe(255);
    expect(halfFloatToUnorm8(0xbc00)).toBe(0); // -1.0 clamped
    expect(halfFloatToUnorm8(0x7e00)).toBe(0); // NaN -> 0
    expect(halfFloatToUnorm8(0x7c00)).toBe(255); // +Inf -> 255

    const px = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    flipRowsRgba8InPlace(px, 2, 2);
    expect([...px]).toEqual([7, 8, 9, 255, 10, 11, 12, 255, 1, 2, 3, 255, 4, 5, 6, 255]);
  });

  it('captures deterministic RGBA8 from ForwardRenderer via MockRenderBackend', async () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const vp = computeViewportMetrics(
      { logicalWidth: 8, logicalHeight: 6, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    backend.beginFrame(vp, {
      clearColor: true,
      clearDepth: true,
      color: { r: 1, g: 0.5, b: 0, a: 1 },
      depth: 1,
    });
    backend.endFrame();

    const full = await renderer.captureFrame();
    expect(full).not.toBeNull();
    expect(full?.format).toBe('rgba8');
    expect(full?.width).toBe(8);
    expect(full?.height).toBe(6);
    expect([...(full?.data.subarray(0, 4) ?? [])]).toEqual([255, 128, 0, 255]);

    const sub = await renderer.captureFrame({ region: { x: 2, y: 1, width: 3, height: 2 } });
    expect(sub?.width).toBe(3);
    expect(sub?.height).toBe(2);
    expect(sub?.data.byteLength).toBe(24);

    const missing = await renderer.captureFrame({
      target: { id: 'does-not-exist', width: 4, height: 4 },
    });
    expect(missing).toBeNull();

    backend.simulateContextLost();
    expect(await renderer.captureFrame()).toBeNull();
    renderer.dispose();
  });
});
