import type { PostProcessVolumetricInput } from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { uploadVolumetricRaymarchUniforms } from './gl-volumetric-uniforms';

const sInvViewProj = new Float32Array(16);

/**
 * Multi-stage WebGL2 Volumetric Fog, Shadow-Coupled God Rays, and Screen-Space Contact Shadows
 * pipeline executing in linear HDR space prior to Bloom & ACES Tone Mapping (ADR-0020).
 */
export class GlVolumetricPipeline {
  private depthHalf: GlFramebufferRecord | null = null;
  private volPing: GlFramebufferRecord | null = null;
  private volPong: GlFramebufferRecord | null = null;
  private compositeTarget: GlFramebufferRecord | null = null;

  public execute(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneSurfaceTex: WebGLTexture | null,
    sceneDepthTex: WebGLTexture,
    shadowDepthTex: WebGLTexture | null,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    input: PostProcessVolumetricInput,
  ): { readonly texture: WebGLTexture; readonly targetSwitches: number } {
    if (!builtIn.fullscreenVao) return { texture: sceneColorTex, targetSwitches: 0 };
    const volOn = input.config.enabled;
    const contactOn = input.contactShadowsEnabled && sceneSurfaceTex !== null;
    if (!volOn && !contactOn) return { texture: sceneColorTex, targetSwitches: 0 };

    const halfW = Math.max(2, fullW >> 1);
    const halfH = Math.max(2, fullH >> 1);
    this.ensureTargets(gl, fullW, fullH, halfW, halfH, volOn, hasFloatColorBuffer);
    if (!this.compositeTarget?.colorTextures[0]) {
      return { texture: sceneColorTex, targetSwitches: 0 };
    }

    const { camera, environment, config } = input;
    invertColumnMajorMat4(camera.viewProjectionMatrix.elements, sInvViewProj);
    const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    const sun = environment.sun;
    let switches = 0;

    gl.bindVertexArray(builtIn.fullscreenVao);

    let resolvedVolTex: WebGLTexture = builtIn.fallbackWhiteTex.texture;
    let resolvedDepthHalfTex: WebGLTexture = builtIn.fallbackWhiteTex.texture;

    if (
      volOn &&
      this.depthHalf?.colorTextures[0] &&
      this.volPing?.colorTextures[0] &&
      this.volPong?.colorTextures[0]
    ) {
      // Stage 1: Half-res point-sampled linear depth (strict texelFetch, zero depth averaging)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthHalf.framebuffer);
      switches++;
      gl.viewport(0, 0, halfW, halfH);
      const dProg = builtIn.volDepthHalfProgram;
      gl.useProgram(dProg.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
      gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_sceneDepth'), 0);
      gl.uniform2f(getCachedUniformLocation(gl, dProg, 'u_fullSize'), fullW, fullH);
      gl.uniform2f(getCachedUniformLocation(gl, dProg, 'u_cameraNearFar'), camera.near, camera.far);
      gl.uniform1i(getCachedUniformLocation(gl, dProg, 'u_isOrtho'), isOrtho);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.unbindUnits(gl, 1);

      // Stage 2: Half-res shadow-coupled single-scattering raymarch + local volumes + far haze
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.volPing.framebuffer);
      switches++;
      gl.viewport(0, 0, halfW, halfH);
      const rProg = builtIn.volRaymarchProgram;
      gl.useProgram(rProg.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.depthHalf.colorTextures[0]);
      gl.uniform1i(getCachedUniformLocation(gl, rProg, 'u_depthHalf'), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowDepthTex ?? builtIn.fallbackWhiteTex.texture);
      gl.uniform1i(getCachedUniformLocation(gl, rProg, 'u_shadowMap'), 1);

      uploadVolumetricRaymarchUniforms(gl, rProg, input, sInvViewProj, shadowDepthTex !== null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.unbindUnits(gl, 2);

      // Stage 3: Separable 2-pass depth-aware bilateral blur at half-res (when raymarching active)
      if (config.steps > 0) {
        const bProg = builtIn.volBlurProgram;
        gl.useProgram(bProg.program);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.depthHalf.colorTextures[0]);
        gl.uniform1i(getCachedUniformLocation(gl, bProg, 'u_depthHalf'), 1);
        gl.uniform1f(
          getCachedUniformLocation(gl, bProg, 'u_depthTolerance'),
          config.blurDepthTolerance,
        );
        gl.uniform1f(getCachedUniformLocation(gl, bProg, 'u_cameraFar'), camera.far);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.volPong.framebuffer);
        switches++;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.volPing.colorTextures[0]);
        gl.uniform1i(getCachedUniformLocation(gl, bProg, 'u_volTex'), 0);
        gl.uniform2f(getCachedUniformLocation(gl, bProg, 'u_texelDirection'), 1 / halfW, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.volPing.framebuffer);
        switches++;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.volPong.colorTextures[0]);
        gl.uniform2f(getCachedUniformLocation(gl, bProg, 'u_texelDirection'), 0, 1 / halfH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.unbindUnits(gl, 2);
      }

