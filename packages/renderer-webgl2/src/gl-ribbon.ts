import { type DrawRibbonsCommand, RIBBON_VERTEX_FLOATS } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlStateAndResources } from './gl-state';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const VERTEX_STRIDE_BYTES = RIBBON_VERTEX_FLOATS * 4; // 48 bytes = 3 vec4 attributes

/**
 * Persistent WebGL2 camera-facing HDR ribbon/trail renderer (`gl.drawArrays(gl.TRIANGLES)`).
 * Renders jagged lightning bolts, forked arcs, fireball trails & weapon slashes in 1 draw call.
 */
export class GlRibbonRenderer {
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private capacityVertices = 0;

  public initialize(gl: WebGL2RenderingContext): void {
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    if (!this.vao || !this.vbo) return;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    this.capacityVertices = 512;
    gl.bufferData(gl.ARRAY_BUFFER, this.capacityVertices * VERTEX_STRIDE_BYTES, gl.DYNAMIC_DRAW);

    // 3 vec4 vertex attributes: posWidth(0), tangentUv(1), color(2)
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, VERTEX_STRIDE_BYTES, i * 16);
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawRibbonsCommand,
    fallbackWhite: GlTextureRecord,
  ): void {
    const { batch, camera, environment, applyOutputEncoding } = command;
    if (!this.vao || !this.vbo || batch.vertexCount < 3) return;

    const floatCount = batch.vertexCount * RIBBON_VERTEX_FLOATS;
    if (batch.vertices.length < floatCount) return;
    const uploadSlice =
      batch.vertices.length === floatCount
        ? batch.vertices
        : batch.vertices.subarray(0, floatCount);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    if (batch.vertexCount > this.capacityVertices) {
      this.capacityVertices = Math.max(batch.vertexCount, this.capacityVertices * 2);
      gl.bufferData(gl.ARRAY_BUFFER, this.capacityVertices * VERTEX_STRIDE_BYTES, gl.DYNAMIC_DRAW);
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
    const isPremul = batch.blendMode === 'premultiplied';
    if (isPremul) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else if (batch.blendMode === 'alpha') {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    }
    store.activePipelineState = null;

    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
    gl.uniformMatrix4fv(loc('u_viewProjection'), false, camera.viewProjectionMatrix.elements);
    gl.uniform3f(
      loc('u_cameraPos'),
      camera.worldPosition.x,
      camera.worldPosition.y,
      camera.worldPosition.z,
    );
    gl.uniform1f(loc('u_coreSharpness'), batch.coreSharpness ?? 5.5);
    gl.uniform1f(loc('u_coreIntensity'), batch.coreIntensity ?? 3.2);
    gl.uniform1f(loc('u_time'), batch.time ?? 0);
    gl.uniform1i(loc('u_premultiplied'), isPremul ? 1 : 0);

    const depthCopyRec = command.sceneDepthCopy
      ? (store.framebuffers.get(command.sceneDepthCopy.id) ?? null)
      : null;
    const depthTex = depthCopyRec?.depthTexture ?? null;
    const softDist = batch.softFadeDistance ?? 0;
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, depthTex ?? fallbackWhite.texture);
    gl.uniform1i(loc('u_sceneDepth'), 8);
    gl.uniform1i(loc('u_hasSceneDepth'), depthTex && softDist > 0.001 ? 1 : 0);
    gl.uniform1f(loc('u_softFadeDistance'), softDist);
    gl.uniform2f(
      loc('u_viewportSize'),
      command.viewportPhysicalWidth ?? depthCopyRec?.width ?? 1,
      command.viewportPhysicalHeight ?? depthCopyRec?.height ?? 1,
    );
    gl.uniform2f(loc('u_cameraNearFar'), camera.near, camera.far);
    const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    gl.uniform1i(loc('u_isOrtho'), isOrtho);

    gl.uniform1i(loc('u_applyOutputEncoding'), applyOutputEncoding ? 1 : 0);
    gl.uniform1i(loc('u_toneMappingMode'), toneMappingToInt(environment.postProcess.toneMapping));
    gl.uniform1f(loc('u_exposure'), environment.postProcess.exposure);
    gl.uniform1f(loc('u_gamma'), environment.postProcess.gamma);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, batch.vertexCount);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    store.setColorOnlyDrawBuffer(gl, false);
    gl.depthMask(true);
  }

  public dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.vbo) gl.deleteBuffer(this.vbo);
    }
    this.vao = null;
    this.vbo = null;
    this.capacityVertices = 0;
  }
}
