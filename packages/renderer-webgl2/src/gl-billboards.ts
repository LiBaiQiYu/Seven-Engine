import {
  BILLBOARD_INSTANCE_FLOATS,
  type BillboardShadingMode,
  type DrawInstancedBillboardsCommand,
  resolvePhysicalDofParams,
} from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { GlHalfResParticles } from './gl-half-res-particles';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, compileGlProgram, getCachedUniformLocation } from './gl-utils';
import {
  BILLBOARD_FX_VERTEX_SHADER,
  BILLBOARD_STANDARD_FRAGMENT_SHADER,
} from './particle-fx-shader';

const QUAD_CORNERS = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);
const INSTANCE_STRIDE_BYTES = BILLBOARD_INSTANCE_FLOATS * 4; // 48 bytes
const VEL_STRIDE_BYTES = 12; // 3 floats

function shadingModeToInt(mode: BillboardShadingMode | undefined): number {
  if (mode === 'fire') return 1;
  if (mode === 'smoke') return 2;
  if (mode === 'spark') return 3;
  if (mode === 'frost') return 4;
  if (mode === 'electric') return 5;
  return 0;
}

/**
 * Persistent WebGL2 GPU-instanced stylized particle/billboard renderer (`gl.drawElementsInstanced`).
 * Supports Dual-Blend premultiplied alpha, 3D velocity-stretched sparks, FBM erosion & sun-lit smoke.
 */
export class GlBillboardInstancedRenderer {
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private quadIbo: WebGLBuffer | null = null;
  private instanceVbo: WebGLBuffer | null = null;
  private velocityVbo: WebGLBuffer | null = null;
  private standardProg: CompiledGlProgram | null = null;
  private standardProgFailed = false;
  private halfRes: GlHalfResParticles | null = null;
  private capacityInstances = 0;

  public initialize(gl: WebGL2RenderingContext): void {
    this.vao = gl.createVertexArray();
    this.quadVbo = gl.createBuffer();
    this.quadIbo = gl.createBuffer();
    this.instanceVbo = gl.createBuffer();
    this.velocityVbo = gl.createBuffer();
    if (!this.vao || !this.quadVbo || !this.quadIbo || !this.instanceVbo || !this.velocityVbo) {
      return;
    }

    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD_CORNERS, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.quadIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, QUAD_INDICES, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    this.capacityInstances = 256;
    gl.bufferData(gl.ARRAY_BUFFER, this.capacityInstances * INSTANCE_STRIDE_BYTES, gl.DYNAMIC_DRAW);

    // Per-instance attributes (divisor = 1): posSize(0..15), color(16..31), params(32..47)
    for (let i = 0; i < 3; i++) {
      const loc = i + 1;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, INSTANCE_STRIDE_BYTES, i * 16);
      if (typeof gl.vertexAttribDivisor === 'function') {
        gl.vertexAttribDivisor(loc, 1);
      }
    }

