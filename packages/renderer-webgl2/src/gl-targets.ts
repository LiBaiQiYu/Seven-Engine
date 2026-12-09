import { EngineError } from '@ure/core';
import type { FramebufferDesc } from '@ure/renderer-core';

export interface GlFramebufferRecord {
  readonly id: string;
  readonly framebuffer: WebGLFramebuffer;
  readonly colorTextures: readonly WebGLTexture[];
  readonly depthBuffer: WebGLRenderbuffer | null;
  readonly width: number;
  readonly height: number;
}

export interface GlShadowMapRecord {
  readonly id: string;
  readonly framebuffer: WebGLFramebuffer;
  readonly depthTexture: WebGLTexture;
  readonly resolution: number;
}

export function createGlFramebuffer(
  gl: WebGL2RenderingContext,
  desc: FramebufferDesc,
  useHdrColor: boolean = false,
): GlFramebufferRecord {
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    throw new EngineError(`WebGL2 failed to allocate framebuffer "${desc.id}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  const colorCount = Math.max(1, desc.colorAttachments ?? 1);
  const colorTextures: WebGLTexture[] = [];
  const hdrSupported = useHdrColor && Boolean(gl.RGBA16F) && Boolean(gl.HALF_FLOAT);

  for (let i = 0; i < colorCount; i++) {
    const tex = gl.createTexture();
    if (!tex) {
      throw new EngineError(`WebGL2 failed to allocate color attachment ${i} for "${desc.id}".`, {
        code: 'MODULE_INITIALIZATION_FAILED',
        moduleName: 'renderer-webgl2',
      });
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      hdrSupported ? gl.RGBA16F : gl.RGBA8,
      desc.width,
      desc.height,
      0,
      gl.RGBA,
      hdrSupported ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
    colorTextures.push(tex);
  }

  let depthBuffer: WebGLRenderbuffer | null = null;
  if (desc.depthAttachment !== false) {
    depthBuffer = gl.createRenderbuffer();
    if (depthBuffer) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, desc.width, desc.height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer);
    }
  }

  // Graceful fallback to LDR RGBA8 if driver rejects HDR FBO completeness
  if (
    hdrSupported &&
    typeof gl.checkFramebufferStatus === 'function' &&
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
  ) {
    for (const tex of colorTextures) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        desc.width,
        desc.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
    }
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);

  return {
    id: desc.id,
    framebuffer,
    colorTextures,
    depthBuffer,
    width: desc.width,
    height: desc.height,
  };
}

export function destroyGlFramebuffer(
  gl: WebGL2RenderingContext,
  record: GlFramebufferRecord,
): void {
  gl.deleteFramebuffer(record.framebuffer);
  for (const tex of record.colorTextures) gl.deleteTexture(tex);
  if (record.depthBuffer) gl.deleteRenderbuffer(record.depthBuffer);
}

export function createGlShadowMap(
  gl: WebGL2RenderingContext,
  id: string,
  resolution: number,
): GlShadowMapRecord {
  const framebuffer = gl.createFramebuffer();
  const depthTexture = gl.createTexture();
  if (!framebuffer || !depthTexture) {
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    if (depthTexture) gl.deleteTexture(depthTexture);
    throw new EngineError(`WebGL2 failed to allocate shadow map "${id}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }

  gl.bindTexture(gl.TEXTURE_2D, depthTexture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.DEPTH_COMPONENT24,
    resolution,
    resolution,
    0,
    gl.DEPTH_COMPONENT,
    gl.UNSIGNED_INT,
    null,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (gl.TEXTURE_COMPARE_MODE !== undefined) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTexture, 0);
  if (typeof gl.drawBuffers === 'function') gl.drawBuffers([gl.NONE]);
  if (typeof gl.readBuffer === 'function') gl.readBuffer(gl.NONE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return { id, framebuffer, depthTexture, resolution };
}

export function destroyGlShadowMap(gl: WebGL2RenderingContext, record: GlShadowMapRecord): void {
  gl.deleteFramebuffer(record.framebuffer);
  gl.deleteTexture(record.depthTexture);
}
