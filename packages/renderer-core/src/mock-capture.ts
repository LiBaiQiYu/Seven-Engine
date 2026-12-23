import type { ViewportMetrics } from '@ure/core';
import type { ClearOptions } from './pipeline-state';
import {
  type FrameCaptureOptions,
  type FrameCaptureResult,
  floatToUnorm8,
  normalizeCaptureRegion,
} from './capture-types';

export interface RecordedDrawCall {
  readonly meshId: string;
  readonly primitiveIndex: number;
  readonly materialId: string;
  readonly shadingModel: string;
  readonly blend: boolean;
  readonly blendMode: string;
  readonly hadShadowMap: boolean;
  readonly applyOutputEncoding: boolean;
  readonly hadSkinning: boolean;
  readonly sceneColorPyramidMaxMip: number;
}

/** Deterministic top-down RGBA8 readback helper for `MockRenderBackend` (ADR-0117). */
export function captureMockFrame(
  liveFramebuffers: ReadonlySet<string>,
  lastViewport: ViewportMetrics | null,
  lastResize: { readonly width: number; readonly height: number },
  lastClear: ClearOptions | null,
  options?: FrameCaptureOptions,
): FrameCaptureResult | null {
  const t = options?.target;
  if (t && !liveFramebuffers.has(t.id)) return null;
  const fw = t ? t.width : lastViewport?.physicalWidth || lastResize.width || 1;
  const fh = t ? t.height : lastViewport?.physicalHeight || lastResize.height || 1;
  const reg = normalizeCaptureRegion(fw, fh, options?.region);
  if (!reg) return null;
  const data = new Uint8Array(reg.width * reg.height * 4);
  const c = lastClear?.color;
  const r = c ? floatToUnorm8(c.r) : 0;
  const g = c ? floatToUnorm8(c.g) : 0;
  const b = c ? floatToUnorm8(c.b) : 0;
  const a = c ? floatToUnorm8(c.a) : 255;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width: reg.width, height: reg.height, data, format: 'rgba8' };
}
