import type { GlStateAndResources } from './gl-state';
import type { GlFramebufferRecord } from './gl-targets';
import { type CompiledGlProgram, compileGlProgram, getCachedUniformLocation } from './gl-utils';

const HALF_RES_COMPOSITE_VS = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos = gl_VertexID == 0 ? vec2(-1.0, -1.0) : (gl_VertexID == 1 ? vec2(3.0, -1.0) : vec2(-1.0, 3.0));
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const HALF_RES_COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_halfTex;
out vec4 outColor;
void main() {
  outColor = texture(u_halfTex, v_uv);
}
`;

/**
 * WebGL2 1/2-resolution offscreen particle helper (ADR-0097).
 * Blits depth from the active non-MSAA scene framebuffer into a persistent half-res FBO,
 * invokes the caller's instanced particle draw at 1/4 pixel area, and linearly composites
 * the result back onto the active framebuffer.
 */
export class GlHalfResParticles {
  private fbo: WebGLFramebuffer | null = null;
  private colorTex: WebGLTexture | null = null;
  private depthRb: WebGLRenderbuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private compositeProg: CompiledGlProgram | null = null;
  private width = 0;
  private height = 0;
  private useFloat = false;

  public execute(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prevFbo: GlFramebufferRecord,
    isAdditive: boolean,
    drawIntoHalfRes: (halfWidth: number, halfHeight: number) => void,
  ): boolean {
    if (
      typeof gl.blitFramebuffer !== 'function' ||
      typeof gl.createFramebuffer !== 'function' ||
      prevFbo.width < 4 ||
      prevFbo.height < 4
    ) {
      return false;
    }

    const halfW = Math.max(2, prevFbo.width >> 1);
    const halfH = Math.max(2, prevFbo.height >> 1);
    if (!this.ensureResources(gl, halfW, halfH)) return false;
    if (!this.fbo || !this.colorTex || !this.vao || !this.compositeProg) return false;

    // 1. Hardware nearest depth downsample from scene FBO into half-res FBO
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevFbo.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo);
    gl.blitFramebuffer(
      0,
      0,
      prevFbo.width,
      prevFbo.height,
      0,
      0,
      halfW,
      halfH,
      gl.DEPTH_BUFFER_BIT,
      gl.NEAREST,
    );

    // 2. Render particles into half-res color buffer (75% less pixel fill)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, halfW, halfH);
    if (isAdditive) {
      gl.clearColor(0, 0, 0, 0);
    } else {
      gl.clearColor(0, 0, 0, 1);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawIntoHalfRes(halfW, halfH);

    // 3. Restore scene FBO and linearly composite half-res result back onto full-res target
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo.framebuffer);
    gl.viewport(0, 0, prevFbo.width, prevFbo.height);
    store.setColorOnlyDrawBuffer(gl, true);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    if (isAdditive) {
      gl.blendFunc(gl.ONE, gl.ONE);
    } else {
      gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
    }

    if (store.activeProgramId !== this.compositeProg.id) {
      gl.useProgram(this.compositeProg.program);
      store.activeProgramId = this.compositeProg.id;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(getCachedUniformLocation(gl, this.compositeProg, 'u_halfTex'), 0);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    store.setColorOnlyDrawBuffer(gl, false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    store.activePipelineState = null;
    return true;
  }

  private ensureResources(gl: WebGL2RenderingContext, w: number, h: number): boolean {
    if (!this.compositeProg) {
      try {
        this.compositeProg = compileGlProgram(
          gl,
          'halfres-particle-composite',
          HALF_RES_COMPOSITE_VS,
          HALF_RES_COMPOSITE_FS,
        );
      } catch {
        return false;
      }
    }
    if (!this.vao) {
      this.vao = gl.createVertexArray();
      if (!this.vao) return false;
    }
    if (this.fbo && this.colorTex && this.width === w && this.height === h) return true;

    this.releaseTargets(gl);
    const fbo = gl.createFramebuffer();
    const tex = gl.createTexture();
    const rb = gl.createRenderbuffer();
    if (!fbo || !tex || !rb) {
      if (fbo) gl.deleteFramebuffer(fbo);
      if (tex) gl.deleteTexture(tex);
      if (rb) gl.deleteRenderbuffer(rb);
      return false;
    }

    const canFloat =
      typeof gl.getExtension === 'function' && gl.getExtension('EXT_color_buffer_float') !== null;
    this.useFloat = canFloat;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      this.useFloat ? gl.RGBA16F : gl.RGBA8,
      w,
      h,
      0,
      gl.RGBA,
      this.useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    const status =
      typeof gl.checkFramebufferStatus === 'function'
        ? gl.checkFramebufferStatus(gl.FRAMEBUFFER)
        : gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(rb);
      return false;
    }

    this.fbo = fbo;
    this.colorTex = tex;
    this.depthRb = rb;
    this.width = w;
    this.height = h;
    return true;
  }

  private releaseTargets(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.fbo) gl.deleteFramebuffer(this.fbo);
      if (this.colorTex) gl.deleteTexture(this.colorTex);
      if (this.depthRb) gl.deleteRenderbuffer(this.depthRb);
    }
    this.fbo = null;
    this.colorTex = null;
    this.depthRb = null;
    this.width = 0;
    this.height = 0;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.releaseTargets(gl);
    if (gl) {
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.compositeProg) gl.deleteProgram(this.compositeProg.program);
    }
    this.vao = null;
    this.compositeProg = null;
  }
}
