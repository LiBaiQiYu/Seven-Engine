import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Conservative Hierarchical Min-Z Depth Pyramid for Hi-Z SSR ray acceleration (ADR-0018).
 * Uses full-precision `R32F` (when `EXT_color_buffer_float` is active) with `RGBA8` 16-bit fallback,
 * `NEAREST_MIPMAP_NEAREST` filtering, odd-dimension conservative edge handling, and a dedicated
 * half-res scratch FBO so no WebGL2 texture is ever read and written simultaneously (zero ANGLE
 * feedback loops across all browsers & GPUs).
 */

export const HIZ_COPY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_sourceDepth;
uniform int u_floatMode;
uniform int u_copyMode;

out vec4 outColor;

void main() {
  if (u_copyMode == 1) {
    outColor = texelFetch(u_sourceDepth, ivec2(gl_FragCoord.xy), 0);
    return;
  }
  float d = texture(u_sourceDepth, v_uv).r;
  if (u_floatMode == 1) {
    outColor = vec4(d, 0.0, 0.0, 1.0);
  } else {
    float hi = floor(d * 255.0) / 255.0;
    float lo = fract(d * 255.0);
    outColor = vec4(hi, lo, 0.0, 1.0);
  }
}
`;

export const HIZ_DOWNSAMPLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_prevMip;
uniform ivec2 u_srcSize;
uniform ivec2 u_dstSize;
uniform int u_srcMip;
uniform int u_floatMode;

out vec4 outColor;

float readDepthTexel(ivec2 coord) {
  ivec2 c = clamp(coord, ivec2(0), u_srcSize - ivec2(1));
  vec4 v = texelFetch(u_prevMip, c, u_srcMip);
  return u_floatMode == 1 ? v.r : (v.r + v.g / 255.0);
}

void main() {
  ivec2 dstCoord = ivec2(gl_FragCoord.xy);
  ivec2 base = dstCoord * 2;
  float d0 = readDepthTexel(base);
  float d1 = readDepthTexel(base + ivec2(1, 0));
  float d2 = readDepthTexel(base + ivec2(0, 1));
  float d3 = readDepthTexel(base + ivec2(1, 1));
  float minD = min(min(d0, d1), min(d2, d3));

  // Conservative extra edge texels when source width or height is odd so no pixel is skipped
  bool extraX = (u_srcSize.x & 1) == 1 && dstCoord.x == u_dstSize.x - 1;
  bool extraY = (u_srcSize.y & 1) == 1 && dstCoord.y == u_dstSize.y - 1;
  if (extraX) {
    minD = min(minD, min(readDepthTexel(base + ivec2(2, 0)), readDepthTexel(base + ivec2(2, 1))));
  }
  if (extraY) {
    minD = min(minD, min(readDepthTexel(base + ivec2(0, 2)), readDepthTexel(base + ivec2(1, 2))));
  }
  if (extraX && extraY) {
    minD = min(minD, readDepthTexel(base + ivec2(2, 2)));
  }

  if (u_floatMode == 1) {
    outColor = vec4(minD, 0.0, 0.0, 1.0);
  } else {
    float hi = floor(minD * 255.0) / 255.0;
    float lo = fract(minD * 255.0);
    outColor = vec4(hi, lo, 0.0, 1.0);
  }
}
`;

export class GlHiZPyramid {
  public texture: WebGLTexture | null = null;
  public width = 0;
  public height = 0;
  public maxMip = 0;
  public isFloat = false;

  private scratchTexture: WebGLTexture | null = null;
  private scratchFbo: WebGLFramebuffer | null = null;
  private mipFramebuffers: WebGLFramebuffer[] = [];
  private mipWidths: number[] = [];
  private mipHeights: number[] = [];

