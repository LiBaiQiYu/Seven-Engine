import { EngineError } from '@ure/core';

/**
 * WebGL2 Transform Feedback GPU Particle Simulation Prototype (URE-TD-001 §14 & §23 M5, ADR-0009).
 * Strictly adheres to WebGL2 capabilities (no Compute Shader): advances particle position,
 * velocity, and age in parallel on the GPU using Ping-Pong VBOs + `RASTERIZER_DISCARD`.
 *
 * Interleaved particle state layout (8 floats = 32 bytes per particle):
 * `[posX, posY, posZ, velX, velY, velZ, age, maxLife]`
 */

export const TF_PARTICLE_STRIDE_FLOATS = 8;
const TF_STRIDE_BYTES = TF_PARTICLE_STRIDE_FLOATS * 4;

export const TF_PARTICLE_UPDATE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_vel;
layout(location = 2) in vec2 a_life;

uniform float u_dt;
uniform vec3 u_gravity;
uniform vec3 u_origin;
uniform float u_floorY;
uniform float u_restitution;

out vec3 v_pos;
out vec3 v_vel;
out vec2 v_life;

void main() {
  float age = a_life.x + u_dt;
  float maxLife = max(a_life.y, 0.1);
  if (age >= maxLife) {
    // Respawn deterministically near emitter origin using gl_VertexID hash
    float fid = float(gl_VertexID);
    float angle = fract(sin(fid * 12.9898) * 43758.5453) * 6.283185;
    float spd = 1.5 + fract(sin(fid * 78.233) * 43758.5453) * 3.0;
    v_pos = u_origin;
    v_vel = vec3(cos(angle) * 0.9, spd, sin(angle) * 0.9);
    v_life = vec2(mod(age, maxLife), maxLife);
    return;
  }

  vec3 vel = a_vel + u_gravity * u_dt;
  vec3 pos = a_pos + vel * u_dt;
  if (pos.y < u_floorY) {
    pos.y = u_floorY;
    if (vel.y < 0.0) {
      vel.y = -vel.y * u_restitution;
      vel.xz *= 0.8;
    }
  }
  v_pos = pos;
  v_vel = vel;
  v_life = vec2(age, maxLife);
}
`;

export const TF_PARTICLE_UPDATE_FS = `#version 300 es
precision highp float;
out vec4 outColor;
void main() {
  outColor = vec4(0.0);
}
`;

export interface TransformFeedbackStepParams {
  readonly deltaTime: number;
  readonly gravity?: readonly [number, number, number] | undefined;
  readonly origin?: readonly [number, number, number] | undefined;
  readonly floorY?: number | undefined;
  readonly restitution?: number | undefined;
}

export class WebGL2TransformFeedbackParticles {
  public readonly particleCount: number;
  private readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private vaoA: WebGLVertexArrayObject | null = null;
  private vaoB: WebGLVertexArrayObject | null = null;
  private vboA: WebGLBuffer | null = null;
  private vboB: WebGLBuffer | null = null;
  private tf: WebGLTransformFeedback | null = null;
  private readIndex: 0 | 1 = 0;
  private disposed = false;

  public constructor(gl: WebGL2RenderingContext, initialState: Float32Array) {
    this.gl = gl;
    this.particleCount = Math.floor(initialState.length / TF_PARTICLE_STRIDE_FLOATS);
    if (this.particleCount <= 0) {
      throw new EngineError('TransformFeedbackParticles requires at least 1 particle.', {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'renderer-webgl2',
      });
    }
    this.program = this.compileTransformFeedbackProgram(gl);
    this.vboA = gl.createBuffer();
    this.vboB = gl.createBuffer();
    this.vaoA = gl.createVertexArray();
    this.vaoB = gl.createVertexArray();
    if (!this.vboA || !this.vboB || !this.vaoA || !this.vaoB) {
      this.dispose();
      throw new EngineError('Failed to allocate WebGL2 Transform Feedback buffers.', {
        code: 'MODULE_INITIALIZATION_FAILED',
        moduleName: 'renderer-webgl2',
      });
    }
    this.tf =
      typeof gl.createTransformFeedback === 'function' ? gl.createTransformFeedback() : null;

    this.initBufferAndVao(gl, this.vaoA, this.vboA, initialState);
    this.initBufferAndVao(gl, this.vaoB, this.vboB, initialState);
  }

  public getActiveBuffer(): WebGLBuffer | null {
    return this.readIndex === 0 ? this.vboA : this.vboB;
  }

  public step(params: TransformFeedbackStepParams): void {
    if (this.disposed || !this.program || !this.vaoA || !this.vaoB || !this.vboA || !this.vboB) {
      return;
    }
    const gl = this.gl;
    const srcVao = this.readIndex === 0 ? this.vaoA : this.vaoB;
    const dstVbo = this.readIndex === 0 ? this.vboB : this.vboA;
    const g = params.gravity ?? [0, -9.81, 0];
    const o = params.origin ?? [0, 0.5, 0];

    gl.useProgram(this.program);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_dt'), Math.max(0, params.deltaTime));
    gl.uniform3f(gl.getUniformLocation(this.program, 'u_gravity'), g[0], g[1], g[2]);
    gl.uniform3f(gl.getUniformLocation(this.program, 'u_origin'), o[0], o[1], o[2]);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_floorY'), params.floorY ?? 0);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_restitution'), params.restitution ?? 0.5);

    gl.bindVertexArray(srcVao);
    if (this.tf && typeof gl.bindTransformFeedback === 'function') {
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tf);
    }
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, dstVbo);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.particleCount);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    if (this.tf && typeof gl.bindTransformFeedback === 'function') {
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    }
    gl.bindVertexArray(null);

    this.readIndex = this.readIndex === 0 ? 1 : 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (this.vaoA) gl.deleteVertexArray(this.vaoA);
    if (this.vaoB) gl.deleteVertexArray(this.vaoB);
    if (this.vboA) gl.deleteBuffer(this.vboA);
    if (this.vboB) gl.deleteBuffer(this.vboB);
    if (this.tf && typeof gl.deleteTransformFeedback === 'function') {
      gl.deleteTransformFeedback(this.tf);
    }
    if (this.program) gl.deleteProgram(this.program);
    this.vaoA = null;
    this.vaoB = null;
    this.vboA = null;
    this.vboB = null;
    this.tf = null;
    this.program = null;
  }

  private initBufferAndVao(
    gl: WebGL2RenderingContext,
    vao: WebGLVertexArrayObject,
    vbo: WebGLBuffer,
    data: Float32Array,
  ): void {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, TF_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, TF_STRIDE_BYTES, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, TF_STRIDE_BYTES, 24);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private compileTransformFeedbackProgram(gl: WebGL2RenderingContext): WebGLProgram {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (prog) gl.deleteProgram(prog);
      throw new EngineError('Failed to allocate Transform Feedback shader program.', {
        code: 'MODULE_INITIALIZATION_FAILED',
        moduleName: 'renderer-webgl2',
      });
    }
    gl.shaderSource(vs, TF_PARTICLE_UPDATE_VS);
    gl.compileShader(vs);
    gl.shaderSource(fs, TF_PARTICLE_UPDATE_FS);
    gl.compileShader(fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.transformFeedbackVaryings(prog, ['v_pos', 'v_vel', 'v_life'], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }
}
