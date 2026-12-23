import {
  type FrameCaptureOptions,
  type FrameCaptureResult,
  flipRowsRgba8InPlace,
  floatToUnorm8,
  normalizeCaptureRegion,
} from '@ure/renderer-core';
import type { GlStateAndResources } from './gl-state';
import { resolveGlFramebuffer } from './gl-targets';

/**
 * WebGL2 backbuffer or offscreen framebuffer readback normalized to top-down RGBA8 (ADR-0117).
 * Resolves MSAA attachments automatically and restores the previously bound framebuffer.
 */
export function captureGlFrame(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  options?: FrameCaptureOptions,
): Promise<FrameCaptureResult | null> {
  const prevFboId = store.boundFramebufferId;
  const target = options?.target ?? null;
  const rec = target ? (store.framebuffers.get(target.id) ?? null) : null;
  if (target && !rec) return Promise.resolve(null);

  try {
    if (rec) {
      if (rec.sampleCount > 1) resolveGlFramebuffer(gl, rec);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rec.framebuffer);
      if (typeof gl.readBuffer === 'function') gl.readBuffer(gl.COLOR_ATTACHMENT0);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    const fullW = rec ? rec.width : gl.drawingBufferWidth;
    const fullH = rec ? rec.height : gl.drawingBufferHeight;
    const reg = normalizeCaptureRegion(fullW, fullH, options?.region);
    if (!reg) return Promise.resolve(null);

    const glY = fullH - reg.y - reg.height;
    const out = new Uint8Array(reg.width * reg.height * 4);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

    if (rec?.isHdr && typeof gl.FLOAT === 'number') {
      const f32 = new Float32Array(reg.width * reg.height * 4);
      gl.readPixels(reg.x, glY, reg.width, reg.height, gl.RGBA, gl.FLOAT, f32);
      for (let i = 0; i < out.length; i++) out[i] = floatToUnorm8(f32[i] ?? 0);
    } else {
      gl.readPixels(reg.x, glY, reg.width, reg.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    }

    flipRowsRgba8InPlace(out, reg.width, reg.height);
    return Promise.resolve({ width: reg.width, height: reg.height, data: out, format: 'rgba8' });
  } finally {
    const restore = prevFboId ? (store.framebuffers.get(prevFboId)?.framebuffer ?? null) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, restore);
    store.boundFramebufferId = restore ? prevFboId : null;
  }
}
