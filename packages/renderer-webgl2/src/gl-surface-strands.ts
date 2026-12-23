import {
  type DrawSurfaceStrandsCommand,
  SURFACE_STRAND_FLOATS,
  type MaterialShaderExtension,
} from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, compileGlProgram, getCachedUniformLocation } from './gl-utils';
import {
  SURFACE_STRAND_FRAGMENT_SHADER,
  SURFACE_STRAND_VERTEX_SHADER,
  patchGlslStrandVertexShader,
} from './surface-strand-shader';

interface CachedStrandBatchGpu {
  readonly vao: WebGLVertexArrayObject;
  readonly instanceVbo: WebGLBuffer;
  uploadedVersion: number;
  capacityFloats: number;
}

const STRAND_STRIDE_BYTES = SURFACE_STRAND_FLOATS * 4;
const MAX_EXTRA_DIRS = 4;

/**
 * WebGL2 GPU-instanced view-aligned surface strands / micro-cards pass (`ADR-0133`).
 * Renders tapered 3-vertex triangles per instance directly from `gl_VertexID` (zero template VBO),
 * supporting per-extension vertex hooks (e.g. branch sway), `minPixelWidth` anti-aliasing,
 * root AO, Kajiya-Kay sheen, backlit translucency, and distance LOD prefix thinning.
 */
