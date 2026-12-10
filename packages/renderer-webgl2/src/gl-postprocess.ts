import type { ViewportMetrics } from '@ure/core';
import type {
  FramebufferHandle,
  PostProcessConfig,
  PostProcessDistortionInput,
  PostProcessSsrInput,
  PostProcessUnderwaterInput,
} from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { GlSsrPipeline } from './gl-ssr-pipeline';
import type { GlStateAndResources } from './gl-state';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { uploadUnderwaterUniforms } from './gl-underwater-uniforms';
import { uploadPostProcessUniforms } from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';

/**
 * Multi-stage WebGL2 Post-Process Pipeline: Underwater -> Distortion -> Hi-Z Temporal SSR
 * -> Half-Res Separable HDR Bloom -> ACES Tone Mapping -> FXAA 3.11.
 */
export class GlPostProcessPipeline {
  private readonly ssrPipeline = new GlSsrPipeline();
  private underwaterTarget: GlFramebufferRecord | null = null;
  private distortionResolveTarget: GlFramebufferRecord | null = null;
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
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    ssr?: PostProcessSsrInput | null,
  ): void {
    if (!builtIn.fullscreenVao) return;
    const src = store.framebuffers.get(sourceTarget.id);
    const rawSceneColorTex = src?.colorTextures[0];
    if (!rawSceneColorTex) return;

    const fullW = Math.max(1, viewport.physicalWidth);
    const fullH = Math.max(1, viewport.physicalHeight);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    store.activePipelineState = null;

    let sceneColorTex: WebGLTexture = rawSceneColorTex;

    // 0a. Optional Underwater Perspective Post-Pass (world caustics + Beer-Lambert fog + sun shafts)
    if (underwater && underwater.config.enabled && underwater.config.submersion > 0.001) {
      this.ensureUnderwaterTarget(gl, fullW, fullH, hasFloatColorBuffer);
      const uw = this.underwaterTarget;
      if (uw?.colorTextures[0]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, uw.framebuffer);
        gl.viewport(0, 0, fullW, fullH);
        const uwProg = builtIn.underwaterProgram;
        gl.useProgram(uwProg.program);
        store.activeProgramId = uwProg.id;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
        gl.uniform1i(getCachedUniformLocation(gl, uwProg, 'u_sceneColor'), 0);
        const depthTex = src.depthTexture ?? null;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, depthTex ?? builtIn.fallbackWhiteTex.texture);
        gl.uniform1i(getCachedUniformLocation(gl, uwProg, 'u_sceneDepth'), 1);
        uploadUnderwaterUniforms(gl, uwProg, underwater, depthTex !== null);
        gl.bindVertexArray(builtIn.fullscreenVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        sceneColorTex = uw.colorTextures[0];
      }
    }

    // 0b. Optional Hi-Z Temporal Screen-Space Reflections (before gravitational lensing so water reflections bend too!)
    const surfaceTex = src.colorTextures[1] ?? null;
    if (ssr && ssr.config.enabled && surfaceTex && src.depthTexture) {
      sceneColorTex = this.ssrPipeline.execute(
        gl,
        builtIn,
        sceneColorTex,
        surfaceTex,
        src.depthTexture,
        fullW,
        fullH,
        hasFloatColorBuffer,
        ssr,
      );
      store.activeProgramId = null;
    } else {
      this.ssrPipeline.resetHistory();
    }

    // 0c. Optional Screen-Space Gravitational Lensing / Black Hole Resolve (feeds HDR Photon Ring & Disk into Bloom!)
    const distRec = distortion ? (store.framebuffers.get(distortion.target.id) ?? null) : null;
    if (distortion && distRec?.colorTextures[0]) {
      this.ensureDistortionResolveTarget(gl, fullW, fullH, hasFloatColorBuffer);
      const resolved = this.distortionResolveTarget;
      if (resolved?.colorTextures[0]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, resolved.framebuffer);
        gl.viewport(0, 0, fullW, fullH);
        const dProg = builtIn.distortionResolveProgram;
        gl.useProgram(dProg.program);
        store.activeProgramId = dProg.id;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
        gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_sceneColor'), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, distRec.colorTextures[0]);
        gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_distortionMap'), 1);
        const emTex = distRec.colorTextures[1] ?? null;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, emTex ?? builtIn.fallbackWhiteTex.texture);
        gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_distortionEmission'), 2);
        gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_hasEmissionMap'), emTex ? 1 : 0);
        gl.uniform3f(
          getCachedUniformLocation(gl, dProg, 'u_ringColor'),
          distortion.ringColor.r,
          distortion.ringColor.g,
          distortion.ringColor.b,
        );
        gl.uniform1f(
          getCachedUniformLocation(gl, dProg, 'u_ringIntensity'),
          distortion.ringIntensity,
        );
        gl.uniform1f(getCachedUniformLocation(gl, dProg, 'u_chromatic'), distortion.chromatic);
        gl.uniform1i(
          getCachedUniformLocation(gl, dProg, 'u_floatTarget'),
          hasFloatColorBuffer ? 1 : 0,
        );
        gl.bindVertexArray(builtIn.fullscreenVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        sceneColorTex = resolved.colorTextures[0];
      }
    }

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
    this.ssrPipeline.clearWithoutDelete();
    this.underwaterTarget = null;
    this.distortionResolveTarget = null;
    this.bloomPing = null;
    this.bloomPong = null;
    this.fxaaTarget = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.ssrPipeline.dispose(gl);
    if (gl) {
      if (this.underwaterTarget) destroyGlFramebuffer(gl, this.underwaterTarget);
      if (this.distortionResolveTarget) destroyGlFramebuffer(gl, this.distortionResolveTarget);
      if (this.bloomPing) destroyGlFramebuffer(gl, this.bloomPing);
      if (this.bloomPong) destroyGlFramebuffer(gl, this.bloomPong);
      if (this.fxaaTarget) destroyGlFramebuffer(gl, this.fxaaTarget);
    }
    this.clearWithoutDelete();
  }

  private ensureTarget(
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

  private ensureUnderwaterTarget(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    useHdr: boolean,
  ): void {
    this.underwaterTarget = this.ensureTarget(
      gl,
      this.underwaterTarget,
      '__ure_underwater_resolve__',
      w,
      h,
      useHdr,
    );
  }

  private ensureDistortionResolveTarget(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    useHdr: boolean,
  ): void {
    this.distortionResolveTarget = this.ensureTarget(
      gl,
      this.distortionResolveTarget,
      '__ure_distortion_resolve__',
      w,
      h,
      useHdr,
    );
  }

  private ensureBloomTargets(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    useHdr: boolean,
  ): void {
    this.bloomPing = this.ensureTarget(gl, this.bloomPing, '__ure_bloom_ping__', w, h, useHdr);
    this.bloomPong = this.ensureTarget(gl, this.bloomPong, '__ure_bloom_pong__', w, h, useHdr);
  }

  private ensureFxaaTarget(gl: WebGL2RenderingContext, w: number, h: number): void {
    this.fxaaTarget = this.ensureTarget(gl, this.fxaaTarget, '__ure_fxaa_ldr__', w, h, false);
  }
}
