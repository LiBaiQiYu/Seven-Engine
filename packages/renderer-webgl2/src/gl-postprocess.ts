import type { ViewportMetrics } from '@ure/core';
import type { FramebufferHandle, PostProcessConfig } from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import type { GlStateAndResources } from './gl-state';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { uploadPostProcessUniforms } from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';

/**
 * Multi-stage WebGL2 Post-Process Pipeline supporting half-res separable HDR Bloom,
 * ACES/Reinhard Tone Mapping, Color Grading, Vignette, and FXAA 3.11 antialiasing (ADR-0009).
 */
export class GlPostProcessPipeline {
  private bloomPing: GlFramebufferRecord | null = null;
  private bloomPong: GlFramebufferRecord | null = null;
  private fxaaTarget: GlFramebufferRecord | null = null;

  public execute(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    builtIn: GlBuiltInResources,
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
    hasFloatColorBuffer: boolean,
  ): void {
    if (!builtIn.fullscreenVao) return;
    const src = store.framebuffers.get(sourceTarget.id);
    const sceneColorTex = src?.colorTextures[0];
    if (!sceneColorTex) return;

    const fullW = Math.max(1, viewport.physicalWidth);
    const fullH = Math.max(1, viewport.physicalHeight);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    store.activePipelineState = null;

    // 1. Optional Half-Resolution Separable HDR Bloom (Extract -> H-Blur -> V-Blur)
    let bloomTex: WebGLTexture | null = null;
    if (config.bloomEnabled && config.bloomIntensity > 1e-4) {
      const halfW = Math.max(2, Math.floor(fullW * 0.5));
      const halfH = Math.max(2, Math.floor(fullH * 0.5));
      this.ensureBloomTargets(gl, halfW, halfH, hasFloatColorBuffer);

      const ping = this.bloomPing;
      const pong = this.bloomPong;
      if (ping && pong && ping.colorTextures[0] && pong.colorTextures[0]) {
        // 1a. Bright-pass extract -> bloomPing
        gl.bindFramebuffer(gl.FRAMEBUFFER, ping.framebuffer);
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

        // 1b. Horizontal Gaussian blur: bloomPing -> bloomPong
        const radius = Math.max(0.5, config.bloomRadius);
        gl.bindFramebuffer(gl.FRAMEBUFFER, pong.framebuffer);
        gl.useProgram(builtIn.bloomBlurProgram.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, ping.colorTextures[0]);
        gl.uniform1i(getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_sourceTex'), 0);
        gl.uniform2f(
          getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_direction'),
          radius / halfW,
          0,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // 1c. Vertical Gaussian blur: bloomPong -> bloomPing
        gl.bindFramebuffer(gl.FRAMEBUFFER, ping.framebuffer);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, pong.colorTextures[0]);
        gl.uniform2f(
          getCachedUniformLocation(gl, builtIn.bloomBlurProgram, 'u_direction'),
          0,
          radius / halfH,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        bloomTex = ping.colorTextures[0];
      }
    }

    // 2. Composite Pass (Bloom + Exposure + Tone Mapping + Color Grading + Vignette + Gamma)
    const runFxaa = config.fxaaEnabled;
    if (runFxaa) {
      this.ensureFxaaTarget(gl, fullW, fullH);
    }
    const compositeTarget = runFxaa ? this.fxaaTarget : null;

    gl.bindFramebuffer(gl.FRAMEBUFFER, compositeTarget ? compositeTarget.framebuffer : null);
    gl.viewport(0, 0, fullW, fullH);

    const compProg = builtIn.postProcessProgram;
    gl.useProgram(compProg.program);
    store.activeProgramId = compProg.id;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex ?? builtIn.fallbackWhiteTex.texture);
    uploadPostProcessUniforms(gl, compProg, config, bloomTex !== null);

    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Unbind textures before next pass to avoid FBO feedback loop
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // 3. Optional FXAA 3.11 Edge Antialiasing Pass (LDR sRGB compositeTarget -> default backbuffer)
    if (runFxaa && compositeTarget?.colorTextures[0]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, fullW, fullH);
      const fxaaProg = builtIn.fxaaProgram;
      gl.useProgram(fxaaProg.program);
      store.activeProgramId = fxaaProg.id;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, compositeTarget.colorTextures[0]);
      gl.uniform1i(getCachedUniformLocation(gl, fxaaProg, 'u_sourceTex'), 0);
      gl.uniform2f(getCachedUniformLocation(gl, fxaaProg, 'u_texelSize'), 1 / fullW, 1 / fullH);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    gl.bindVertexArray(null);
    store.boundFramebufferId = null;
  }

  public clearWithoutDelete(): void {
    this.bloomPing = null;
    this.bloomPong = null;
    this.fxaaTarget = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.bloomPing) destroyGlFramebuffer(gl, this.bloomPing);
      if (this.bloomPong) destroyGlFramebuffer(gl, this.bloomPong);
      if (this.fxaaTarget) destroyGlFramebuffer(gl, this.fxaaTarget);
    }
    this.clearWithoutDelete();
  }

  private ensureBloomTargets(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
    useHdr: boolean,
  ): void {
    if (
      this.bloomPing &&
      this.bloomPong &&
      this.bloomPing.width === width &&
      this.bloomPing.height === height
    ) {
      return;
    }
    if (this.bloomPing) destroyGlFramebuffer(gl, this.bloomPing);
    if (this.bloomPong) destroyGlFramebuffer(gl, this.bloomPong);
    this.bloomPing = createGlFramebuffer(
      gl,
      { id: '__ure_bloom_ping__', width, height, colorAttachments: 1, depthAttachment: false },
      useHdr,
    );
    this.bloomPong = createGlFramebuffer(
      gl,
      { id: '__ure_bloom_pong__', width, height, colorAttachments: 1, depthAttachment: false },
      useHdr,
    );
  }

  private ensureFxaaTarget(gl: WebGL2RenderingContext, width: number, height: number): void {
    if (this.fxaaTarget && this.fxaaTarget.width === width && this.fxaaTarget.height === height) {
      return;
    }
    if (this.fxaaTarget) destroyGlFramebuffer(gl, this.fxaaTarget);
    this.fxaaTarget = createGlFramebuffer(
      gl,
      { id: '__ure_fxaa_ldr__', width, height, colorAttachments: 1, depthAttachment: false },
      false,
    );
  }
}
