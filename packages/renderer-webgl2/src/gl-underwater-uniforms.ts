import type { PostProcessUnderwaterInput } from '@ure/renderer-core';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const sInvScratch = new Float32Array(16);

/** Zero-GC column-major 4x4 matrix inverse for depth world-position reconstruction. */
export function invertColumnMajorMat4(m: Float32Array, out: Float32Array): boolean {
  const n11 = m[0] ?? 0;
  const n21 = m[1] ?? 0;
  const n31 = m[2] ?? 0;
  const n41 = m[3] ?? 0;
  const n12 = m[4] ?? 0;
  const n22 = m[5] ?? 0;
  const n32 = m[6] ?? 0;
  const n42 = m[7] ?? 0;
  const n13 = m[8] ?? 0;
  const n23 = m[9] ?? 0;
  const n33 = m[10] ?? 0;
  const n43 = m[11] ?? 0;
  const n14 = m[12] ?? 0;
  const n24 = m[13] ?? 0;
  const n34 = m[14] ?? 0;
  const n44 = m[15] ?? 0;

  const t11 =
    n23 * n34 * n42 -
    n24 * n33 * n42 +
    n24 * n32 * n43 -
    n22 * n34 * n43 -
    n23 * n32 * n44 +
    n22 * n33 * n44;
  const t12 =
    n14 * n33 * n42 -
    n13 * n34 * n42 -
    n14 * n32 * n43 +
    n12 * n34 * n43 +
    n13 * n32 * n44 -
    n12 * n33 * n44;
  const t13 =
    n13 * n24 * n42 -
    n14 * n23 * n42 +
    n14 * n22 * n43 -
    n12 * n24 * n43 -
    n13 * n22 * n44 +
    n12 * n23 * n44;
  const t14 =
    n14 * n23 * n32 -
    n13 * n24 * n32 -
    n14 * n22 * n33 +
    n12 * n24 * n33 +
    n13 * n22 * n34 -
    n12 * n23 * n34;

  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (Math.abs(det) < 1e-10) {
    out.fill(0);
    out[0] = out[5] = out[10] = out[15] = 1;
    return false;
  }
  const inv = 1 / det;
  out[0] = t11 * inv;
  out[1] =
    (n24 * n33 * n41 -
      n23 * n34 * n41 -
      n24 * n31 * n43 +
      n21 * n34 * n43 +
      n23 * n31 * n44 -
      n21 * n33 * n44) *
    inv;
  out[2] =
    (n22 * n34 * n41 -
      n24 * n32 * n41 +
      n24 * n31 * n42 -
      n21 * n34 * n42 -
      n22 * n31 * n44 +
      n21 * n32 * n44) *
    inv;
  out[3] =
    (n23 * n32 * n41 -
      n22 * n33 * n41 -
      n23 * n31 * n42 +
      n21 * n33 * n42 +
      n22 * n31 * n43 -
      n21 * n32 * n43) *
    inv;
  out[4] = t12 * inv;
  out[5] =
    (n13 * n34 * n41 -
      n14 * n33 * n41 +
      n14 * n31 * n43 -
      n11 * n34 * n43 -
      n13 * n31 * n44 +
      n11 * n33 * n44) *
    inv;
  out[6] =
    (n14 * n32 * n41 -
      n12 * n34 * n41 -
      n14 * n31 * n42 +
      n11 * n34 * n42 +
      n12 * n31 * n44 -
      n11 * n32 * n44) *
    inv;
  out[7] =
    (n12 * n33 * n41 -
      n13 * n32 * n41 +
      n13 * n31 * n42 -
      n11 * n33 * n42 -
      n12 * n31 * n43 +
      n11 * n32 * n43) *
    inv;
  out[8] = t13 * inv;
  out[9] =
    (n14 * n23 * n41 -
      n13 * n24 * n41 -
      n14 * n21 * n43 +
      n11 * n24 * n43 +
      n13 * n21 * n44 -
      n11 * n23 * n44) *
    inv;
  out[10] =
    (n12 * n24 * n41 -
      n14 * n22 * n41 +
      n14 * n21 * n42 -
      n11 * n24 * n42 -
      n12 * n21 * n44 +
      n11 * n22 * n44) *
    inv;
  out[11] =
    (n13 * n22 * n41 -
      n12 * n23 * n41 -
      n13 * n21 * n42 +
      n11 * n23 * n42 +
      n12 * n21 * n43 -
      n11 * n22 * n43) *
    inv;
  out[12] = t14 * inv;
  out[13] =
    (n13 * n24 * n31 -
      n14 * n23 * n31 +
      n14 * n21 * n33 -
      n11 * n24 * n33 -
      n13 * n21 * n34 +
      n11 * n23 * n34) *
    inv;
  out[14] =
    (n14 * n22 * n31 -
      n12 * n24 * n31 -
      n14 * n21 * n32 +
      n11 * n24 * n32 +
      n12 * n21 * n34 -
      n11 * n22 * n34) *
    inv;
  out[15] =
    (n12 * n23 * n31 -
      n13 * n22 * n31 +
      n13 * n21 * n32 -
      n11 * n23 * n32 -
      n12 * n21 * n33 +
      n11 * n22 * n33) *
    inv;
  return true;
}

/** Upload uniforms for `UNDERWATER_POST_FRAGMENT_SHADER` (ADR-0017). */
export function uploadUnderwaterUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  input: PostProcessUnderwaterInput,
  hasDepth: boolean,
): void {
  const { config, camera, sun } = input;
  invertColumnMajorMat4(camera.viewProjectionMatrix.elements, sInvScratch);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_invViewProjection'),
    false,
    sInvScratch,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_cameraPos'),
    camera.worldPosition.x,
    camera.worldPosition.y,
    camera.worldPosition.z,
  );
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_cameraNearFar'), camera.near, camera.far);
  const isOrtho = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_isOrtho'), isOrtho);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneDepth'), hasDepth ? 1 : 0);

  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_sunDir'),
    sun.direction.x,
    sun.direction.y,
    sun.direction.z,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_sunColor'),
    sun.color.r,
    sun.color.g,
    sun.color.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunIntensity'), sun.intensity);

  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_waterLevel'), config.waterLevel);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_submersion'), config.submersion);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_time'), config.time);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_fogColor'),
    config.fogColor.r,
    config.fogColor.g,
    config.fogColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_deepColor'),
    config.deepColor.r,
    config.deepColor.g,
    config.deepColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_absorptionRgb'),
    config.absorptionRgb[0],
    config.absorptionRgb[1],
    config.absorptionRgb[2],
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_fogDensity'), config.fogDensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsIntensity'), config.causticsIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsScale'), config.causticsScale);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsSpeed'), config.causticsSpeed);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunShaftIntensity'), config.sunShaftIntensity);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_distortionStrength'),
    config.distortionStrength,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_vignette'), config.vignette);
}
