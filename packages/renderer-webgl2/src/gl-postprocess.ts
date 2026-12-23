import type { ViewportMetrics } from '@ure/core';
import type {
  FramebufferHandle,
  PostProcessConfig,
  PostProcessDistortionInput,
  PostProcessOverlayInput,
  PostProcessSsrInput,
  PostProcessTaaInput,
  PostProcessUnderwaterInput,
  PostProcessVolumetricInput,
} from '@ure/renderer-core';
import { GlBloomPass } from './gl-bloom-pass';
import { GlGtaoPipeline } from './gl-gtao-pipeline';
import { GlMotionBlurPass, executeGlMotionBlur } from './gl-motion-blur-pass';
import { ensureGlPostTarget } from './gl-post-target';
import type { GlBuiltInResources } from './gl-programs';
import { GlSsrPipeline } from './gl-ssr-pipeline';
import type { GlStateAndResources } from './gl-state';
import { GlTaaDofPipeline } from './gl-taa-pipeline';
import { type GlFramebufferRecord, destroyGlFramebuffer, resolveGlFramebuffer } from './gl-targets';
import { uploadUnderwaterUniforms } from './gl-underwater-uniforms';
import { uploadPostProcessUniforms } from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { GlVolumetricPipeline } from './gl-volumetric-pipeline';

/**
 * Multi-stage WebGL2 Post-Process Pipeline: Underwater -> Hi-Z Temporal SSR -> Distortion
 * -> Volumetric Fog/God Rays & Contact Shadows -> Half-Res HDR Bloom -> ACES -> FXAA 3.11.
 */
