import type { GlFramebufferRecord } from './gl-targets';
import { createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';

/** Resize-aware fullscreen single-color post-process target allocation (ADR-0129 helper). */
export function ensureGlPostTarget(
  gl: WebGL2RenderingContext,
  curr: GlFramebufferRecord | null,
  id: string,
  width: number,
  height: number,
  useHdr: boolean,
): GlFramebufferRecord {
  if (curr && curr.width === width && curr.height === height) return curr;
  if (curr) destroyGlFramebuffer(gl, curr);
  return createGlFramebuffer(
    gl,
    { id, width, height, colorAttachments: 1, depthAttachment: false },
    useHdr,
  );
}
