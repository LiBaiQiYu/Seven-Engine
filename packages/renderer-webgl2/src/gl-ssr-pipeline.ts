import type { PostProcessSsrInput, SsrDebugView } from '@ure/renderer-core';
import { GlHiZPyramid } from './gl-hiz-pyramid';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { getCachedUniformLocation } from './gl-utils';

const sInvViewProj = new Float32Array(16);

function debugViewToInt(view: SsrDebugView): number {
  if (view === 'ssr-only') return 1;
  if (view === 'hiz-depth') return 2;
  if (view === 'normals-roughness') return 3;
  return 0;
}

/**
 * Full WebGL2 Hi-Z Temporal Screen-Space Reflections Pipeline (ADR-0018):
 * 1. Conservative Hi-Z Min-Depth Pyramid (`GlHiZPyramid`)
 * 2. Hi-Z Ray-Marching Trace + Binary Refinement + Screen-Edge Fade
 * 3. Roughness-Controlled Normal/Depth-Aware Separable Bilateral Blur (`H -> V`)
 * 4. History-Frame Temporal Reprojection + 3x3 AABB Variance Clamping
 * 5. Physical Schlick-Roughness Fresnel HDR Composite (feeding into Bloom + ACES + FXAA)
 */
export class GlSsrPipeline {
  private readonly hiZ = new GlHiZPyramid();
  private ssrRawTarget: GlFramebufferRecord | null = null;
  private ssrBlurTarget: GlFramebufferRecord | null = null;
  private ssrHistoryA: GlFramebufferRecord | null = null;
  private ssrHistoryB: GlFramebufferRecord | null = null;
  private ssrCompositeTarget: GlFramebufferRecord | null = null;

  private readonly prevViewProjection = new Float32Array(16);
  private hasHistory = false;
  private previousHiZ = false;
  private historyWriteB = false;
  private frameIndex = 0;

