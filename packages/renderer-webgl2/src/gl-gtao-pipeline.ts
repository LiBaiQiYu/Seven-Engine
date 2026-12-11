import type { GtaoConfig, RenderCameraView } from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { getCachedUniformLocation } from './gl-utils';

const sInvProj = new Float32Array(16);

/**
 * Half-Resolution Ground-Truth Ambient Occlusion (GTAO) + Separable Depth-Bilateral Blur +
 * Full-Resolution Jimenez Multi-Bounce Composite WebGL2 Pipeline (ADR-0025).
 */
export class GlGtaoPipeline {
  private halfPing: GlFramebufferRecord | null = null;
  private halfPong: GlFramebufferRecord | null = null;
  private compositeTarget: GlFramebufferRecord | null = null;

  public execute(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneSurfaceTex: WebGLTexture | null,
    sceneDepthTex: WebGLTexture,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    config: GtaoConfig,
    camera: RenderCameraView,
    temporalPhase: number = 0,
  ): { readonly texture: WebGLTexture; readonly targetSwitches: number } {
    if (!builtIn.fullscreenVao || !config.enabled || !sceneSurfaceTex) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    const halfW = Math.max(2, fullW >> 1);
    const halfH = Math.max(2, fullH >> 1);
    this.ensureTargets(gl, fullW, fullH, halfW, halfH, hasFloatColorBuffer);
    if (
      !this.halfPing?.colorTextures[0] ||
      !this.halfPong?.colorTextures[0] ||
      !this.compositeTarget?.colorTextures[0]
    ) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    const pe = camera.projectionMatrix.elements;
    invertColumnMajorMat4(pe, sInvProj);
    const isOrtho = Math.abs((pe[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    const projRadiusX = Math.abs(pe[0] ?? 1) * 0.5;
    const projRadiusY = Math.abs(pe[5] ?? 1) * 0.5;
    let switches = 0;

    gl.bindVertexArray(builtIn.fullscreenVao);

    // Stage 1: Half-resolution GTAO horizon elevation march
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.halfPing.framebuffer);
    switches++;
    gl.viewport(0, 0, halfW, halfH);
    const gProg = builtIn.gtaoProgram;
    gl.useProgram(gProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, gProg, 'u_sceneDepth'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneSurfaceTex);
    gl.uniform1i(getCachedUniformLocation(gl, gProg, 'u_sceneSurface'), 1);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, gProg, 'u_viewMatrix'),
      false,
      camera.viewMatrix.elements,
    );
    gl.uniformMatrix4fv(getCachedUniformLocation(gl, gProg, 'u_invProjection'), false, sInvProj);
    gl.uniform2f(
      getCachedUniformLocation(gl, gProg, 'u_projRadiusScale'),
      projRadiusX,
      projRadiusY,
    );
    gl.uniform2f(getCachedUniformLocation(gl, gProg, 'u_fullSize'), fullW, fullH);
    gl.uniform2f(getCachedUniformLocation(gl, gProg, 'u_cameraNearFar'), camera.near, camera.far);
    gl.uniform1i(getCachedUniformLocation(gl, gProg, 'u_isOrtho'), isOrtho);
    gl.uniform1f(getCachedUniformLocation(gl, gProg, 'u_radius'), config.radius);
    gl.uniform1f(getCachedUniformLocation(gl, gProg, 'u_intensity'), config.intensity);
    gl.uniform1f(getCachedUniformLocation(gl, gProg, 'u_bias'), config.bias);
    gl.uniform1i(getCachedUniformLocation(gl, gProg, 'u_steps'), config.steps);
    gl.uniform1f(getCachedUniformLocation(gl, gProg, 'u_noisePhase'), temporalPhase);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 2);

    // Stage 2: Separable 2-pass depth-aware bilateral blur at half-resolution
    const bProg = builtIn.gtaoBlurProgram;
    gl.useProgram(bProg.program);
    gl.uniform1i(getCachedUniformLocation(gl, bProg, 'u_gtaoTex'), 0);
    gl.uniform1f(getCachedUniformLocation(gl, bProg, 'u_cameraFar'), camera.far);
    gl.uniform1f(
      getCachedUniformLocation(gl, bProg, 'u_bilateralSharpness'),
      config.bilateralSharpness,
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.halfPong.framebuffer);
    switches++;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.halfPing.colorTextures[0]);
    gl.uniform2f(getCachedUniformLocation(gl, bProg, 'u_texelDirection'), 1 / halfW, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.halfPing.framebuffer);
    switches++;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.halfPong.colorTextures[0]);
    gl.uniform2f(getCachedUniformLocation(gl, bProg, 'u_texelDirection'), 0, 1 / halfH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 1);

    // Stage 3: Full-res 4-tap depth-bilateral upsample & Jimenez Multi-Bounce composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compositeTarget.framebuffer);
    switches++;
    gl.viewport(0, 0, fullW, fullH);
    const cProg = builtIn.gtaoCompositeProgram;
    gl.useProgram(cProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_sceneDepth'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.halfPing.colorTextures[0]);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_gtaoTex'), 2);

    gl.uniform2f(getCachedUniformLocation(gl, cProg, 'u_halfTexelSize'), 1 / halfW, 1 / halfH);
    gl.uniform2f(getCachedUniformLocation(gl, cProg, 'u_cameraNearFar'), camera.near, camera.far);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_isOrtho'), isOrtho);
    gl.uniform1f(
      getCachedUniformLocation(gl, cProg, 'u_bilateralSharpness'),
      config.bilateralSharpness,
    );
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_multiBounce'), config.multiBounce ? 1 : 0);
    gl.uniform1i(
      getCachedUniformLocation(gl, cProg, 'u_debugView'),
      config.debugView === 'ao-only' ? 1 : 0,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 3);

    return { texture: this.compositeTarget.colorTextures[0], targetSwitches: switches };
  }

  public clearWithoutDelete(): void {
    this.halfPing = null;
    this.halfPong = null;
    this.compositeTarget = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.halfPing) destroyGlFramebuffer(gl, this.halfPing);
      if (this.halfPong) destroyGlFramebuffer(gl, this.halfPong);
      if (this.compositeTarget) destroyGlFramebuffer(gl, this.compositeTarget);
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
    halfW: number,
    halfH: number,
    useHdr: boolean,
  ): void {
    if (!this.halfPing || this.halfPing.width !== halfW || this.halfPing.height !== halfH) {
      if (this.halfPing) destroyGlFramebuffer(gl, this.halfPing);
      if (this.halfPong) destroyGlFramebuffer(gl, this.halfPong);
      const desc = (id: string) => ({
        id,
        width: halfW,
        height: halfH,
        colorAttachments: 1,
        depthAttachment: false,
      });
      this.halfPing = createGlFramebuffer(gl, desc('__ure_gtao_ping__'), useHdr);
      this.halfPong = createGlFramebuffer(gl, desc('__ure_gtao_pong__'), useHdr);
    }
    if (
      !this.compositeTarget ||
      this.compositeTarget.width !== fullW ||
      this.compositeTarget.height !== fullH
    ) {
      if (this.compositeTarget) destroyGlFramebuffer(gl, this.compositeTarget);
      this.compositeTarget = createGlFramebuffer(
        gl,
        {
          id: '__ure_gtao_composite__',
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
