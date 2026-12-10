import { BILLBOARD_INSTANCE_FLOATS, type DrawInstancedBillboardsCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const QUAD_CORNERS = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);
const INSTANCE_STRIDE_BYTES = BILLBOARD_INSTANCE_FLOATS * 4; // 48 bytes

/**
 * Persistent WebGL2 GPU-instanced billboard / particle renderer (`gl.drawElementsInstanced`).
 * Renders thousands of particles in 1 draw call with dynamic instance VBO growth and zero GC leaks.
 */
export class GlBillboardInstancedRenderer {
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private quadIbo: WebGLBuffer | null = null;
  private instanceVbo: WebGLBuffer | null = null;
  private capacityInstances = 0;

  public initialize(gl: WebGL2RenderingContext): void {
    this.vao = gl.createVertexArray();
    this.quadVbo = gl.createBuffer();
    this.quadIbo = gl.createBuffer();
    this.instanceVbo = gl.createBuffer();
    if (!this.vao || !this.quadVbo || !this.quadIbo || !this.instanceVbo) return;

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
    const { batch, camera, environment, applyOutputEncoding } = command;
    if (!this.vao || !this.instanceVbo || batch.instanceCount <= 0) return;

    const floatCount = batch.instanceCount * BILLBOARD_INSTANCE_FLOATS;
    if (batch.instanceData.length < floatCount) return;
    const uploadSlice =
      batch.instanceData.length === floatCount
        ? batch.instanceData
        : batch.instanceData.subarray(0, floatCount);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    if (batch.instanceCount > this.capacityInstances) {
      this.capacityInstances = Math.max(batch.instanceCount, this.capacityInstances * 2);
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

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    store.setColorOnlyDrawBuffer(gl, true);
    if (batch.blendMode === 'alpha') {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    }
    store.activePipelineState = null;

    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewMatrix'),
      false,
      camera.viewMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      camera.viewProjectionMatrix.elements,
    );
    gl.uniform2f(
      getCachedUniformLocation(gl, prog, 'u_tiles'),
      Math.max(1, batch.tilesX ?? 1),
      Math.max(1, batch.tilesY ?? 1),
    );

    const texRec = batch.texture ? (store.textures.get(batch.texture.id) ?? null) : null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texRec ? texRec.texture : fallbackWhite.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_particleMap'), 0);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasTexture'), texRec ? 1 : 0);

    const depthCopyRec = command.sceneDepthCopy
      ? (store.framebuffers.get(command.sceneDepthCopy.id) ?? null)
      : null;
    const depthTex = depthCopyRec?.depthTexture ?? null;
    const softDist = batch.softFadeDistance ?? 0;
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, depthTex ?? fallbackWhite.texture);
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepth'), 8);
    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_hasSceneDepth'),
      depthTex && softDist > 0.001 ? 1 : 0,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_softFadeDistance'), softDist);
    gl.uniform2f(
      getCachedUniformLocation(gl, prog, 'u_viewportSize'),
      command.viewportPhysicalWidth ?? depthCopyRec?.width ?? 1,
      command.viewportPhysicalHeight ?? depthCopyRec?.height ?? 1,
    );
    gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_cameraNearFar'), camera.near, camera.far);
    const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_isOrtho'), isOrtho);

    gl.uniform1i(
      getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
      applyOutputEncoding ? 1 : 0,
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

    gl.bindVertexArray(this.vao);
    if (typeof gl.drawElementsInstanced === 'function') {
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, batch.instanceCount);
    } else {
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    store.setColorOnlyDrawBuffer(gl, false);
    gl.depthMask(true);
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
      if (this.quadIbo) gl.deleteBuffer(this.quadIbo);
      if (this.instanceVbo) gl.deleteBuffer(this.instanceVbo);
    }
    this.vao = null;
    this.quadVbo = null;
    this.quadIbo = null;
    this.instanceVbo = null;
    this.capacityInstances = 0;
  }
}
