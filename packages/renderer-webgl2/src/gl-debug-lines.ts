import { DEBUG_LINE_FLOATS, type DrawDebugLinesCommand } from '@ure/renderer-core';
import type { GlStateAndResources } from './gl-state';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const VERTEX_STRIDE_BYTES = DEBUG_LINE_FLOATS * 4; // 28 bytes: vec3 pos + vec4 color

/**
 * Persistent single-draw-call 3D debug wireframe renderer (`gl.LINES`).
 * Supports dynamic VBO growth, optional depth testing, and clean disposal.
 */
export class GlDebugLineRenderer {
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

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 12);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  public draw(
    gl: WebGL2RenderingContext,
    store: GlStateAndResources,
    prog: CompiledGlProgram,
    command: DrawDebugLinesCommand,
  ): void {
    const { batch, camera } = command;
    if (!this.vao || !this.vbo || batch.vertexCount < 2) return;

    const floatCount = batch.vertexCount * DEBUG_LINE_FLOATS;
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

    if (batch.depthTest === false) {
      gl.disable(gl.DEPTH_TEST);
    } else {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
    }
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    store.setColorOnlyDrawBuffer(gl, true);
    store.activePipelineState = null;

    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }

    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      camera.viewProjectionMatrix.elements,
    );

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.LINES, 0, batch.vertexCount);
    gl.bindVertexArray(null);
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