  public build(
    gl: WebGL2RenderingContext,
    depthTex: WebGLTexture,
    width: number,
    height: number,
    fullscreenVao: WebGLVertexArrayObject,
    copyProg: CompiledGlProgram,
    downsampleProg: CompiledGlProgram,
    hasFloatColorBuffer: boolean,
  ): boolean {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    this.ensureAllocated(gl, w, h, hasFloatColorBuffer);
    if (!this.texture || !this.scratchTexture || !this.scratchFbo) return false;

    const fbo0 = this.mipFramebuffers[0];
    if (!fbo0) return false;

    // Pass 0: Copy hardware DEPTH_COMPONENT24 into Hi-Z mip 0 (distinct textures -> zero feedback)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo0);
    gl.viewport(0, 0, this.mipWidths[0] ?? w, this.mipHeights[0] ?? h);
    gl.useProgram(copyProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_sourceDepth'), 0);
    gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_floatMode'), this.isFloat ? 1 : 0);
    gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_copyMode'), 0);
    gl.bindVertexArray(fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Passes 1..maxMip: Two-step zero-feedback downsample:
    //   (a) this.texture[mip - 1] -> scratchFbo
    //   (b) scratchTexture        -> mipFramebuffers[mip]
    const floatFlag = this.isFloat ? 1 : 0;
    for (let mip = 1; mip <= this.maxMip; mip++) {
      const fbo = this.mipFramebuffers[mip];
      const dstW = this.mipWidths[mip] ?? 1;
      const dstH = this.mipHeights[mip] ?? 1;
      const srcW = this.mipWidths[mip - 1] ?? 2;
      const srcH = this.mipHeights[mip - 1] ?? 2;
      if (!fbo) break;

      // Step A: Downsample mip - 1 of `this.texture` into isolated `scratchFbo` via explicit lod
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratchFbo);
      gl.viewport(0, 0, dstW, dstH);
      gl.useProgram(downsampleProg.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.uniform1i(getCachedUniformLocation(gl, downsampleProg, 'u_prevMip'), 0);
      gl.uniform1i(getCachedUniformLocation(gl, downsampleProg, 'u_srcMip'), mip - 1);
      gl.uniform1i(getCachedUniformLocation(gl, downsampleProg, 'u_floatMode'), floatFlag);
      gl.uniform2i(getCachedUniformLocation(gl, downsampleProg, 'u_srcSize'), srcW, srcH);
      gl.uniform2i(getCachedUniformLocation(gl, downsampleProg, 'u_dstSize'), dstW, dstH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // Step B: Unbind `this.texture` completely, then exact texelFetch copy `scratchTexture` -> mip
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, dstW, dstH);
      gl.useProgram(copyProg.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scratchTexture);
      gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_sourceDepth'), 0);
      gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_floatMode'), floatFlag);
      gl.uniform1i(getCachedUniformLocation(gl, copyProg, 'u_copyMode'), 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  public clearWithoutDelete(): void {
    this.texture = null;
    this.scratchTexture = null;
    this.scratchFbo = null;
    this.mipFramebuffers.length = 0;
    this.mipWidths.length = 0;
    this.mipHeights.length = 0;
    this.width = 0;
    this.height = 0;
    this.maxMip = 0;
    this.isFloat = false;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const fbo of this.mipFramebuffers) gl.deleteFramebuffer(fbo);
      if (this.scratchFbo) gl.deleteFramebuffer(this.scratchFbo);
      if (this.scratchTexture) gl.deleteTexture(this.scratchTexture);
      if (this.texture) gl.deleteTexture(this.texture);
    }
    this.clearWithoutDelete();
  }

  private ensureAllocated(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
    hasFloatColorBuffer: boolean,
  ): void {
    if (this.texture && this.width === width && this.height === height) return;
    this.dispose(gl);

    const tex = gl.createTexture();
    const scratchTex = gl.createTexture();
    const scratchFbo = gl.createFramebuffer();
    if (!tex || !scratchTex || !scratchFbo) {
      if (tex) gl.deleteTexture(tex);
      if (scratchTex) gl.deleteTexture(scratchTex);
      if (scratchFbo) gl.deleteFramebuffer(scratchFbo);
      return;
    }

    const minDim = Math.min(width, height);
    const maxMip = Math.max(1, Math.min(6, Math.floor(Math.log2(Math.max(2, minDim)))));
    let useFloat = hasFloatColorBuffer && Boolean(gl.R32F) && Boolean(gl.RED);

    const allocateAll = (asFloat: boolean): void => {
      const internalFmt = asFloat ? gl.R32F : gl.RGBA8;
      const fmt = asFloat ? gl.RED : gl.RGBA;
      const type = asFloat ? gl.FLOAT : gl.UNSIGNED_BYTE;

      gl.bindTexture(gl.TEXTURE_2D, tex);
      let mw = width;
      let mh = height;
      this.mipWidths.length = 0;
      this.mipHeights.length = 0;
      for (let mip = 0; mip <= maxMip; mip++) {
        this.mipWidths.push(mw);
        this.mipHeights.push(mh);
        gl.texImage2D(gl.TEXTURE_2D, mip, internalFmt, mw, mh, 0, fmt, type, null);
        mw = Math.max(1, mw >> 1);
        mh = Math.max(1, mh >> 1);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, maxMip);

      const sw = Math.max(1, width >> 1);
      const sh = Math.max(1, height >> 1);
      gl.bindTexture(gl.TEXTURE_2D, scratchTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, sw, sh, 0, fmt, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };

    allocateAll(useFloat);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratchFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scratchTex, 0);
    if (
      useFloat &&
      typeof gl.checkFramebufferStatus === 'function' &&
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
    ) {
      useFloat = false;
      allocateAll(false);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scratchTex, 0);
    }

    for (let mip = 0; mip <= maxMip; mip++) {
      const fbo = gl.createFramebuffer();
      if (!fbo) break;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, mip);
      this.mipFramebuffers.push(fbo);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.texture = tex;
    this.scratchTexture = scratchTex;
    this.scratchFbo = scratchFbo;
    this.width = width;
    this.height = height;
    this.maxMip = maxMip;
    this.isFloat = useFloat;
  }
}
