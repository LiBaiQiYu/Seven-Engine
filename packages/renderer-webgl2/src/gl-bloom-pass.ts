import type { PostProcessConfig } from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { getCachedUniformLocation } from './gl-utils';

/**
 * Half-Resolution Separable HDR Bloom helper (Bright-Pass Extract -> H-Blur -> V-Blur).
 */
export class GlBloomPass {
  private ping: GlFramebufferRecord | null = null;
  private pong: GlFramebufferRecord | null = null;

  public execute(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    fullW: number,
    fullH: number,
    config: PostProcessConfig,
    hasFloatColorBuffer: boolean,
  ): { readonly texture: WebGLTexture | null; readonly targetSwitches: number } {
    if (!builtIn.fullscreenVao || !config.bloomEnabled || config.bloomIntensity <= 1e-4) {
      return { texture: null, targetSwitches: 0 };
    }
    const halfW = Math.max(2, Math.floor(fullW * 0.5));
    const halfH = Math.max(2, Math.floor(fullH * 0.5));
    this.ensureTargets(gl, halfW, halfH, hasFloatColorBuffer);
    if (!this.ping?.colorTextures[0] || !this.pong?.colorTextures[0]) {
      return { texture: null, targetSwitches: 0 };
    }

    // 1. Bright-pass extract -> ping
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping.framebuffer);
    gl.viewport(0, 0, halfW, halfH);
    gl.useProgram(builtIn.bloomExtractProgram.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, builtIn.bloomExtractProgram, 'u_sceneColor'), 0);
    gl.uniform1f(
      getCachedUniformLocation(gl, builtIn.bloomExtractProgram, 'u_bloomThreshold'),
      config.bloomThreshold,
    );
    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Horizontal Gaussian blur: ping -> pong
    const radius = Math.max(0.5, config.bloomRadius);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pong.framebuffer);
    gl.useProgram(builtIn.bloomBlurProgram.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.ping.colorTextures[0]);
    gl.uniform1i(getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_sourceTex'), 0);
    gl.uniform2f(
      getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_direction'),
      radius / halfW,
      0,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Vertical Gaussian blur: pong -> ping
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping.framebuffer);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.pong.colorTextures[0]);
    gl.uniform2f(
      getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_direction'),
      0,
      radius / halfH,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture: this.ping.colorTextures[0], targetSwitches: 3 };
  }

  public clearWithoutDelete(): void {
    this.ping = null;
    this.pong = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.ping) destroyGlFramebuffer(gl, this.ping);
      if (this.pong) destroyGlFramebuffer(gl, this.pong);
    }
    this.clearWithoutDelete();
  }

  private ensureTargets(gl: WebGL2RenderingContext, w: number, h: number, useHdr: boolean): void {
    if (this.ping && this.ping.width === w && this.ping.height === h) return;
    if (this.ping) destroyGlFramebuffer(gl, this.ping);
    if (this.pong) destroyGlFramebuffer(gl, this.pong);
    this.ping = createGlFramebuffer(
      gl,
      {
        id: '__ure_bloom_ping__',
        width: w,
        height: h,
        colorAttachments: 1,
        depthAttachment: false,
      },
      useHdr,
    );
    this.pong = createGlFramebuffer(
      gl,
      {
        id: '__ure_bloom_pong__',
        width: w,
        height: h,
        colorAttachments: 1,
        depthAttachment: false,
      },
      useHdr,
    );
  }
}
