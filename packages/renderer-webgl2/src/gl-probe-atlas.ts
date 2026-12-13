import type { IrradianceVolume, LightProbeGiConfig } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Lazy-synced WebGL2 2D Light Probe Spherical Harmonics Atlas (ADR-0021).
 *
 * Allocates one compact `RGBA8` `TEXTURE_2D` (`gridX * 4` × `gridY * gridZ`) and re-uploads
 * in-place via `texSubImage2D` when the volume changes or its version increments (zero per-frame uploads
 * on static lighting, < 0.1 ms dynamic re-bake updates).
 */
export class GlLightProbeAtlas {
  private texture: WebGLTexture | null = null;
  private source: IrradianceVolume | null = null;
  private cachedWidth = 0;
  private cachedHeight = 0;
  private cachedVersion = -1;

  public uploadUniforms(
    gl: WebGL2RenderingContext,
    prog: CompiledGlProgram,
    gi: LightProbeGiConfig,
    fallbackWhite: GlTextureRecord,
  ): void {
    const active = gi.enabled && gi.volume !== null;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_giEnabled'), active ? 1 : 0);

    // syncTexture binds during upload. Preserve the preceding material's AO slot.
    gl.activeTexture(gl.TEXTURE0 + 10);
    const tex = active && gi.volume ? this.syncTexture(gl, gi.volume) : null;
    gl.bindTexture(gl.TEXTURE_2D, tex ?? fallbackWhite.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_giAtlas'), 10);

    if (!active || !gi.volume) return;
    const v = gi.volume;
    const invX = 1 / Math.max(1e-4, v.boundsMax.x - v.boundsMin.x);
    const invY = 1 / Math.max(1e-4, v.boundsMax.y - v.boundsMin.y);
    const invZ = 1 / Math.max(1e-4, v.boundsMax.z - v.boundsMin.z);

    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_giBoundsMin'),
      v.boundsMin.x,
      v.boundsMin.y,
      v.boundsMin.z,
    );
    gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_giBoundsInvSize'), invX, invY, invZ);
    gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_giGridDims'), v.gridX, v.gridY, v.gridZ);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_giIntensity'), gi.intensity);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_giSpecOcclusion'), gi.specularOcclusion);
  }

  public clearWithoutDelete(): void {
    this.texture = null;
    this.source = null;
    this.cachedWidth = 0;
    this.cachedHeight = 0;
    this.cachedVersion = -1;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl && this.texture) {
      gl.deleteTexture(this.texture);
    }
    this.clearWithoutDelete();
  }

  private syncTexture(gl: WebGL2RenderingContext, volume: IrradianceVolume): WebGLTexture | null {
    const needsAlloc =
      !this.texture ||
      this.cachedWidth !== volume.atlasWidth ||
      this.cachedHeight !== volume.atlasHeight;

    if (needsAlloc) {
      if (this.texture) gl.deleteTexture(this.texture);
      this.texture = gl.createTexture();
      if (!this.texture) return null;
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        volume.atlasWidth,
        volume.atlasHeight,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        volume.atlasData,
      );
      this.source = volume;
      this.cachedWidth = volume.atlasWidth;
      this.cachedHeight = volume.atlasHeight;
      this.cachedVersion = volume.version;
      return this.texture;
    }

    if (this.source !== volume || this.cachedVersion !== volume.version) {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        volume.atlasWidth,
        volume.atlasHeight,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        volume.atlasData,
      );
      this.source = volume;
      this.cachedVersion = volume.version;
    }

    return this.texture;
  }
}
