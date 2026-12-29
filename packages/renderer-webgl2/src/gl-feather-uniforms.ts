import type { Material } from '@ure/renderer-core/material';
import { getFeatherParams } from '@ure/renderer-core/experimental';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Uploads procedural feather uniforms (shared by the visible and shadow programs).
 * All array uniforms use explicit `[0]` locations so WebGL2 resolves them reliably.
 */
export function uploadFeatherUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  mat: Material,
): void {
  const f = getFeatherParams(mat);
  if (!f) return;
  const u = (name: string) => getCachedUniformLocation(gl, prog, name);
  gl.uniform4f(u('u_featherParams'), f.fluff, f.gorget, f.crest, f.flash);
  gl.uniform1fv(u('u_featherLift[0]'), f.lift);
  gl.uniform4f(u('u_featherWing'), f.wingSpread[0], f.wingSpread[1], f.wingLift[0], f.wingLift[1]);
  gl.uniform4f(u('u_featherWingOut'), f.wingOut[0], f.wingOut[1], f.wingOut[2], f.wingOut[3]);
  gl.uniform3f(u('u_featherPivot'), f.wingPivot[0], f.wingPivot[1], f.wingPivot[2]);
  gl.uniform3f(u('u_featherSpan'), f.wingSpan[0], f.wingSpan[1], f.wingSpan[2]);
  gl.uniform3f(u('u_featherChord'), f.wingChord[0], f.wingChord[1], f.wingChord[2]);
  gl.uniformMatrix3fv(u('u_featherPal[0]'), false, f.palette);
  gl.uniform1f(u('u_featherFlash'), f.flash);
  gl.uniform1f(u('u_featherGlint'), f.glint);
}
