import type {
  DrawPrimitiveCommand,
  DrawShadowCasterCommand,
  DrawSkyCommand,
  ShadowMapHandle,
} from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import type { GlStateAndResources } from './gl-state';
import {
  type UniformUploadScratch,
  toneMappingToInt,
  uploadDrawUniforms,
  uploadSkinningUniforms,
} from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';

function invertMat4Into(m: Float32Array, out: Float32Array): boolean {
  const m00 = m[0] ?? 0,
    m01 = m[1] ?? 0,
    m02 = m[2] ?? 0,
    m03 = m[3] ?? 0;
  const m10 = m[4] ?? 0,
    m11 = m[5] ?? 0,
    m12 = m[6] ?? 0,
    m13 = m[7] ?? 0;
  const m20 = m[8] ?? 0,
    m21 = m[9] ?? 0,
    m22 = m[10] ?? 0,
    m23 = m[11] ?? 0;
  const m30 = m[12] ?? 0,
    m31 = m[13] ?? 0,
    m32 = m[14] ?? 0,
    m33 = m[15] ?? 0;

  const b00 = m00 * m11 - m01 * m10;
  const b01 = m00 * m12 - m02 * m10;
  const b02 = m00 * m13 - m03 * m10;
  const b03 = m01 * m12 - m02 * m11;
  const b04 = m01 * m13 - m03 * m11;
  const b05 = m02 * m13 - m03 * m12;
  const b06 = m20 * m31 - m21 * m30;
  const b07 = m20 * m32 - m22 * m30;
  const b08 = m20 * m33 - m23 * m30;
  const b09 = m21 * m32 - m22 * m31;
  const b10 = m21 * m33 - m23 * m31;
  const b11 = m22 * m33 - m23 * m32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det;

  out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * inv;
  out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * inv;
  out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * inv;
  out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * inv;
  out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * inv;
  out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * inv;
  out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * inv;
  out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * inv;
  out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * inv;
  out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * inv;
  out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * inv;
  out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * inv;
  out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * inv;
  out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * inv;
  out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * inv;
  out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * inv;
  return true;
}

/**
 * Low-level WebGL2 shadow-map depth pass and fullscreen post-process pass helpers.
 * Keeps `WebGL2Backend` concise while enforcing FBO/texture feedback-loop safety.
 */

export function executeBeginShadowPass(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  shadowMap: ShadowMapHandle,
): void {
  const rec = store.shadowMaps.get(shadowMap.id);
  if (!rec) return;

  // Unbind shadow texture unit 5 to prevent WebGL2 FBO feedback loop
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, null);

  gl.bindFramebuffer(gl.FRAMEBUFFER, rec.framebuffer);
  store.boundFramebufferId = null;
  gl.viewport(0, 0, rec.resolution, rec.resolution);
  gl.colorMask(false, false, false, false);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.frontFace(gl.CCW);
  if (gl.POLYGON_OFFSET_FILL !== undefined && typeof gl.polygonOffset === 'function') {
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2.0);
  }
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);

  gl.useProgram(builtIn.shadowProgram.program);
  store.activeProgramId = builtIn.shadowProgram.id;
  store.activePipelineState = null;
}

export function executeDrawShadowCaster(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  command: DrawShadowCasterCommand,
): void {
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  const prog = builtIn.shadowProgram;
  uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_model'),
    false,
    command.modelMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
    false,
    command.lightViewProjection.elements,
  );

  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
}

export function executeEndShadowPass(gl: WebGL2RenderingContext, store: GlStateAndResources): void {
  if (gl.POLYGON_OFFSET_FILL !== undefined) {
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  gl.colorMask(true, true, true, true);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  store.boundFramebufferId = null;
  store.activePipelineState = null;
}

export function executeDrawMeshPrimitive(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  command: DrawPrimitiveCommand,
  scratch: UniformUploadScratch,
): void {
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  const program =
    command.material.shadingModel === 'unlit'
      ? builtIn.unlitProgram
      : command.material.shadingModel === 'lit-basic'
        ? builtIn.litProgram
        : builtIn.pbrProgram;

  if (store.activeProgramId !== program.id) {
    gl.useProgram(program.program);
    store.activeProgramId = program.id;
  }

  const shadowRec = command.shadowMap ? (store.shadowMaps.get(command.shadowMap.id) ?? null) : null;
  uploadDrawUniforms(
    gl,
    program,
    command,
    prim.hasSkinning,
    store.textures,
    shadowRec,
    builtIn.fallbackWhiteTex,
    scratch,
  );

  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
}

export function executeSkyPass(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  command: DrawSkyCommand,
  scratch: UniformUploadScratch,
): void {
  if (!builtIn.fullscreenVao) return;
  if (!invertMat4Into(command.camera.viewProjectionMatrix.elements, scratch.invViewProjection)) {
    return;
  }

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(false);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
  store.activePipelineState = null;

  const prog = builtIn.skyProgram;
  gl.useProgram(prog.program);
  store.activeProgramId = prog.id;

  const env = command.environment;
  const sky = env.sky;
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_invViewProjection'),
    false,
    scratch.invViewProjection,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_sunDir'),
    env.sun.direction.x,
    env.sun.direction.y,
    env.sun.direction.z,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_sunColor'),
    env.sun.color.r,
    env.sun.color.g,
    env.sun.color.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyZenith'),
    sky.zenithColor.r,
    sky.zenithColor.g,
    sky.zenithColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyHorizon'),
    sky.horizonColor.r,
    sky.horizonColor.g,
    sky.horizonColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyGround'),
    sky.groundColor.r,
    sky.groundColor.g,
    sky.groundColor.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_skyIntensity'), sky.intensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunDiscSize'), sky.sunDiscSize);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunHaloIntensity'), sky.sunHaloIntensity);
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
    command.applyOutputEncoding ? 1 : 0,
  );
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_toneMappingMode'),
    toneMappingToInt(env.postProcess.toneMapping),
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_exposure'), env.postProcess.exposure);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), env.postProcess.gamma);

  gl.bindVertexArray(builtIn.fullscreenVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
}