export class GlPostProcessPipeline {
  private readonly gtaoPipeline = new GlGtaoPipeline();
  private readonly ssrPipeline = new GlSsrPipeline();
  private readonly volumetricPipeline = new GlVolumetricPipeline();
  private readonly taaDofPipeline = new GlTaaDofPipeline();
  private readonly bloomPass = new GlBloomPass();
  private readonly motionBlurPass = new GlMotionBlurPass();
  /** Shared full-resolution HDR transient ping-pong pair reused across underwater & distortion resolve. */
  private hdrResolveA: GlFramebufferRecord | null = null;
  private hdrResolveB: GlFramebufferRecord | null = null;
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
    volumetric?: PostProcessVolumetricInput | null,
    taa?: PostProcessTaaInput | null,
    overlay?: PostProcessOverlayInput | null,
  ): void {
    if (!builtIn.fullscreenVao) return;
    const src = store.framebuffers.get(sourceTarget.id);
    if (src?.msaaFramebuffer) {
      resolveGlFramebuffer(gl, src);
    }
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
    let usedHdrA = false;

    // 0a. Optional Underwater Perspective Post-Pass (world caustics + Beer-Lambert fog + sun shafts)
    if (underwater && underwater.config.enabled && underwater.config.submersion > 0.001) {
      const uw = this.acquireHdrResolve(gl, 0, fullW, fullH, hasFloatColorBuffer);
      if (uw.colorTextures[0]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, uw.framebuffer);
        store.renderTargetSwitches++;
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
        usedHdrA = true;
      }
    }

    // 0a.5 Optional Half-Resolution Bilateral GTAO + Jimenez Multi-Bounce (before SSR, Fog, TAA & Bloom)
    const surfaceTex = src.colorTextures[1] ?? null;
    const gtaoCfg = volumetric?.environment.gtao ?? ssr?.environment.gtao ?? null;
    const gtaoCam = volumetric?.camera ?? ssr?.camera ?? taa?.unjitteredCamera ?? null;
    if (gtaoCfg && gtaoCfg.enabled && surfaceTex && src.depthTexture && gtaoCam) {
      const gtaoRes = this.gtaoPipeline.execute(
        gl,
        builtIn,
        sceneColorTex,
        surfaceTex,
        src.depthTexture,
        fullW,
        fullH,
        hasFloatColorBuffer,
        gtaoCfg,
        gtaoCam,
        taa && taa.config.enabled ? taa.frameIndex % 16 : 0,
      );
      sceneColorTex = gtaoRes.texture;
      store.renderTargetSwitches += gtaoRes.targetSwitches;
      store.activeProgramId = null;
      usedHdrA = false;
    }

    // 0b. Optional Hi-Z Temporal Screen-Space Reflections (before gravitational lensing so water reflections bend too!)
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
      store.renderTargetSwitches += 4;
      store.activeProgramId = null;
      usedHdrA = false;
    } else {
      this.ssrPipeline.resetHistory();
    }

    // 0c. Optional Screen-Space Gravitational Lensing / Black Hole Resolve (reuses hdrResolveA when free!)
    const distRec = distortion ? (store.framebuffers.get(distortion.target.id) ?? null) : null;
    if (distortion && distRec?.colorTextures[0]) {
      const resolved = this.acquireHdrResolve(
        gl,
        usedHdrA ? 1 : 0,
        fullW,
        fullH,
        hasFloatColorBuffer,
      );
      if (resolved.colorTextures[0]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, resolved.framebuffer);
        store.renderTargetSwitches++;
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

    // 0d. Optional Shadow-Coupled Volumetric Fog, God Rays & Screen-Space Contact Shadows (ADR-0020)
    if (
      volumetric &&
      src.depthTexture &&
      (volumetric.config.enabled || volumetric.contactShadowsEnabled)
    ) {
      const shadowTex = volumetric.shadowMap
        ? (store.shadowMaps.get(volumetric.shadowMap.id)?.depthTexture ?? null)
        : null;
      const volRes = this.volumetricPipeline.execute(
        gl,
        builtIn,
        sceneColorTex,
        surfaceTex,
        src.depthTexture,
        shadowTex,
        fullW,
        fullH,
        hasFloatColorBuffer,
        volumetric,
      );
      sceneColorTex = volRes.texture;
      store.renderTargetSwitches += volRes.targetSwitches;
      store.activeProgramId = null;
    }

    // 0e. Optional Temporal Anti-Aliasing (TAA: Halton jitter + depth motion vectors + YCoCg clip)
    const taaActive = Boolean(taa && taa.config.enabled && src.depthTexture);
    if (taaActive && taa && src.depthTexture) {
      const taaRes = this.taaDofPipeline.executeTaa(
        gl,
        builtIn,
        sceneColorTex,
        src.depthTexture,
        fullW,
        fullH,
        hasFloatColorBuffer,
        taa,
      );
      sceneColorTex = taaRes.texture;
      store.renderTargetSwitches += taaRes.targetSwitches;
      store.activeProgramId = null;
    } else {
      this.taaDofPipeline.resetHistory();
    }

    // 0f. Optional Optical Bokeh Depth of Field (linear HDR 12-tap Vogel disk before Bloom & ACES)
    const dofCam = taa?.unjitteredCamera ?? volumetric?.camera ?? ssr?.camera ?? null;
    if (config.dofEnabled && src.depthTexture && dofCam) {
      const dofRes = this.taaDofPipeline.executeDof(
        gl,
        builtIn,
        sceneColorTex,
        src.depthTexture,
        fullW,
        fullH,
        hasFloatColorBuffer,
        config,
        dofCam,
      );
      sceneColorTex = dofRes.texture;
      store.renderTargetSwitches += dofRes.targetSwitches;
      store.activeProgramId = null;
    }

    // 0g. Optional Depth-Reprojected Camera Motion Blur (linear HDR, ADR-0129)
    const motionRes = executeGlMotionBlur(
      gl,
      builtIn,
      this.motionBlurPass,
      sceneColorTex,
      src.depthTexture,
      fullW,
      fullH,
      hasFloatColorBuffer,
      config,
      taa,
    );
    if (motionRes) {
      sceneColorTex = motionRes.texture;
      store.renderTargetSwitches += motionRes.targetSwitches;
      store.activeProgramId = null;
    }

    // 1. Optional Half-Resolution Separable HDR Bloom (Extract -> H-Blur -> V-Blur)
    const bloomRes = this.bloomPass.execute(
      gl,
      builtIn,
      sceneColorTex,
      fullW,
      fullH,
      config,
      hasFloatColorBuffer,
    );
    const bloomTex = bloomRes.texture;
    store.renderTargetSwitches += bloomRes.targetSwitches;

    // 2. Composite Pass (CAS Sharpen + CA + Bloom + Exposure + Tone Mapping + Grading + Vignette + Grain)
    const runFxaa = config.fxaaEnabled && !taaActive;
    if (runFxaa) {
      this.ensureFxaaTarget(gl, fullW, fullH);
    }
    const compositeTarget = runFxaa ? this.fxaaTarget : null;

    const ovRec = overlay ? (store.framebuffers.get(overlay.target.id) ?? null) : null;
    if (ovRec?.msaaFramebuffer) resolveGlFramebuffer(gl, ovRec);
    const ovTex = ovRec?.colorTextures[0] ?? null;

    gl.bindFramebuffer(gl.FRAMEBUFFER, compositeTarget ? compositeTarget.framebuffer : null);
    store.renderTargetSwitches++;
    gl.viewport(0, 0, fullW, fullH);

    const compProg = builtIn.postProcessProgram;
    gl.useProgram(compProg.program);
    store.activeProgramId = compProg.id;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex ?? builtIn.fallbackWhiteTex.texture);
    const lutARec = config.lutTextureA ? (store.textures.get(config.lutTextureA.id) ?? null) : null;
    const lutBRec = config.lutTextureB ? (store.textures.get(config.lutTextureB.id) ?? null) : null;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, lutARec?.texture ?? builtIn.fallbackWhiteTex.texture);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, lutBRec?.texture ?? builtIn.fallbackWhiteTex.texture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, ovTex ?? builtIn.fallbackWhiteTex.texture);
    const sharpen =
      taaActive && taa && taa.config.debugView !== 'motion-vectors'
        ? taa.config.sharpenStrength
        : 0;
    uploadPostProcessUniforms(
      gl,
      compProg,
      config,
      bloomTex !== null,
      fullW,
      fullH,
      sharpen,
      lutARec !== null,
      lutBRec !== null,
      overlay ?? null,
      ovTex !== null,
    );

    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Unbind textures before next pass to avoid FBO feedback loop
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // 3. Optional FXAA 3.11 Edge Antialiasing Pass (LDR sRGB compositeTarget -> default backbuffer)
    if (runFxaa && compositeTarget?.colorTextures[0]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      store.renderTargetSwitches++;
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
    this.gtaoPipeline.clearWithoutDelete();
    this.ssrPipeline.clearWithoutDelete();
    this.volumetricPipeline.clearWithoutDelete();
    this.taaDofPipeline.clearWithoutDelete();
    this.bloomPass.clearWithoutDelete();
    this.motionBlurPass.clearWithoutDelete();
    this.hdrResolveA = null;
    this.hdrResolveB = null;
    this.fxaaTarget = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.gtaoPipeline.dispose(gl);
    this.ssrPipeline.dispose(gl);
    this.volumetricPipeline.dispose(gl);
    this.taaDofPipeline.dispose(gl);
    this.bloomPass.dispose(gl);
    this.motionBlurPass.dispose(gl);
    if (gl) {
      if (this.hdrResolveA) destroyGlFramebuffer(gl, this.hdrResolveA);
      if (this.hdrResolveB) destroyGlFramebuffer(gl, this.hdrResolveB);
      if (this.fxaaTarget) destroyGlFramebuffer(gl, this.fxaaTarget);
    }
    this.clearWithoutDelete();
  }

  private acquireHdrResolve(
    gl: WebGL2RenderingContext,
    slot: 0 | 1,
    w: number,
    h: number,
    useHdr: boolean,
  ): GlFramebufferRecord {
    if (slot === 0) {
      this.hdrResolveA = ensureGlPostTarget(gl, this.hdrResolveA, '__ure_hdr_a__', w, h, useHdr);
      return this.hdrResolveA;
    }
    this.hdrResolveB = ensureGlPostTarget(gl, this.hdrResolveB, '__ure_hdr_b__', w, h, useHdr);
    return this.hdrResolveB;
  }

  private ensureFxaaTarget(gl: WebGL2RenderingContext, w: number, h: number): void {
    this.fxaaTarget = ensureGlPostTarget(gl, this.fxaaTarget, '__ure_fxaa_ldr__', w, h, false);
  }
}