    // Optional per-instance 3D velocity attribute (location = 4, divisor = 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.velocityVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.capacityInstances * VEL_STRIDE_BYTES, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, VEL_STRIDE_BYTES, 0);
    if (typeof gl.vertexAttribDivisor === 'function') {
      gl.vertexAttribDivisor(4, 1);
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  }

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawInstancedBillboardsCommand,
    fallbackWhite: GlTextureRecord,
  ): void {
    const { batch } = command;
    if (!this.vao || !this.instanceVbo || !this.velocityVbo || batch.instanceCount <= 0) return;

    if (batch.halfRes && store.boundFramebufferId) {
      const prevFbo = store.framebuffers.get(store.boundFramebufferId) ?? null;
      if (prevFbo) {
        this.halfRes ??= new GlHalfResParticles();
        const isAdditive = batch.blendMode !== 'alpha' && batch.blendMode !== 'premultiplied';
        const ran = this.halfRes.execute(gl, store, prevFbo, isAdditive, () => {
          this.drawCore(gl, store, prog, command, fallbackWhite, !isAdditive, true);
        });
        if (ran) return;
      }
    }

    this.drawCore(gl, store, prog, command, fallbackWhite, false, false);
  }

  private drawCore(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawInstancedBillboardsCommand,
    fallbackWhite: GlTextureRecord,
    alphaTransmittance: boolean,
    skipDrawBufferToggle: boolean,
  ): void {
    const { batch, camera, environment, applyOutputEncoding } = command;
    if (!this.vao || !this.instanceVbo || !this.velocityVbo || batch.instanceCount <= 0) return;

    const floatCount = batch.instanceCount * BILLBOARD_INSTANCE_FLOATS;
    if (batch.instanceData.length < floatCount) return;
    const uploadSlice =
      batch.instanceData.length === floatCount
        ? batch.instanceData
        : batch.instanceData.subarray(0, floatCount);

    const grew = batch.instanceCount > this.capacityInstances;
    if (grew) {
      this.capacityInstances = Math.max(batch.instanceCount, this.capacityInstances * 2);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    if (grew) {
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.capacityInstances * INSTANCE_STRIDE_BYTES,
        gl.DYNAMIC_DRAW,
      );
    }
    if (typeof gl.bufferSubData === 'function') {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, uploadSlice);
    } else {
      gl.bufferData(gl.ARRAY_BUFFER, uploadSlice, gl.DYNAMIC_DRAW);
    }

    const velFloats = batch.instanceCount * 3;
    const hasVelocity = Boolean(batch.velocityData && batch.velocityData.length >= velFloats);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.velocityVbo);
    if (grew) {
      gl.bufferData(gl.ARRAY_BUFFER, this.capacityInstances * VEL_STRIDE_BYTES, gl.DYNAMIC_DRAW);
    }
    if (hasVelocity && batch.velocityData) {
      const velSlice =
        batch.velocityData.length === velFloats
          ? batch.velocityData
          : batch.velocityData.subarray(0, velFloats);
      if (typeof gl.bufferSubData === 'function') {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, velSlice);
      } else {
        gl.bufferData(gl.ARRAY_BUFFER, velSlice, gl.DYNAMIC_DRAW);
      }
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(Boolean(batch.depthWrite));
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    if (!skipDrawBufferToggle) store.setColorOnlyDrawBuffer(gl, true);
    const isPremul = batch.blendMode === 'premultiplied';
    if (alphaTransmittance) {
      if (isPremul) {
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      }
    } else if (isPremul) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else if (batch.blendMode === 'alpha') {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    }
    store.activePipelineState = null;

    const depthCopyRec = command.sceneDepthCopy
      ? (store.framebuffers.get(command.sceneDepthCopy.id) ?? null)
      : null;
    const depthTex = depthCopyRec?.depthTexture ?? null;
    const softDist = batch.softFadeDistance ?? 0;
    const useSoftDepth = Boolean(depthTex && softDist > 0.001);
    const wantsLeanStandard =
      (batch.shadingMode ?? 'standard') === 'standard' && !isPremul && !useSoftDepth;
    if (wantsLeanStandard && !this.standardProg && !this.standardProgFailed) {
      try {
        this.standardProg = compileGlProgram(
          gl,
          'billboard-standard',
          BILLBOARD_FX_VERTEX_SHADER,
          BILLBOARD_STANDARD_FRAGMENT_SHADER,
        );
      } catch {
        this.standardProgFailed = true;
      }
    }
    const activeProg = wantsLeanStandard && this.standardProg ? this.standardProg : prog;
    const isLean = activeProg === this.standardProg;

    if (store.activeProgramId !== activeProg.id) {
      gl.useProgram(activeProg.program);
      store.activeProgramId = activeProg.id;
    }

    const loc = (n: string) => getCachedUniformLocation(gl, activeProg, n);
    gl.uniformMatrix4fv(loc('u_viewMatrix'), false, camera.viewMatrix.elements);
    gl.uniformMatrix4fv(loc('u_viewProjection'), false, camera.viewProjectionMatrix.elements);
    gl.uniform2f(loc('u_tiles'), Math.max(1, batch.tilesX ?? 1), Math.max(1, batch.tilesY ?? 1));
    gl.uniform1i(loc('u_hasVelocity'), hasVelocity ? (batch.surfaceAligned ? 2 : 1) : 0);
    gl.uniform1f(loc('u_stretchFactor'), batch.stretchFactor ?? 0.18);
    const post = environment.postProcess;
    const bokehActive = Boolean(batch.bokeh && post.dofEnabled);
    const ve = camera.viewMatrix.elements;
    const focalPx =
      Math.abs(camera.projectionMatrix.elements[5] ?? 1) *
      Math.max(command.viewportPhysicalHeight ?? 1, 1) *
      0.5;
    const dof = resolvePhysicalDofParams(post);
    gl.uniform4f(
      loc('u_dofParams'),
      dof.focusDistance,
      dof.focusRange,
      bokehActive ? dof.maxBlur : 0,
      Math.max(batch.bokehMinPixels ?? 1.5, 0.5),
    );
    gl.uniform4f(loc('u_viewRow2'), ve[2] ?? 0, ve[6] ?? 0, ve[10] ?? -1, ve[14] ?? 0);
    gl.uniform4f(
      loc('u_dofScale'),
      focalPx,
      Math.max(batch.alphaCutoff ?? 0, 0),
      bokehActive ? 1 : 0,
      0,
    );
    if (!isLean) {
      gl.uniform1i(loc('u_shadingMode'), shadingModeToInt(batch.shadingMode));
      gl.uniform1i(loc('u_premultiplied'), isPremul ? 1 : 0);
      gl.uniform1f(loc('u_time'), batch.time ?? 0);
      gl.uniform3f(
        loc('u_sunDir'),
        environment.sun.direction.x,
        environment.sun.direction.y,
        environment.sun.direction.z,
      );
      gl.uniform3f(
        loc('u_sunColor'),
        environment.sun.color.r * environment.sun.intensity * 0.55,
        environment.sun.color.g * environment.sun.intensity * 0.55,
        environment.sun.color.b * environment.sun.intensity * 0.55,
      );
      gl.uniform3f(
        loc('u_ambientSky'),
        environment.ambient.skyColor.r,
        environment.ambient.skyColor.g,
        environment.ambient.skyColor.b,
      );
      gl.uniform3f(
        loc('u_ambientGround'),
        environment.ambient.groundColor.r,
        environment.ambient.groundColor.g,
        environment.ambient.groundColor.b,
      );
    }

    const texRec = batch.texture ? (store.textures.get(batch.texture.id) ?? null) : null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texRec ? texRec.texture : fallbackWhite.texture);
    gl.uniform1i(loc('u_particleMap'), 0);
    gl.uniform1i(loc('u_hasTexture'), texRec ? 1 : 0);

    if (!isLean) {
      gl.activeTexture(gl.TEXTURE0 + 8);
      gl.bindTexture(gl.TEXTURE_2D, depthTex ?? fallbackWhite.texture);
      gl.uniform1i(loc('u_sceneDepth'), 8);
      gl.uniform1i(loc('u_hasSceneDepth'), useSoftDepth ? 1 : 0);
      gl.uniform1f(loc('u_softFadeDistance'), softDist);
      gl.uniform2f(
        loc('u_viewportSize'),
        command.viewportPhysicalWidth ?? depthCopyRec?.width ?? 1,
        command.viewportPhysicalHeight ?? depthCopyRec?.height ?? 1,
      );
      gl.uniform2f(loc('u_cameraNearFar'), camera.near, camera.far);
      const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
      gl.uniform1i(loc('u_isOrtho'), isOrtho);
    }

    gl.uniform1i(loc('u_applyOutputEncoding'), applyOutputEncoding ? 1 : 0);
    gl.uniform1i(loc('u_toneMappingMode'), toneMappingToInt(environment.postProcess.toneMapping));
    gl.uniform1f(loc('u_exposure'), environment.postProcess.exposure);
    gl.uniform1f(loc('u_gamma'), environment.postProcess.gamma);

    gl.bindVertexArray(this.vao);
    if (typeof gl.drawElementsInstanced === 'function') {
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, batch.instanceCount);
    } else {
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
    if (!isLean) {
      gl.activeTexture(gl.TEXTURE0 + 8);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    if (!skipDrawBufferToggle) store.setColorOnlyDrawBuffer(gl, false);
    gl.depthMask(true);
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    this.halfRes?.dispose(gl);
    this.halfRes = null;
    if (gl) {
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
      if (this.quadIbo) gl.deleteBuffer(this.quadIbo);
      if (this.instanceVbo) gl.deleteBuffer(this.instanceVbo);
      if (this.velocityVbo) gl.deleteBuffer(this.velocityVbo);
      if (this.standardProg) gl.deleteProgram(this.standardProg.program);
    }
    this.vao = null;
    this.quadVbo = null;
    this.quadIbo = null;
    this.instanceVbo = null;
    this.velocityVbo = null;
    this.standardProg = null;
    this.standardProgFailed = false;
    this.capacityInstances = 0;
  }
}
