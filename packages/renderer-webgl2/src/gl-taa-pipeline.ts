import {
  type PostProcessConfig,
  type PostProcessTaaInput,
  type RenderCameraView,
  resolvePhysicalDofParams,
} from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { getCachedUniformLocation } from './gl-utils';

const sInvViewProj = new Float32Array(16);

/**
 * WebGL2 Temporal Anti-Aliasing (TAA) & Linear HDR Bokeh Depth-of-Field Pipeline (ADR-0021).
 *
 * Maintains ping-pong unsharpened HDR history targets (`historyA` / `historyB`) + lazy DOF target,
 * reprojecting via exact unjittered camera ViewProjection matrices and cleaning up 100% of GPU
 * resources on resize, context loss, or disposal.
 */
export class GlTaaDofPipeline {
  private historyA: GlFramebufferRecord | null = null;
  private historyB: GlFramebufferRecord | null = null;
  private dofTarget: GlFramebufferRecord | null = null;

  private readonly prevViewProjection = new Float32Array(16);
  private historyColorSource: WebGLTexture | null = null;
  private historyDepthSource: WebGLTexture | null = null;
  private hasHistory = false;
  private hasPreviousCamera = false;
  private writeB = false;

  public executeTaa(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneDepthTex: WebGLTexture,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    input: PostProcessTaaInput,
  ): { readonly texture: WebGLTexture; readonly targetSwitches: number } {
    if (!builtIn.fullscreenVao || !input.config.enabled) {
      this.resetHistory();
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    this.ensureHistoryTargets(gl, fullW, fullH, hasFloatColorBuffer);
    if (!this.historyA?.colorTextures[0] || !this.historyB?.colorTextures[0]) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    // A new renderer can replace both attachments without changing the viewport.
    // Reuse the storage, but never reproject another input's color or camera.
    if (this.historyColorSource !== sceneColorTex || this.historyDepthSource !== sceneDepthTex) {
      this.resetHistory();
      this.historyColorSource = sceneColorTex;
      this.historyDepthSource = sceneDepthTex;
    }

    const readHist = this.writeB ? this.historyA : this.historyB;
    const writeHist = this.writeB ? this.historyB : this.historyA;
    const cam = input.unjitteredCamera;
    invertColumnMajorMat4(cam.viewProjectionMatrix.elements, sInvViewProj);

    gl.bindFramebuffer(gl.FRAMEBUFFER, writeHist.framebuffer);
    gl.viewport(0, 0, fullW, fullH);
    const prog = builtIn.taaResolveProgram;
    gl.useProgram(prog.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_currColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, readHist.colorTextures[0] ?? builtIn.fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_historyColor'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepth'), 2);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_prevViewProjection'),
      false,
      this.hasPreviousCamera ? this.prevViewProjection : cam.viewProjectionMatrix.elements,
    );
    gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_texelSize'), 1 / fullW, 1 / fullH);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_historyWeight'), input.config.historyWeight);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_varianceGamma'), input.config.varianceGamma);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasHistory'), this.hasHistory ? 1 : 0);
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_debugView'),
      input.config.debugView === 'motion-vectors' ? 1 : 0,
    );

    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (let u = 2; u >= 0; u--) {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    const outTex = writeHist.colorTextures[0] ?? sceneColorTex;
    this.prevViewProjection.set(cam.viewProjectionMatrix.elements);
    this.hasPreviousCamera = true;
    // Do not accumulate diagnostic motion-vector colors into history
    this.hasHistory = input.config.debugView !== 'motion-vectors';
    this.writeB = !this.writeB;
    return { texture: outTex, targetSwitches: 1 };
  }

  public executeDof(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneDepthTex: WebGLTexture,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    config: PostProcessConfig,
    camera: RenderCameraView,
  ): { readonly texture: WebGLTexture; readonly targetSwitches: number } {
    if (!builtIn.fullscreenVao || !config.dofEnabled) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    if (!this.dofTarget || this.dofTarget.width !== fullW || this.dofTarget.height !== fullH) {
      if (this.dofTarget) destroyGlFramebuffer(gl, this.dofTarget);
      this.dofTarget = createGlFramebuffer(
        gl,
        {
          id: '__ure_dof_hdr__',
          width: fullW,
          height: fullH,
          colorAttachments: 1,
          depthAttachment: false,
        },
        hasFloatColorBuffer,
      );
    }
    if (!this.dofTarget.colorTextures[0]) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.dofTarget.framebuffer);
    gl.viewport(0, 0, fullW, fullH);
    const prog = builtIn.dofBokehProgram;
    gl.useProgram(prog.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepth'), 1);
    gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_texelSize'), 1 / fullW, 1 / fullH);
    gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_cameraNearFar'), camera.near, camera.far);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_isOrtho'), isOrtho);
    const dof = resolvePhysicalDofParams(config);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_focusDistance'), dof.focusDistance);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_focusRange'), dof.focusRange);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_maxBlur'), dof.maxBlur);

    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture: this.dofTarget.colorTextures[0], targetSwitches: 1 };
  }

  public resetHistory(): void {
    this.historyColorSource = null;
    this.historyDepthSource = null;
    this.hasPreviousCamera = false;
    this.hasHistory = false;
  }

  public clearWithoutDelete(): void {
    this.historyA = null;
    this.historyB = null;
    this.dofTarget = null;
    this.resetHistory();
    this.writeB = false;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.historyA) destroyGlFramebuffer(gl, this.historyA);
      if (this.historyB) destroyGlFramebuffer(gl, this.historyB);
      if (this.dofTarget) destroyGlFramebuffer(gl, this.dofTarget);
    }
    this.clearWithoutDelete();
  }

  private ensureHistoryTargets(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    useHdr: boolean,
  ): void {
    if (this.historyA && this.historyA.width === w && this.historyA.height === h) return;
    if (this.historyA) destroyGlFramebuffer(gl, this.historyA);
    if (this.historyB) destroyGlFramebuffer(gl, this.historyB);
    const desc = (id: string) => ({
      id,
      width: w,
      height: h,
      colorAttachments: 1,
      depthAttachment: false,
    });
    this.historyA = createGlFramebuffer(gl, desc('__ure_taa_hist_a__'), useHdr);
    this.historyB = createGlFramebuffer(gl, desc('__ure_taa_hist_b__'), useHdr);
    this.resetHistory();
  }
}
