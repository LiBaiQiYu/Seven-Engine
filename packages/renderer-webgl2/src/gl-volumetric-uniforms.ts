import { MAX_LOCAL_FOG_VOLUMES, type PostProcessVolumetricInput } from '@ure/renderer-core';
import type { GlBuiltInResources } from './gl-programs';
import { getCachedUniformLocation } from './gl-utils';

const sVolCenterShape = new Float32Array(MAX_LOCAL_FOG_VOLUMES * 4);
const sVolHalfExtentsSoft = new Float32Array(MAX_LOCAL_FOG_VOLUMES * 4);
const sVolScale = new Float32Array(MAX_LOCAL_FOG_VOLUMES * 2);
const sVolTint = new Float32Array(MAX_LOCAL_FOG_VOLUMES * 3);
const sIdentityMat4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Upload volumetric single-scattering raymarch, CSM/shadow, and local fog volume uniforms (zero GC). */
export function uploadVolumetricRaymarchUniforms(
  gl: WebGL2RenderingContext,
  prog: GlBuiltInResources['volRaymarchProgram'],
  input: PostProcessVolumetricInput,
  invViewProj: Float32Array,
  hasShadowTex: boolean,
): void {
  const { camera, environment, config, csm, lightViewProjection } = input;
  const sun = environment.sun;
  const vm = camera.viewMatrix.elements;
  const loc = (name: string) => getCachedUniformLocation(gl, prog, name);

  gl.uniformMatrix4fv(loc('u_invViewProjection'), false, invViewProj);
  gl.uniform3f(
    loc('u_cameraPos'),
    camera.worldPosition.x,
    camera.worldPosition.y,
    camera.worldPosition.z,
  );
  gl.uniform2f(loc('u_cameraNearFar'), camera.near, camera.far);
  gl.uniform4f(loc('u_viewRow2'), vm[2] ?? 0, vm[6] ?? 0, vm[10] ?? 1, vm[14] ?? 0);
  gl.uniform3f(loc('u_sunDir'), sun.direction.x, sun.direction.y, sun.direction.z);
  gl.uniform3f(loc('u_sunColor'), sun.color.r, sun.color.g, sun.color.b);
  gl.uniform1f(loc('u_sunIntensity'), sun.intensity);
  gl.uniform3f(loc('u_fogColor'), config.fogColor.r, config.fogColor.g, config.fogColor.b);

  const shadowOn = hasShadowTex && environment.shadows.enabled;
  gl.uniform1i(loc('u_shadowEnabled'), shadowOn ? 1 : 0);
  gl.uniformMatrix4fv(
    loc('u_lightViewProjection'),
    false,
    lightViewProjection ? lightViewProjection.elements : sIdentityMat4,
  );
  const useCsm = shadowOn && csm !== null && csm.cascadeCount > 1;
  gl.uniform1i(loc('u_csmCascadeCount'), useCsm ? csm.cascadeCount : 1);
  if (useCsm) {
    gl.uniformMatrix4fv(loc('u_csmMatrices[0]'), false, csm.matrices);
    gl.uniform4f(
      loc('u_csmSplits'),
      csm.splitDepths[0] ?? 15,
      csm.splitDepths[1] ?? 35,
      csm.splitDepths[2] ?? 65,
      csm.splitDepths[3] ?? 120,
    );
  }
  gl.uniform1f(loc('u_shadowBias'), environment.shadows.bias);

  gl.uniform1f(loc('u_density'), config.density);
  gl.uniform1f(loc('u_baseHeight'), config.baseHeight);
  gl.uniform1f(loc('u_heightFalloff'), config.heightFalloff);
  gl.uniform1f(loc('u_heightFloor'), config.heightFloor);
  gl.uniform1f(loc('u_maxDistance'), config.maxDistance);
  gl.uniform1f(loc('u_farHazeDensity'), config.farHazeDensity);
  gl.uniform1f(loc('u_sunScattering'), config.sunScattering);
  gl.uniform1f(loc('u_ambientIntensity'), config.ambientIntensity);
  gl.uniform3f(
    loc('u_anisotropy'),
    config.anisotropyForward,
    config.anisotropyBack,
    config.phaseClamp,
  );
  gl.uniform1f(loc('u_nearBoost'), config.nearBoost);
  gl.uniform1i(loc('u_steps'), config.steps);

  let activeVols = 0;
  for (let i = 0; i < config.volumes.length && activeVols < MAX_LOCAL_FOG_VOLUMES; i++) {
    const vol = config.volumes[i];
    if (!vol || !vol.enabled) continue;
    const b4 = activeVols * 4;
    sVolCenterShape[b4] = vol.center.x;
    sVolCenterShape[b4 + 1] = vol.center.y;
    sVolCenterShape[b4 + 2] = vol.center.z;
    sVolCenterShape[b4 + 3] = vol.shape === 'sphere' ? 1 : 0;
    sVolHalfExtentsSoft[b4] = vol.halfExtents.x;
    sVolHalfExtentsSoft[b4 + 1] = vol.halfExtents.y;
    sVolHalfExtentsSoft[b4 + 2] = vol.halfExtents.z;
    sVolHalfExtentsSoft[b4 + 3] = vol.edgeSoftness;
    sVolScale[activeVols * 2] = vol.densityMultiplier;
    sVolScale[activeVols * 2 + 1] = vol.ambientScale;
    const b3 = activeVols * 3;
    sVolTint[b3] = vol.tint.r;
    sVolTint[b3 + 1] = vol.tint.g;
    sVolTint[b3 + 2] = vol.tint.b;
    activeVols++;
  }
  gl.uniform1i(loc('u_volCount'), activeVols);
  if (activeVols > 0) {
    gl.uniform4fv(loc('u_volCenterShape[0]'), sVolCenterShape);
    gl.uniform4fv(loc('u_volHalfExtentsSoft[0]'), sVolHalfExtentsSoft);
    gl.uniform2fv(loc('u_volScale[0]'), sVolScale);
    gl.uniform3fv(loc('u_volTint[0]'), sVolTint);
  }
}