      resolvedVolTex = this.volPing.colorTextures[0];
      resolvedDepthHalfTex = this.depthHalf.colorTextures[0];
    }

    // Stage 4: Full-res 4-tap depth-bilateral upsample + Contact Shadows + linear HDR composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compositeTarget.framebuffer);
    switches++;
    gl.viewport(0, 0, fullW, fullH);
    const cProg = builtIn.volCompositeProgram;
    gl.useProgram(cProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_sceneDepth'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, sceneSurfaceTex ?? builtIn.fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_sceneSurface'), 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, resolvedVolTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_volTex'), 3);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, resolvedDepthHalfTex);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_depthHalf'), 4);

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, cProg, 'u_viewProjection'),
      false,
      camera.viewProjectionMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, cProg, 'u_invViewProjection'),
      false,
      sInvViewProj,
    );
    gl.uniform2f(getCachedUniformLocation(gl, cProg, 'u_cameraNearFar'), camera.near, camera.far);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_isOrtho'), isOrtho);
    gl.uniform2f(getCachedUniformLocation(gl, cProg, 'u_halfTexelSize'), 1 / halfW, 1 / halfH);
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_volEnabled'), volOn ? 1 : 0);
    gl.uniform1i(
      getCachedUniformLocation(gl, cProg, 'u_debugView'),
      config.debugView === 'volumetric-only' ? 1 : 0,
    );
    gl.uniform1i(getCachedUniformLocation(gl, cProg, 'u_contactShadowsEnabled'), contactOn ? 1 : 0);
    gl.uniform1i(
      getCachedUniformLocation(gl, cProg, 'u_hasSurfaceTex'),
      sceneSurfaceTex !== null ? 1 : 0,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, cProg, 'u_sunDir'),
      sun.direction.x,
      sun.direction.y,
      sun.direction.z,
    );
    gl.uniform1f(getCachedUniformLocation(gl, cProg, 'u_contactLength'), input.contactShadowLength);
    gl.uniform1f(
      getCachedUniformLocation(gl, cProg, 'u_contactIntensity'),
      input.contactShadowIntensity,
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, cProg, 'u_contactMaxDistance'),
      Math.max(0.1, input.contactShadowMaxDistance ?? 42.0),
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, cProg, 'u_contactThickness'),
      Math.max(1e-4, input.contactShadowThickness ?? 0.14),
    );

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.unbindUnits(gl, 5);
    return { texture: this.compositeTarget.colorTextures[0], targetSwitches: switches };
  }

  public clearWithoutDelete(): void {
    this.depthHalf = null;
    this.volPing = null;
    this.volPong = null;
    this.compositeTarget = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.depthHalf) destroyGlFramebuffer(gl, this.depthHalf);
      if (this.volPing) destroyGlFramebuffer(gl, this.volPing);
      if (this.volPong) destroyGlFramebuffer(gl, this.volPong);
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
    needVolHalf: boolean,
    useHdr: boolean,
  ): void {
    if (
      needVolHalf &&
      (!this.depthHalf || this.depthHalf.width !== halfW || this.depthHalf.height !== halfH)
    ) {
      if (this.depthHalf) destroyGlFramebuffer(gl, this.depthHalf);
      if (this.volPing) destroyGlFramebuffer(gl, this.volPing);
      if (this.volPong) destroyGlFramebuffer(gl, this.volPong);
      const desc = (id: string) => ({
        id,
        width: halfW,
        height: halfH,
        colorAttachments: 1,
        depthAttachment: false,
      });
      this.depthHalf = createGlFramebuffer(gl, desc('__ure_vol_depth_half__'), useHdr);
      const dt = this.depthHalf.colorTextures[0];
      if (dt) {
        gl.bindTexture(gl.TEXTURE_2D, dt);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      this.volPing = createGlFramebuffer(gl, desc('__ure_vol_ping__'), useHdr);
      this.volPong = createGlFramebuffer(gl, desc('__ure_vol_pong__'), useHdr);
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
          id: '__ure_vol_composite__',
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
