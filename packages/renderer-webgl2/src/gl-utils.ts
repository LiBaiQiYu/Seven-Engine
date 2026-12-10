import { type CapabilityValue, EngineError } from '@ure/core';
import type { DepthCompare, TextureFilter, TextureWrap } from '@ure/renderer-core';

export interface CompiledGlProgram {
  readonly id: string;
  readonly program: WebGLProgram;
  readonly uniforms: Map<string, WebGLUniformLocation | null>;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string,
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
  const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS) as boolean;
  if (!ok) {
    const info = gl.getShaderInfoLog(shader) ?? 'unknown compile error';
    gl.deleteShader(shader);
    throw new EngineError(`Shader compile error in "${label}": ${info}`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }
  return shader;
}

export function compileGlProgram(
  gl: WebGL2RenderingContext,
  id: string,
  vertexSource: string,
  fragmentSource: string,
): CompiledGlProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource, `${id}:vs`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, `${id}:fs`);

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
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  const ok = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean;
  if (!ok) {
    const info = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new EngineError(`Program link error in "${id}": ${info}`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName: 'renderer-webgl2',
    });
  }

  return { id, program, uniforms: new Map() };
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

  return {
    shadingLanguage: 'GLSL ES 3.00',
    instancing: true,
    renderTargets: true,
    floatColorBuffer: hasFloatColorBuffer,
    anisotropicFiltering: hasAnisotropy,
    gpuTimerQuery: hasGpuTimerQuery,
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