export class GlSurfaceStrandsPass {
  private readonly batches = new Map<string, CachedStrandBatchGpu>();
  private readonly programs = new Map<string, CompiledGlProgram>();
  private readonly extraDirs = new Float32Array(MAX_EXTRA_DIRS * 3);
  private readonly extraCols = new Float32Array(MAX_EXTRA_DIRS * 3);
  private readonly zeroExt = new Float32Array(32);

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    command: DrawSurfaceStrandsCommand,
    fallbackWhiteTex: GlTextureRecord,
  ): void {
    const { batch, activeCount, camera, environment, shadowMap, lightViewProjection, csm } =
      command;
    if (activeCount <= 0 || batch.instanceCount <= 0) return;

    const cached = this.ensureBatchGpu(gl, batch);
    if (!cached) return;

    const ext = batch.shaderExtension ?? null;
    const prog = this.resolveProgram(gl, ext);
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    store.activePipelineState = null;

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      camera.viewProjectionMatrix.elements,
    );
    if (lightViewProjection) {
      gl.uniformMatrix4fv(
        getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
        false,
        lightViewProjection.elements,
      );
    }
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_cameraPos'),
      camera.worldPosition.x,
      camera.worldPosition.y,
      camera.worldPosition.z,
    );

    const projY = Math.max(1e-4, Math.abs(camera.projectionMatrix.elements[5] ?? 1));
    const pixelScale = 2 / (projY * Math.max(1, command.viewportPhysicalHeight));
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_strandParams'),
      pixelScale,
      Math.max(0, batch.minPixelWidth ?? 1.15),
      batch.rootOcclusion ?? 0.45,
      batch.tipBrightness ?? 1.0,
    );
    const back = batch.backlitColor ?? { r: 0.85, g: 1.0, b: 0.65, a: 1 };
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_backlit'),
      back.r,
      back.g,
      back.b,
      batch.backlitStrength ?? 0.55,
    );
    const shadowRec = shadowMap ? (store.shadowMaps.get(shadowMap.id) ?? null) : null;
    const shadowOn = Boolean(
      batch.receiveShadow !== false && environment.shadows.enabled && shadowRec,
    );
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_lodMeta'),
      activeCount,
      batch.instanceCount,
      batch.roughness ?? 0.86,
      shadowOn ? 1 : 0,
    );
    gl.uniform4fv(
      getCachedUniformLocation(gl, prog, 'u_ext[0]'),
      ext ? ext.uniforms : this.zeroExt,
    );

    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientSky'),
      environment.ambient.skyColor.r,
      environment.ambient.skyColor.g,
      environment.ambient.skyColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_ambientGround'),
      environment.ambient.groundColor.r,
      environment.ambient.groundColor.g,
      environment.ambient.groundColor.b,
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_ambientIntensity'),
      environment.ambient.intensity,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunDir'),
      environment.sun.direction.x,
      environment.sun.direction.y,
      environment.sun.direction.z,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_sunColor'),
      environment.sun.color.r,
      environment.sun.color.g,
      environment.sun.color.b,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunIntensity'), environment.sun.intensity);

    const extra = environment.directionalLights ?? [];
    const extraCount = Math.min(MAX_EXTRA_DIRS, extra.length);
    this.extraDirs.fill(0);
    this.extraCols.fill(0);
    for (let i = 0; i < extraCount; i++) {
      const l = extra[i];
      if (!l) continue;
      this.extraDirs[i * 3] = l.direction.x;
      this.extraDirs[i * 3 + 1] = l.direction.y;
      this.extraDirs[i * 3 + 2] = l.direction.z;
      this.extraCols[i * 3] = l.color.r * l.intensity;
      this.extraCols[i * 3 + 1] = l.color.g * l.intensity;
      this.extraCols[i * 3 + 2] = l.color.b * l.intensity;
    }
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_extraDirCount'), extraCount);
    gl.uniform3fv(getCachedUniformLocation(gl, prog, 'u_extraDirDirs[0]'), this.extraDirs);
    gl.uniform3fv(getCachedUniformLocation(gl, prog, 'u_extraDirColors[0]'), this.extraCols);

    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowEnabled'), shadowOn ? 1 : 0);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowBias'), environment.shadows.bias);
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'),
      environment.shadows.normalBias,
    );
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_shadowPcf'),
      environment.shadows.pcfEnabled ? 1 : 0,
    );
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, shadowRec ? shadowRec.depthTexture : fallbackWhiteTex.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowMap'), 5);

    const cCount = shadowOn && csm && csm.cascadeCount > 1 ? Math.min(4, csm.cascadeCount) : 1;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_csmCascadeCount'), cCount);
    if (cCount > 1 && csm) {
      gl.uniformMatrix4fv(getCachedUniformLocation(gl, prog, 'u_csmMatrices'), false, csm.matrices);
      gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_csmSplits'), csm.splitDepths);
      gl.uniform1f(
        getCachedUniformLocation(gl, prog, 'u_csmBlendFraction'),
        environment.shadows.csmBlendFraction ?? 0.14,
      );
      const ve = camera.viewMatrix.elements;
      gl.uniform4f(
        getCachedUniformLocation(gl, prog, 'u_viewRow2'),
        ve[2] ?? 0,
        ve[6] ?? 0,
        ve[10] ?? -1,
        ve[14] ?? 0,
      );
    }

    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
      command.applyOutputEncoding ? 1 : 0,
    );
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_toneMappingMode'),
      toneMappingToInt(environment.postProcess.toneMapping),
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_exposure'),
      environment.postProcess.exposure,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), environment.postProcess.gamma);

    gl.bindVertexArray(cached.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, activeCount);
    gl.bindVertexArray(null);
  }

  public clearWithoutDelete(): void {
    this.batches.clear();
    this.programs.clear();
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const b of this.batches.values()) {
        gl.deleteVertexArray(b.vao);
        gl.deleteBuffer(b.instanceVbo);
      }
      for (const p of this.programs.values()) {
        gl.deleteProgram(p.program);
      }
    }
    this.batches.clear();
    this.programs.clear();
  }

  private resolveProgram(
    gl: WebGL2RenderingContext,
    ext: MaterialShaderExtension | null,
  ): CompiledGlProgram {
    const key = ext?.glsl?.vertexTransform || ext?.glsl?.vertexHeader ? ext.id : '';
    let prog = this.programs.get(key);
    if (!prog) {
      const vert = key
        ? patchGlslStrandVertexShader(SURFACE_STRAND_VERTEX_SHADER, ext)
        : patchGlslStrandVertexShader(SURFACE_STRAND_VERTEX_SHADER, null);
      prog = compileGlProgram(
        gl,
        key ? `ure.surface-strands:${key}` : 'ure.surface-strands',
        vert,
        SURFACE_STRAND_FRAGMENT_SHADER,
      );
      this.programs.set(key, prog);
    }
    return prog;
  }

  private ensureBatchGpu(
    gl: WebGL2RenderingContext,
    batch: DrawSurfaceStrandsCommand['batch'],
  ): CachedStrandBatchGpu | null {
    let cached = this.batches.get(batch.id);
    if (!cached) {
      const vao = gl.createVertexArray();
      const instanceVbo = gl.createBuffer();
      if (!vao || !instanceVbo) return null;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STRAND_STRIDE_BYTES, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRAND_STRIDE_BYTES, 16);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRAND_STRIDE_BYTES, 32);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      cached = { vao, instanceVbo, uploadedVersion: -1, capacityFloats: 0 };
      this.batches.set(batch.id, cached);
    }
    const targetVersion = batch.version ?? 0;
    const neededFloats = batch.instanceCount * SURFACE_STRAND_FLOATS;
    if (
      neededFloats > 0 &&
      batch.instanceData.length >= neededFloats &&
      (batch.version === undefined ||
        cached.uploadedVersion !== targetVersion ||
        neededFloats > cached.capacityFloats)
    ) {
      const view =
        batch.instanceData.length === neededFloats
          ? batch.instanceData
          : batch.instanceData.subarray(0, neededFloats);
      gl.bindBuffer(gl.ARRAY_BUFFER, cached.instanceVbo);
      gl.bufferData(gl.ARRAY_BUFFER, view, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      cached.uploadedVersion = targetVersion;
      cached.capacityFloats = neededFloats;
    }
    return cached;
  }
}
