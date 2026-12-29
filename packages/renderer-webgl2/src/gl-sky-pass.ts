import type { DrawSkyCommand } from '@ure/renderer-core/contract';
import {
  getSkySeascape,
  getSkySingularity,
  packDiskDensity,
  packKerrVolume,
} from '@ure/renderer-core/experimental';
import type { GlBuiltInResources } from './gl-programs';
import type { GlStateAndResources } from './gl-state';
import { type UniformUploadScratch, toneMappingToInt } from './gl-uniforms';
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

/** Procedural atmospheric sky dome fullscreen pass (WebGL2, ADR-0008). */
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
  const lens = getSkySingularity(sky);
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_lens'),
    lens?.aspect ?? 0,
    lens?.centerX ?? 0,
    lens?.centerY ?? 0,
    lens?.radius ?? 0,
  );
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_flow'),
    lens?.angle ?? 0,
    lens?.seconds ?? 0,
    lens?.drift ?? 0,
    lens?.strength ?? 0,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_spin'), lens?.spin ?? 0);
  const hasDisk = packKerrVolume(scratch.disk, 0, lens?.volume, lens?.intensity)
    ? 2
    : packDiskDensity(scratch.disk, 0, lens?.density)
      ? 1
      : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasDisk'), hasDisk);
  if (hasDisk) gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_disk[0]'), scratch.disk);
  const sea = getSkySeascape(sky);
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_seascape'),
    sea?.aspect ?? 0,
    sea?.horizon ?? 0,
    sea?.sunX ?? 0,
    sea?.sunHeight ?? 0,
  );
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_travel'), sea?.seconds ?? 0, sea?.drift ?? 0);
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
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_cloudsEnabled'), sky.cloudsEnabled ? 1 : 0);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudCoverage'), sky.cloudCoverage ?? 0.48);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudDensity'), sky.cloudDensity ?? 0.95);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudSpeed'), sky.cloudSpeed ?? 0.45);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudTime'), sky.cloudTime ?? 0);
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