  public execute(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneSurfaceTex: WebGLTexture,
    sceneDepthTex: WebGLTexture,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    input: PostProcessSsrInput,
  ): WebGLTexture {
    if (!builtIn.fullscreenVao) return sceneColorTex;
    const { config, camera } = input;
    const traceW = config.halfResolution ? Math.max(2, fullW >> 1) : fullW;
    const traceH = config.halfResolution ? Math.max(2, fullH >> 1) : fullH;

    this.ensureTargets(gl, fullW, fullH, traceW, traceH, hasFloatColorBuffer);
    if (
      !this.ssrRawTarget?.colorTextures[0] ||
      !this.ssrBlurTarget?.colorTextures[0] ||
      !this.ssrHistoryA?.colorTextures[0] ||
      !this.ssrHistoryB?.colorTextures[0] ||
      !this.ssrCompositeTarget?.colorTextures[0]
    ) {
      return sceneColorTex;
    }

    // 1. Build Conservative Hi-Z Min-Depth Pyramid
    const hiZBuilt = this.hiZ.build(
      gl,
      sceneDepthTex,
      fullW,
      fullH,
      builtIn.fullscreenVao,
      builtIn.hiZCopyProgram,
      builtIn.hiZDownsampleProgram,
      hasFloatColorBuffer,
    );
    // ADR-0043: only accumulate frames traced with the same depth traversal.
    const useHiZ = config.hiZEnabled && hiZBuilt;
    if (this.previousHiZ !== useHiZ) this.resetHistory();
    this.previousHiZ = useHiZ;
    const hiZTex = hiZBuilt && this.hiZ.texture ? this.hiZ.texture : sceneDepthTex;

    invertColumnMajorMat4(camera.viewProjectionMatrix.elements, sInvViewProj);
    const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;

    // 2. Hi-Z Accelerated Screen-Space Ray Marching Trace
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ssrRawTarget.framebuffer);
    gl.viewport(0, 0, traceW, traceH);
    const traceProg = builtIn.ssrTraceProgram;
    gl.useProgram(traceProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneSurfaceTex);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_sceneSurface'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_sceneDepth'), 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, hiZTex);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_hiZDepth'), 3);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, traceProg, 'u_viewMatrix'),
      false,
      camera.viewMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, traceProg, 'u_projectionMatrix'),
      false,
      camera.projectionMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, traceProg, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniform2f(
      getCachedUniformLocation(gl, traceProg, 'u_cameraNearFar'),
      camera.near,
      camera.far,
    );
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_isOrtho'), isOrtho);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_hiZEnabled'), useHiZ ? 1 : 0);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_hiZMaxMip'), this.hiZ.maxMip);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_hiZIsFloat'), this.hiZ.isFloat ? 1 : 0);
    gl.uniform1i(getCachedUniformLocation(gl, traceProg, 'u_maxSteps'), config.maxSteps);
    gl.uniform1f(getCachedUniformLocation(gl, traceProg, 'u_maxDistance'), config.maxDistance);
    gl.uniform1f(getCachedUniformLocation(gl, traceProg, 'u_thickness'), config.thickness);
    gl.uniform1f(getCachedUniformLocation(gl, traceProg, 'u_maxRoughness'), config.maxRoughness);
    gl.uniform1f(getCachedUniformLocation(gl, traceProg, 'u_edgeFade'), config.edgeFade);
    const jitterIdx = this.frameIndex % 16;
    gl.uniform2f(
      getCachedUniformLocation(gl, traceProg, 'u_jitterOffset'),
      ((jitterIdx * 5.588238) % 16) * 2.0,
      ((jitterIdx * 9.173124) % 16) * 2.0,
    );
    gl.uniform2i(getCachedUniformLocation(gl, traceProg, 'u_traceSize'), traceW, traceH);
    gl.uniform2f(getCachedUniformLocation(gl, traceProg, 'u_hiZBaseSize'), fullW, fullH);

    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 4);

    // 3. Roughness-Controlled Normal/Depth-Aware Bilateral Blur (H -> V)
    const blurProg = builtIn.ssrBlurProgram;
    gl.useProgram(blurProg.program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneSurfaceTex);
    gl.uniform1i(getCachedUniformLocation(gl, blurProg, 'u_sceneSurface'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, blurProg, 'u_sceneDepth'), 2);
    gl.uniform1f(getCachedUniformLocation(gl, blurProg, 'u_blurRadius'), config.blurRadius);
    gl.uniform2f(
      getCachedUniformLocation(gl, blurProg, 'u_cameraNearFar'),
      camera.near,
      camera.far,
    );
    gl.uniform1i(getCachedUniformLocation(gl, blurProg, 'u_isOrtho'), isOrtho);

    // 3a. Horizontal bilateral blur: ssrRaw -> ssrBlur
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ssrBlurTarget.framebuffer);
    gl.viewport(0, 0, traceW, traceH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.ssrRawTarget.colorTextures[0]);
    gl.uniform1i(getCachedUniformLocation(gl, blurProg, 'u_ssrTex'), 0);
    gl.uniform2f(getCachedUniformLocation(gl, blurProg, 'u_texelDirection'), 1 / traceW, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3b. Vertical bilateral blur: ssrBlur -> ssrRaw
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ssrRawTarget.framebuffer);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.ssrBlurTarget.colorTextures[0]);
    gl.uniform2f(getCachedUniformLocation(gl, blurProg, 'u_texelDirection'), 0, 1 / traceH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 3);

    // 4. History-Frame Temporal Reprojection & 3x3 AABB Variance Clamping
    const readHist = this.historyWriteB ? this.ssrHistoryA : this.ssrHistoryB;
    const writeHist = this.historyWriteB ? this.ssrHistoryB : this.ssrHistoryA;
    gl.bindFramebuffer(gl.FRAMEBUFFER, writeHist.framebuffer);
    gl.viewport(0, 0, traceW, traceH);
    const tempProg = builtIn.ssrTemporalProgram;
    gl.useProgram(tempProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.ssrRawTarget.colorTextures[0]);
    gl.uniform1i(getCachedUniformLocation(gl, tempProg, 'u_ssrCurrent'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, readHist.colorTextures[0] ?? builtIn.fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, tempProg, 'u_ssrHistory'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, tempProg, 'u_sceneDepth'), 2);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, tempProg, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, tempProg, 'u_prevViewProjection'),
      false,
      this.prevViewProjection,
    );
    gl.uniform2f(getCachedUniformLocation(gl, tempProg, 'u_texelSize'), 1 / traceW, 1 / traceH);
    gl.uniform1f(getCachedUniformLocation(gl, tempProg, 'u_temporalBlend'), config.temporalBlend);
    gl.uniform1i(getCachedUniformLocation(gl, tempProg, 'u_hasHistory'), this.hasHistory ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 3);

    // 5. Physical Schlick-Roughness Fresnel HDR Composite (feeds into Bloom -> ACES -> FXAA)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ssrCompositeTarget.framebuffer);
    gl.viewport(0, 0, fullW, fullH);
    const compProg = builtIn.ssrCompositeProgram;
    gl.useProgram(compProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneSurfaceTex);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_sceneSurface'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_sceneDepth'), 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, writeHist.colorTextures[0] ?? builtIn.fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_ssrResolved'), 3);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, hiZTex);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_hiZDepth'), 4);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, compProg, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, compProg, 'u_cameraPos'),
      camera.worldPosition.x,
      camera.worldPosition.y,
      camera.worldPosition.z,
    );
    gl.uniform2f(
      getCachedUniformLocation(gl, compProg, 'u_cameraNearFar'),
      camera.near,
      camera.far,
    );
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_isOrtho'), isOrtho);
    gl.uniform1i(getCachedUniformLocation(gl, compProg, 'u_hiZIsFloat'), this.hiZ.isFloat ? 1 : 0);
    gl.uniform1f(getCachedUniformLocation(gl, compProg, 'u_intensity'), config.intensity);
    gl.uniform1i(
      getCachedUniformLocation(gl, compProg, 'u_debugView'),
      debugViewToInt(config.debugView),
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 5);

    this.prevViewProjection.set(camera.viewProjectionMatrix.elements);
    this.hasHistory = config.debugView === 'final' || config.debugView === 'ssr-only';
    this.historyWriteB = !this.historyWriteB;
    this.frameIndex++;
    return this.ssrCompositeTarget.colorTextures[0];
  }

  public resetHistory(): void {
    this.hasHistory = false;
  }

  public clearWithoutDelete(): void {
    this.hiZ.clearWithoutDelete();
    this.ssrRawTarget = null;
    this.ssrBlurTarget = null;
    this.ssrHistoryA = null;
    this.ssrHistoryB = null;
    this.ssrCompositeTarget = null;
    this.hasHistory = false;
    this.historyWriteB = false;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.hiZ.dispose(gl);
    if (gl) {
      if (this.ssrRawTarget) destroyGlFramebuffer(gl, this.ssrRawTarget);
      if (this.ssrBlurTarget) destroyGlFramebuffer(gl, this.ssrBlurTarget);
      if (this.ssrHistoryA) destroyGlFramebuffer(gl, this.ssrHistoryA);
      if (this.ssrHistoryB) destroyGlFramebuffer(gl, this.ssrHistoryB);
      if (this.ssrCompositeTarget) destroyGlFramebuffer(gl, this.ssrCompositeTarget);
    }
    this.clearWithoutDelete();
  }

  private unbindUnits(gl: WebGL2RenderingContext, count: number): void {
    for (let u = count - 1; u >= 0; u--) {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  private ensureTargets(
    gl: WebGL2RenderingContext,
    fullW: number,
    fullH: number,
    traceW: number,
    traceH: number,
    useHdr: boolean,
  ): void {
    if (
      !this.ssrRawTarget ||
      this.ssrRawTarget.width !== traceW ||
      this.ssrRawTarget.height !== traceH
    ) {
      if (this.ssrRawTarget) destroyGlFramebuffer(gl, this.ssrRawTarget);
      if (this.ssrBlurTarget) destroyGlFramebuffer(gl, this.ssrBlurTarget);
      if (this.ssrHistoryA) destroyGlFramebuffer(gl, this.ssrHistoryA);
      if (this.ssrHistoryB) destroyGlFramebuffer(gl, this.ssrHistoryB);
      const desc = (id: string) => ({
        id,
        width: traceW,
        height: traceH,
        colorAttachments: 1,
        depthAttachment: false,
      });
      this.ssrRawTarget = createGlFramebuffer(gl, desc('__ure_ssr_raw__'), useHdr);
      this.ssrBlurTarget = createGlFramebuffer(gl, desc('__ure_ssr_blur__'), useHdr);
      this.ssrHistoryA = createGlFramebuffer(gl, desc('__ure_ssr_hist_a__'), useHdr);
      this.ssrHistoryB = createGlFramebuffer(gl, desc('__ure_ssr_hist_b__'), useHdr);
      this.hasHistory = false;
    }
    if (
      !this.ssrCompositeTarget ||
      this.ssrCompositeTarget.width !== fullW ||
      this.ssrCompositeTarget.height !== fullH
    ) {
      if (this.ssrCompositeTarget) destroyGlFramebuffer(gl, this.ssrCompositeTarget);
      this.ssrCompositeTarget = createGlFramebuffer(
        gl,
        {
          id: '__ure_ssr_composite__',
          width: fullW,
          height: fullH,
          colorAttachments: 1,
          depthAttachment: false,
        },
        useHdr,
      );
    }
  }
}
