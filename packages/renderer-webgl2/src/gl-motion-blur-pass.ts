import {
  MAX_MOTION_BLUR_UV_VELOCITY,
  type PostProcessConfig,
  type PostProcessTaaInput,
  type RenderCameraView,
  invertMat4ToArray,
  resolveMotionBlurSamples,
  resolveMotionBlurStrength,
} from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { getCachedUniformLocation } from './gl-utils';

interface MatrixElements {
  readonly elements: Float32Array;
}

/** Invoke motion blur when a prior camera view-projection and scene depth exist. */
export function executeGlMotionBlur(
  gl: WebGL2RenderingContext,
  builtIn: GlBuiltInResources,
  pass: GlMotionBlurPass,
  sceneColorTex: WebGLTexture,
  sceneDepthTex: WebGLTexture | null,
  fullW: number,
  fullH: number,
  hasFloatColorBuffer: boolean,
  config: PostProcessConfig,
  taa: PostProcessTaaInput | null | undefined,
): { readonly texture: WebGLTexture; readonly targetSwitches: number } | null {
  if (!sceneDepthTex || resolveMotionBlurStrength(config) <= 0.0001) {
    pass.release(gl);
    return null;
  }
  if (!taa?.hasPreviousCamera || !taa.previousViewProjectionMatrix) return null;
  const result = pass.execute(
    gl,
    builtIn,
    sceneColorTex,
    sceneDepthTex,
    fullW,
    fullH,
    hasFloatColorBuffer,
    config,
    taa.unjitteredCamera,
    taa.previousViewProjectionMatrix,
  );
  return result.texture ? { texture: result.texture, targetSwitches: result.targetSwitches } : null;
}

/**
 * Full-resolution linear HDR camera motion blur pass for WebGL2 (ADR-0129). Reconstructs
 * world position from depth and reprojects with the previous camera view-projection.
 */
export class GlMotionBlurPass {
  private target: GlFramebufferRecord | null = null;
  private readonly invViewProjection = new Float32Array(16);

  public execute(
    gl: WebGL2RenderingContext,
    builtIn: GlBuiltInResources,
    sceneColorTex: WebGLTexture,
    sceneDepthTex: WebGLTexture,
    fullW: number,
    fullH: number,
    hasFloatColorBuffer: boolean,
    config: PostProcessConfig,
    camera: RenderCameraView,
    previousViewProjection: MatrixElements,
  ): { readonly texture: WebGLTexture | null; readonly targetSwitches: number } {
    const shutter = resolveMotionBlurStrength(config);
    if (!builtIn.fullscreenVao || shutter <= 0.0001) {
      this.release(gl);
      return { texture: null, targetSwitches: 0 };
    }
    if (!invertMat4ToArray(camera.viewProjectionMatrix.elements, this.invViewProjection)) {
      return { texture: null, targetSwitches: 0 };
    }
    this.ensureTarget(gl, fullW, fullH, hasFloatColorBuffer);
    if (!this.target?.colorTextures[0]) return { texture: null, targetSwitches: 0 };

    const program = builtIn.motionBlurProgram;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    gl.viewport(0, 0, fullW, fullH);
    gl.useProgram(program.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
    gl.uniform1i(getCachedUniformLocation(gl, program, 'u_sceneColor'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(getCachedUniformLocation(gl, program, 'u_sceneDepth'), 1);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, program, 'u_invViewProjection'),
      false,
      this.invViewProjection,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, program, 'u_prevViewProjection'),
      false,
      previousViewProjection.elements,
    );
    gl.uniform1f(getCachedUniformLocation(gl, program, 'u_shutter'), shutter);
    gl.uniform1f(
      getCachedUniformLocation(gl, program, 'u_samples'),
      resolveMotionBlurSamples(config.motionBlurSamples),
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, program, 'u_maxVelocity'),
      MAX_MOTION_BLUR_UV_VELOCITY,
    );
    gl.bindVertexArray(builtIn.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture: this.target.colorTextures[0], targetSwitches: 1 };
  }

  public clearWithoutDelete(): void {
    this.target = null;
  }

  public release(gl: WebGL2RenderingContext | null): void {
    if (gl && this.target) destroyGlFramebuffer(gl, this.target);
    this.target = null;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.release(gl);
  }

  private ensureTarget(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
    hasFloatColorBuffer: boolean,
  ): void {
    if (this.target && this.target.width === width && this.target.height === height) return;
    if (this.target) destroyGlFramebuffer(gl, this.target);
    this.target = createGlFramebuffer(
      gl,
      { id: '__ure_motion_blur__', width, height, colorAttachments: 1, depthAttachment: false },
      hasFloatColorBuffer,
    );
  }
}
