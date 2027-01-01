import { type CapabilityValue, EngineError } from '@ure/core';
import type { DepthCompare, TextureFilter, TextureWrap } from '@ure/renderer-core';

export interface CompiledGlProgram {
  readonly id: string;
  readonly program: WebGLProgram;
  readonly uniforms: Map<string, WebGLUniformLocation | null>;
  readonly samplerUnits: Map<string, number>;
  lastOverlayFrameId: number;
  lastSkinEnabled: number;
}

/** Pending WebGL2 program object whose status is finalized with `completeGlProgram`. */
export interface PendingGlProgram {
  readonly id: string;
  readonly program: WebGLProgram;
  readonly vertexShader: WebGLShader;
  readonly fragmentShader: WebGLShader;
  readonly parallel: boolean;
}

export interface GlParallelShaderCompileSupport {
  readonly extension: WebGLShaderParallelCompileExtension;
  readonly completionStatus: number;
}

interface WebGLShaderParallelCompileExtension {
  readonly COMPLETION_STATUS_KHR?: number | undefined;
}

function createShaderObject(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string,
  deferStatusCheck: boolean,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new EngineError(`WebGL2 failed to allocate shader object "${label}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!deferStatusCheck) assertShaderCompiled(gl, shader, label);
  return shader;
}

function assertShaderCompiled(
  gl: WebGL2RenderingContext,
  shader: WebGLShader,
  label: string,
): void {
  const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS) as boolean;
  if (!ok) {
    const info = gl.getShaderInfoLog(shader) ?? 'unknown compile error';
    gl.deleteShader(shader);
    throw new EngineError(`Shader compile error in "${label}": ${info}`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
}

function assertProgramLinked(gl: WebGL2RenderingContext, program: WebGLProgram, id: string): void {
  const ok = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean;
  if (!ok) {
    const info = gl.getProgramInfoLog(program) ?? 'unknown link error';
    throw new EngineError(`Program link error in "${id}": ${info}`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
}

/** Probe `KHR_parallel_shader_compile` and return its completion query enum when usable. */
export function probeParallelShaderCompile(
  gl: WebGL2RenderingContext,
): GlParallelShaderCompileSupport | null {
  if (typeof gl.getExtension !== 'function') return null;
  const extension = gl.getExtension('KHR_parallel_shader_compile') as
    WebGLShaderParallelCompileExtension | null | undefined;
  const completionStatus = extension?.COMPLETION_STATUS_KHR;
  if (!extension || typeof completionStatus !== 'number') return null;
  return { extension, completionStatus };
}

/** Create shaders, attach them, and link a program. Parallel mode defers all status queries. */
export function beginGlProgramCompile(
  gl: WebGL2RenderingContext,
  id: string,
  vertexSource: string,
  fragmentSource: string,
  parallel = false,
): PendingGlProgram {
  const vs = createShaderObject(gl, gl.VERTEX_SHADER, vertexSource, `${id}:vs`, parallel);
  let fs: WebGLShader;
  try {
    fs = createShaderObject(gl, gl.FRAGMENT_SHADER, fragmentSource, `${id}:fs`, parallel);
  } catch (error) {
    gl.deleteShader(vs);
    throw error;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new EngineError(`WebGL2 failed to allocate program "${id}".`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  return { id, program, vertexShader: vs, fragmentShader: fs, parallel };
}

/** Check whether a pending parallel program has finished compiling and linking. */
export function isGlProgramComplete(
  gl: WebGL2RenderingContext,
  pending: PendingGlProgram,
  support: GlParallelShaderCompileSupport,
): boolean {
  if (!pending.parallel) return true;
  return Boolean(gl.getProgramParameter(pending.program, support.completionStatus));
}

/** Validate pending shader/link statuses, release shader objects, and return the program record. */
export function completeGlProgram(
  gl: WebGL2RenderingContext,
  pending: PendingGlProgram,
): CompiledGlProgram {
  try {
    if (pending.parallel) {
      assertShaderCompiled(gl, pending.vertexShader, `${pending.id}:vs`);
      assertShaderCompiled(gl, pending.fragmentShader, `${pending.id}:fs`);
    }
    assertProgramLinked(gl, pending.program, pending.id);
    return {
      id: pending.id,
      program: pending.program,
      uniforms: new Map(),
      samplerUnits: new Map(),
      lastOverlayFrameId: -1,
      lastSkinEnabled: -1,
    };
  } catch (error) {
    gl.deleteProgram(pending.program);
    throw error;
  } finally {
    gl.deleteShader(pending.vertexShader);
    gl.deleteShader(pending.fragmentShader);
  }
}

/** Abandon a pending program without status checks (context loss, abort, or disposal). */
export function abandonPendingGlProgram(
  gl: WebGL2RenderingContext,
  pending: PendingGlProgram,
): void {
  gl.deleteProgram(pending.program);
  gl.deleteShader(pending.vertexShader);
  gl.deleteShader(pending.fragmentShader);
}

export function compileGlProgram(
  gl: WebGL2RenderingContext,
  id: string,
  vertexSource: string,
  fragmentSource: string,
): CompiledGlProgram {
  return completeGlProgram(gl, beginGlProgramCompile(gl, id, vertexSource, fragmentSource, false));
}

export function getCachedUniformLocation(
  gl: WebGL2RenderingContext,
  compiled: CompiledGlProgram,
  name: string,
): WebGLUniformLocation | null {
  let loc = compiled.uniforms.get(name);
  if (loc === undefined) {
    loc = gl.getUniformLocation(compiled.program, name);
    compiled.uniforms.set(name, loc);
  }
  return loc;
}

export function probeWebGL2Capabilities(
  gl: WebGL2RenderingContext,
): Readonly<Record<string, CapabilityValue>> {
  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 2048);
  const maxVertexAttribs = Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) ?? 16);
  const maxColorAttachments = Number(gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) ?? 4);
  const maxUniformBufferBindings = Number(gl.getParameter(gl.MAX_UNIFORM_BUFFER_BINDINGS) ?? 24);
  const hasFloatColorBuffer = gl.getExtension('EXT_color_buffer_float') !== null;
  const hasAnisotropy = gl.getExtension('EXT_texture_filter_anisotropic') !== null;
  const hasGpuTimerQuery = gl.getExtension('EXT_disjoint_timer_query_webgl2') !== null;
  const parallelExtension = gl.getExtension('KHR_parallel_shader_compile') as
    { readonly COMPLETION_STATUS_KHR?: unknown } | null | undefined;
  const hasParallelShaderCompile = typeof parallelExtension?.COMPLETION_STATUS_KHR === 'number';

  return {
    shadingLanguage: 'GLSL ES 3.00',
    instancing: true,
    renderTargets: true,
    floatColorBuffer: hasFloatColorBuffer,
    anisotropicFiltering: hasAnisotropy,
    gpuTimerQuery: hasGpuTimerQuery,
    parallelShaderCompile: hasParallelShaderCompile,
    lazyShaderCompilation: true,
    maxTextureSize,
    maxVertexAttribs,
    maxColorAttachments,
    maxUniformBufferBindings,
  };
}

export function toGlTopology(
  gl: WebGL2RenderingContext,
  topology: 'triangles' | 'lines' | 'line-strip' | 'points',
): number {
  switch (topology) {
    case 'lines':
      return gl.LINES;
    case 'line-strip':
      return gl.LINE_STRIP;
    case 'points':
      return gl.POINTS;
    case 'triangles':
    default:
      return gl.TRIANGLES;
  }
}

export function toGlDepthFunc(gl: WebGL2RenderingContext, compare: DepthCompare): number {
  switch (compare) {
    case 'lequal':
      return gl.LEQUAL;
    case 'always':
      return gl.ALWAYS;
    case 'never':
      return gl.NEVER;
    case 'less':
    default:
      return gl.LESS;
  }
}

export function toGlMinFilter(gl: WebGL2RenderingContext, filter: TextureFilter): number {
  switch (filter) {
    case 'nearest':
      return gl.NEAREST;
    case 'linear-mipmap-linear':
      return gl.LINEAR_MIPMAP_LINEAR;
    case 'linear':
    default:
      return gl.LINEAR;
  }
}

export function toGlWrap(gl: WebGL2RenderingContext, wrap: TextureWrap): number {
  switch (wrap) {
    case 'repeat':
      return gl.REPEAT;
    case 'mirrored-repeat':
      return gl.MIRRORED_REPEAT;
    case 'clamp-to-edge':
    default:
      return gl.CLAMP_TO_EDGE;
  }
}
