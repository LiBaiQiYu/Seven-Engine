import { MAX_GPU_SKIN_JOINTS } from '@ure/renderer-core';
import type { CompiledGlProgram } from './gl-utils';

/**
 * GPU skinning palette uniform buffer (ADR-0108).
 *
 * A 128-joint palette needs 128 × 64 = 8 KiB, which exceeds the WebGL2 guaranteed
 * `MAX_VERTEX_UNIFORM_VECTORS` budget for plain `uniform mat4[]` arrays (256 vec4 on mobile)
 * but fits comfortably in a `std140` UBO (guaranteed minimum block size 16 KiB).
 * Binding point 1 is reserved for skinning (LightsBlock uses point 0).
 */
export const SKINNING_UBO_BINDING = 1;
export const SKINNING_UBO_FLOATS = MAX_GPU_SKIN_JOINTS * 16;

export const SKINNING_UBO_CHUNK = /* glsl */ `
#define MAX_SKIN_JOINTS ${MAX_GPU_SKIN_JOINTS}
layout(std140) uniform SkinPalette {
  mat4 u_jointMatrices[MAX_SKIN_JOINTS];
};
`;

interface SkinningUboState {
  buffer: WebGLBuffer | null;
  bound: boolean;
}

const STATES = new WeakMap<WebGL2RenderingContext, SkinningUboState>();
const BOUND_PROGRAMS = new WeakSet<WebGLProgram>();

function stateFor(gl: WebGL2RenderingContext): SkinningUboState {
  let state = STATES.get(gl);
  if (!state) {
    state = { buffer: null, bound: false };
    STATES.set(gl, state);
  }
  return state;
}

function bindBlock(gl: WebGL2RenderingContext, prog: CompiledGlProgram): void {
  if (BOUND_PROGRAMS.has(prog.program)) return;
  if (
    typeof gl.getUniformBlockIndex !== 'function' ||
    typeof gl.uniformBlockBinding !== 'function'
  ) {
    return;
  }
  const blockIndex = gl.getUniformBlockIndex(prog.program, 'SkinPalette');
  const invalid = gl.INVALID_INDEX ?? 0xffffffff;
  if (blockIndex !== invalid && blockIndex >= 0) {
    gl.uniformBlockBinding(prog.program, blockIndex, SKINNING_UBO_BINDING);
  }
  BOUND_PROGRAMS.add(prog.program);
}

function ensureBuffer(gl: WebGL2RenderingContext, state: SkinningUboState): WebGLBuffer | null {
  const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
  if (!state.buffer) {
    const buffer = gl.createBuffer();
    if (!buffer) return null;
    state.buffer = buffer;
    gl.bindBuffer(uboTarget, buffer);
    gl.bufferData(uboTarget, SKINNING_UBO_FLOATS * 4, gl.DYNAMIC_DRAW);
  }
  if (!state.bound && typeof gl.bindBufferBase === 'function') {
    gl.bindBufferBase(uboTarget, SKINNING_UBO_BINDING, state.buffer);
    state.bound = true;
  }
  return state.buffer;
}

/**
 * Ensures `SkinPalette` is bound to binding point 1 with a valid 8192-byte UBO even for
 * unskinned draws so WebGL2 never leaves it colliding with `LightsBlock` at binding point 0.
 */
export function ensureSkinningUboBound(gl: WebGL2RenderingContext, prog: CompiledGlProgram): void {
  bindBlock(gl, prog);
  ensureBuffer(gl, stateFor(gl));
}

/**
 * Uploads the active joint palette slice into the context's 128-joint UBO and binds it.
 * Null/empty poses leave the last uploaded palette intact; `u_skinningEnabled` gates use.
 */
export function uploadSkinningPalette(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  jointMatrices: Float32Array | null | undefined,
): void {
  bindBlock(gl, prog);
  const buffer = ensureBuffer(gl, stateFor(gl));
  if (!buffer || !jointMatrices || jointMatrices.length < 16) return;
  const uboTarget = gl.UNIFORM_BUFFER ?? 0x8a11;
  const clampedLen = Math.min(
    jointMatrices.length - (jointMatrices.length % 16),
    SKINNING_UBO_FLOATS,
  );
  const slice = jointMatrices.subarray(0, clampedLen);
  gl.bindBuffer(uboTarget, buffer);
  gl.bufferSubData(uboTarget, 0, slice);
}

/** Drop the buffer reference after a context loss without issuing GL calls on a lost context. */
export function invalidateSkinningUbo(gl: WebGL2RenderingContext | null): void {
  if (!gl) return;
  const state = STATES.get(gl);
  if (state) {
    state.buffer = null;
    state.bound = false;
  }
}

/** Deletes the per-context skinning UBO (call on backend dispose while the context is alive). */
export function disposeSkinningUbo(gl: WebGL2RenderingContext | null): void {
  if (!gl) return;
  const state = STATES.get(gl);
  if (!state) return;
  if (state.buffer) gl.deleteBuffer(state.buffer);
  STATES.delete(gl);
}
