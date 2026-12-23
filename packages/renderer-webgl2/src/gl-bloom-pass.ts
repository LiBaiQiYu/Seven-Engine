import {
  DEFAULT_BLOOM_LEVEL_DECAY,
  bloomLevelSize,
  resolveBloomLevelCount,
  type PostProcessConfig,
} from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { type GlFramebufferRecord, createGlFramebuffer, destroyGlFramebuffer } from './gl-targets';
import { getCachedUniformLocation } from './gl-utils';

interface BloomLevel {
  ping: GlFramebufferRecord;
  pong: GlFramebufferRecord;
}

/**
 * Multi-scale HDR Bloom pyramid helper (ADR-0128).
 * Level 0 extracts bright HDR pixels at half resolution; each deeper level progressively
 * downsamples the blurred previous level with a 4-tap tent filter (suppressing firefly aliasing)
 * and blurs separably. Deeper levels then progressively upsample back to level 0 with explicit
 * viewport updates and geometric decay weights.
 */
export class GlBloomPass {
  private readonly levels: BloomLevel[] = [];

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
    const count = resolveBloomLevelCount(config.bloomLevels, fullW, fullH);
    this.ensureTargets(gl, count, fullW, fullH, hasFloatColorBuffer);
    const first = this.levels[0];
    if (!first?.ping.colorTextures[0]) return { texture: null, targetSwitches: 0 };

    const radius = Math.max(0.5, config.bloomRadius);
    const extract = builtIn.bloomExtractProgram;
    const downsample = builtIn.bloomDownsampleProgram;
    const blur = builtIn.bloomBlurProgram;
    let switches = 0;
    gl.bindVertexArray(builtIn.fullscreenVao);

    for (let i = 0; i < count; i++) {
      const level = this.levels[i];
      if (!level?.ping.colorTextures[0] || !level.pong.colorTextures[0]) continue;
      const [w, h] = bloomLevelSize(i, fullW, fullH);

      // 1. Level 0 extracts from HDR scene; deeper levels progressively downsample level i - 1.
      gl.bindFramebuffer(gl.FRAMEBUFFER, level.ping.framebuffer);
      gl.viewport(0, 0, w, h);
      if (i === 0) {
        gl.useProgram(extract.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneColorTex);
        gl.uniform1i(getCachedUniformLocation(gl, extract, 'u_sceneColor'), 0);
        gl.uniform1f(
          getCachedUniformLocation(gl, extract, 'u_bloomThreshold'),
          config.bloomThreshold,
        );
      } else {
        const prev = this.levels[i - 1];
        const prevTex = prev?.ping.colorTextures[0];
        if (!prev || !prevTex) continue;
        gl.useProgram(downsample.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, prevTex);
        gl.uniform1i(getCachedUniformLocation(gl, downsample, 'u_sourceTex'), 0);
        gl.uniform2f(
          getCachedUniformLocation(gl, downsample, 'u_texelSize'),
          1 / Math.max(prev.ping.width, 1),
          1 / Math.max(prev.ping.height, 1),
        );
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      switches++;

      // 2. Horizontal Gaussian blur: ping -> pong.
      gl.bindFramebuffer(gl.FRAMEBUFFER, level.pong.framebuffer);
      gl.useProgram(blur.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, level.ping.colorTextures[0]);
      gl.uniform1i(getCachedUniformLocation(gl, blur, 'u_sourceTex'), 0);
      gl.uniform2f(getCachedUniformLocation(gl, blur, 'u_direction'), radius / w, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      switches++;

      // 3. Vertical Gaussian blur: pong -> ping.
      gl.bindFramebuffer(gl.FRAMEBUFFER, level.ping.framebuffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, level.pong.colorTextures[0]);
      gl.uniform2f(getCachedUniformLocation(gl, blur, 'u_direction'), 0, radius / h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      switches++;
    }

    // 4. Progressive tent upsample from coarsest level down to level 0 with explicit viewport.
    if (count > 1 && first.ping.colorTextures[0]) {
      gl.enable(gl.BLEND);
      gl.useProgram(downsample.program);
      gl.uniform1i(getCachedUniformLocation(gl, downsample, 'u_sourceTex'), 0);
      gl.blendColor(0, 0, 0, DEFAULT_BLOOM_LEVEL_DECAY);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE);
      for (let i = count - 1; i >= 1; i--) {
        const src = this.levels[i];
        const dst = this.levels[i - 1];
        const srcTex = src?.ping.colorTextures[0];
        if (!src || !dst || !srcTex) continue;
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.ping.framebuffer);
        gl.viewport(0, 0, dst.ping.width, dst.ping.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform2f(
          getCachedUniformLocation(gl, downsample, 'u_texelSize'),
          1 / Math.max(src.ping.width, 1),
          1 / Math.max(src.ping.height, 1),
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        switches++;
      }
      gl.disable(gl.BLEND);
      gl.blendColor(0, 0, 0, 0);
      gl.blendFunc(gl.ONE, gl.ZERO);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture: first.ping.colorTextures[0], targetSwitches: switches };
  }

  public clearWithoutDelete(): void {
    this.levels.length = 0;
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const level of this.levels) {
        destroyGlFramebuffer(gl, level.ping);
        destroyGlFramebuffer(gl, level.pong);
      }
    }
    this.clearWithoutDelete();
  }

  private ensureTargets(
    gl: WebGL2RenderingContext,
    count: number,
    fullW: number,
    fullH: number,
    useHdr: boolean,
  ): void {
    while (this.levels.length > count) {
      const removed = this.levels.pop();
      if (removed) {
        destroyGlFramebuffer(gl, removed.ping);
        destroyGlFramebuffer(gl, removed.pong);
      }
    }
    for (let i = 0; i < count; i++) {
      const [w, h] = bloomLevelSize(i, fullW, fullH);
      const existing = this.levels[i];
      if (existing && existing.ping.width === w && existing.ping.height === h) continue;
      if (existing) {
        destroyGlFramebuffer(gl, existing.ping);
        destroyGlFramebuffer(gl, existing.pong);
      }
      const desc = (suffix: string, width: number, height: number) => ({
        id: `__ure_bloom_${suffix}_${i}__`,
        width,
        height,
        colorAttachments: 1,
        depthAttachment: false,
      });
      this.levels[i] = {
        ping: createGlFramebuffer(gl, desc('ping', w, h), useHdr),
        pong: createGlFramebuffer(gl, desc('pong', w, h), useHdr),
      };
    }
  }
}
