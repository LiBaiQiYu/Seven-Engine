import { EngineError } from '@ure/core';
import type { FramebufferCopyOptions, FramebufferDesc } from '@ure/renderer-core';
import { createGlMsaaAttachments, destroyGlMsaaAttachments, resolveGlFramebuffer } from './gl-msaa';

export { resolveGlFramebuffer };

export interface GlFramebufferRecord {
  readonly id: string;
  readonly framebuffer: WebGLFramebuffer;
  readonly colorTextures: readonly WebGLTexture[];
  readonly depthBuffer: WebGLRenderbuffer | null;
  readonly depthTexture: WebGLTexture | null;
  readonly width: number;
  readonly height: number;
  readonly hasColorMipmaps: boolean;
  readonly sampleCount: number;
  readonly isHdr: boolean;
  readonly msaaFramebuffer: WebGLFramebuffer | null;
  readonly msaaColorBuffers: readonly WebGLRenderbuffer[];
  readonly msaaDepthBuffer: WebGLRenderbuffer | null;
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

  const wantMipmaps = Boolean(desc.generateColorMipmaps);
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
    const useMipsOnTex = wantMipmaps && i === 0;
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      useMipsOnTex ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
    colorTextures.push(tex);
  }
  if (colorCount > 1 && typeof gl.drawBuffers === 'function') {
    const bufs: number[] = [];
    for (let i = 0; i < colorCount; i++) bufs.push(gl.COLOR_ATTACHMENT0 + i);
    gl.drawBuffers(bufs);
  }

  let depthBuffer: WebGLRenderbuffer | null = null;
  let depthTexture: WebGLTexture | null = null;
  if (desc.depthAttachment !== false) {
    if (desc.depthTexture) {
      depthTexture = gl.createTexture();
      if (depthTexture) {
        gl.bindTexture(gl.TEXTURE_2D, depthTexture);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.DEPTH_COMPONENT24,
          desc.width,
          desc.height,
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
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.DEPTH_ATTACHMENT,
          gl.TEXTURE_2D,
          depthTexture,
          0,
        );
      }
    } else {
      depthBuffer = gl.createRenderbuffer();
      if (depthBuffer) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, desc.width, desc.height);
        gl.framebufferRenderbuffer(
          gl.FRAMEBUFFER,
          gl.DEPTH_ATTACHMENT,
          gl.RENDERBUFFER,
          depthBuffer,
        );
      }
    }
  }

  // Graceful fallback to LDR RGBA8 if driver rejects HDR FBO completeness
  let finalHdr = hdrSupported;
  if (
    hdrSupported &&
    typeof gl.checkFramebufferStatus === 'function' &&
    gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
  ) {
    finalHdr = false;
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

  // Allocate mip chain storage on color0 after final format fallback so SceneColorPyramid is immediately complete
  if (wantMipmaps && colorTextures[0] && typeof gl.generateMipmap === 'function') {
    gl.bindTexture(gl.TEXTURE_2D, colorTextures[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  // Optional multisampled renderbuffer FBO resolved into single-sampled textures (ADR-0100)
  const reqSamples = (desc.sampleCount ?? 1) >= 4 ? 4 : 1;
  const msaa = createGlMsaaAttachments(
    gl,
    desc.width,
    desc.height,
    colorCount,
    desc.depthAttachment !== false,
    finalHdr,
    reqSamples,
  );

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);

  return {
    id: desc.id,
    framebuffer,
    colorTextures,
    depthBuffer,
    depthTexture,
    width: desc.width,
    height: desc.height,
    hasColorMipmaps: wantMipmaps,
    sampleCount: msaa.sampleCount,
    isHdr: finalHdr,
    msaaFramebuffer: msaa.msaaFramebuffer,
    msaaColorBuffers: msaa.msaaColorBuffers,
    msaaDepthBuffer: msaa.msaaDepthBuffer,
  };
}

export function copyGlFramebuffer(
  gl: WebGL2RenderingContext,
  src: GlFramebufferRecord | null,
  dst: GlFramebufferRecord,
  options: FramebufferCopyOptions = {},
): void {
  // Unbind snapshot texture units 7 & 8 before blitting to guarantee zero feedback loop
  gl.activeTexture(gl.TEXTURE0 + 7);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0 + 8);
  gl.bindTexture(gl.TEXTURE_2D, null);

  if (typeof gl.blitFramebuffer !== 'function' || !gl.READ_FRAMEBUFFER || !gl.DRAW_FRAMEBUFFER) {
    return;
  }

  if (src?.msaaFramebuffer) {
    resolveGlFramebuffer(gl, src);
  }

  const srcW = src ? src.width : dst.width;
  const srcH = src ? src.height : dst.height;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src ? src.framebuffer : null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.framebuffer);

  if (options.color !== false) {
    gl.blitFramebuffer(
      0,
      0,
      srcW,
      srcH,
      0,
      0,
      dst.width,
      dst.height,
      gl.COLOR_BUFFER_BIT,
      gl.LINEAR,
    );
  }

  if (options.depth && src && dst.depthTexture && srcW === dst.width && srcH === dst.height) {
    gl.blitFramebuffer(
      0,
      0,
      srcW,
      srcH,
      0,
      0,
      dst.width,
      dst.height,
      gl.DEPTH_BUFFER_BIT,
      gl.NEAREST,
    );
  }

  // Generate hardware SceneColorPyramid mipmap chain on color0 when requested (ADR-0019)
  if (
    options.generateMipmaps &&
    dst.hasColorMipmaps &&
    dst.colorTextures[0] &&
    typeof gl.generateMipmap === 'function'
  ) {
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_2D, dst.colorTextures[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, src ? (src.msaaFramebuffer ?? src.framebuffer) : null);
  gl.viewport(0, 0, srcW, srcH);
}

export function destroyGlFramebuffer(
  gl: WebGL2RenderingContext,
  record: GlFramebufferRecord,
): void {
  destroyGlMsaaAttachments(gl, record);
  gl.deleteFramebuffer(record.framebuffer);
  for (const tex of record.colorTextures) gl.deleteTexture(tex);
  if (record.depthBuffer) gl.deleteRenderbuffer(record.depthBuffer);
  if (record.depthTexture) gl.deleteTexture(record.depthTexture);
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
