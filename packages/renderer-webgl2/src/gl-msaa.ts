export interface GlMsaaAttachments {
  readonly sampleCount: number;
  readonly msaaFramebuffer: WebGLFramebuffer | null;
  readonly msaaColorBuffers: readonly WebGLRenderbuffer[];
  readonly msaaDepthBuffer: WebGLRenderbuffer | null;
}

const EMPTY_MSAA: GlMsaaAttachments = {
  sampleCount: 1,
  msaaFramebuffer: null,
  msaaColorBuffers: [],
  msaaDepthBuffer: null,
};

/** Allocate optional multisampled renderbuffers paired with single-sampled resolve textures (ADR-0100). */
export function createGlMsaaAttachments(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  colorCount: number,
  hasDepth: boolean,
  hdrColor: boolean,
  requestedSamples: number,
): GlMsaaAttachments {
  if (requestedSamples <= 1 || typeof gl.renderbufferStorageMultisample !== 'function') {
    return EMPTY_MSAA;
  }
  const maxRaw =
    gl.MAX_SAMPLES !== undefined && typeof gl.getParameter === 'function'
      ? gl.getParameter(gl.MAX_SAMPLES)
      : requestedSamples;
  const maxSamples = typeof maxRaw === 'number' && maxRaw >= 2 ? maxRaw : requestedSamples;
  const actualSamples = Math.min(requestedSamples, maxSamples);
  const msaaFbo = actualSamples >= 2 ? gl.createFramebuffer() : null;
  if (!msaaFbo) return EMPTY_MSAA;

  gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
  const colorInternal = hdrColor ? gl.RGBA16F : gl.RGBA8;
  const msaaColorBuffers: WebGLRenderbuffer[] = [];
  let msaaDepthBuffer: WebGLRenderbuffer | null = null;
  let ok = true;

  for (let i = 0; i < colorCount; i++) {
    const rb = gl.createRenderbuffer();
    if (!rb) {
      ok = false;
      break;
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, actualSamples, colorInternal, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.RENDERBUFFER, rb);
    msaaColorBuffers.push(rb);
  }
  if (ok && colorCount > 1 && typeof gl.drawBuffers === 'function') {
    const bufs: number[] = [];
    for (let i = 0; i < colorCount; i++) bufs.push(gl.COLOR_ATTACHMENT0 + i);
    gl.drawBuffers(bufs);
  }
  if (ok && hasDepth) {
    const drb = gl.createRenderbuffer();
    if (!drb) {
      ok = false;
    } else {
      gl.bindRenderbuffer(gl.RENDERBUFFER, drb);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        actualSamples,
        gl.DEPTH_COMPONENT24,
        width,
        height,
      );
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, drb);
      msaaDepthBuffer = drb;
    }
  }
  const complete =
    ok &&
    (typeof gl.checkFramebufferStatus !== 'function' ||
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE);
  if (complete) {
    return {
      sampleCount: actualSamples,
      msaaFramebuffer: msaaFbo,
      msaaColorBuffers,
      msaaDepthBuffer,
    };
  }
  gl.deleteFramebuffer(msaaFbo);
  for (const rb of msaaColorBuffers) gl.deleteRenderbuffer(rb);
  if (msaaDepthBuffer) gl.deleteRenderbuffer(msaaDepthBuffer);
  return EMPTY_MSAA;
}

/** Release optional multisampled framebuffer and renderbuffer handles. */
export function destroyGlMsaaAttachments(
  gl: WebGL2RenderingContext,
  record: {
    readonly msaaFramebuffer: WebGLFramebuffer | null;
    readonly msaaColorBuffers: readonly WebGLRenderbuffer[];
    readonly msaaDepthBuffer: WebGLRenderbuffer | null;
  },
): void {
  if (record.msaaFramebuffer) gl.deleteFramebuffer(record.msaaFramebuffer);
  for (const rb of record.msaaColorBuffers) gl.deleteRenderbuffer(rb);
  if (record.msaaDepthBuffer) gl.deleteRenderbuffer(record.msaaDepthBuffer);
}

/** Resolve multisampled HDR color, MRT surface, and depth attachments into readable single-sampled textures (ADR-0100). */
export function resolveGlFramebuffer(
  gl: WebGL2RenderingContext,
  rec: {
    readonly msaaFramebuffer: WebGLFramebuffer | null;
    readonly msaaDepthBuffer: WebGLRenderbuffer | null;
    readonly framebuffer: WebGLFramebuffer;
    readonly colorTextures: readonly WebGLTexture[];
    readonly depthBuffer: WebGLRenderbuffer | null;
    readonly depthTexture: WebGLTexture | null;
    readonly width: number;
    readonly height: number;
  },
): void {
  if (
    !rec.msaaFramebuffer ||
    typeof gl.blitFramebuffer !== 'function' ||
    !gl.READ_FRAMEBUFFER ||
    !gl.DRAW_FRAMEBUFFER
  ) {
    return;
  }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rec.msaaFramebuffer);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, rec.framebuffer);
  const colorCount = rec.colorTextures.length;
  for (let i = 0; i < colorCount; i++) {
    if (
      colorCount > 1 &&
      typeof gl.readBuffer === 'function' &&
      typeof gl.drawBuffers === 'function'
    ) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0 + i]);
    }
    gl.blitFramebuffer(
      0,
      0,
      rec.width,
      rec.height,
      0,
      0,
      rec.width,
      rec.height,
      gl.COLOR_BUFFER_BIT,
      gl.NEAREST,
    );
  }
  if (
    colorCount > 1 &&
    typeof gl.readBuffer === 'function' &&
    typeof gl.drawBuffers === 'function'
  ) {
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    const bufs: number[] = [];
    for (let i = 0; i < colorCount; i++) bufs.push(gl.COLOR_ATTACHMENT0 + i);
    gl.drawBuffers(bufs);
  }
  if (rec.msaaDepthBuffer && (rec.depthBuffer || rec.depthTexture)) {
    gl.blitFramebuffer(
      0,
      0,
      rec.width,
      rec.height,
      0,
      0,
      rec.width,
      rec.height,
      gl.DEPTH_BUFFER_BIT,
      gl.NEAREST,
    );
  }
}
