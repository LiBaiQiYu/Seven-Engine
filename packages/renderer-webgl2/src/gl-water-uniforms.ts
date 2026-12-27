import { waterDebugViewToInt, type DrawPrimitiveCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlShadowMapRecord, GlFramebufferRecord } from './gl-targets';
import { invertColumnMajorMat4 } from './gl-underwater-uniforms';
import { toneMappingToInt } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

const sInvViewProj = new Float32Array(16);

/** Upload uniforms & textures (units 1, 6, 7, 8, 9) for `WATER_VERTEX_SHADER` / `WATER_FRAGMENT_SHADER` (ADR-0017). */
export function uploadWaterUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  cmd: DrawPrimitiveCommand,
  textures: ReadonlyMap<string, GlTextureRecord>,
  sceneCopy: GlFramebufferRecord | null,
  fallbackWhite: GlTextureRecord,
  shadowRec: GlShadowMapRecord | null = null,
): void {
  const mat = cmd.material;
  const w = mat.water;
  const env = cmd.environment;
  if (!w) return;

  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_model'),
    false,
    cmd.modelMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewProjection'),
    false,
    cmd.camera.viewProjectionMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewMatrix'),
    false,
    cmd.camera.viewMatrix.elements,
  );
  invertColumnMajorMat4(cmd.camera.viewProjectionMatrix.elements, sInvViewProj);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_invViewProjection'),
    false,
    sInvViewProj,
  );

  const camPos = cmd.camera.worldPosition;
  gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_cameraPos'), camPos.x, camPos.y, camPos.z);
  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_cameraNearFar'),
    cmd.camera.near,
    cmd.camera.far,
  );
  const isOrtho = Math.abs((cmd.camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_isOrtho'), isOrtho);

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
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sunIntensity'), env.sun.intensity);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyZenith'),
    env.sky.zenithColor.r,
    env.sky.zenithColor.g,
    env.sky.zenithColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyHorizon'),
    env.sky.horizonColor.r,
    env.sky.horizonColor.g,
    env.sky.horizonColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_skyGround'),
    env.sky.groundColor.r,
    env.sky.groundColor.g,
    env.sky.groundColor.b,
  );
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_cloudsEnabled'),
    env.sky.cloudsEnabled ? 1 : 0,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_cloudCoverage'),
    env.sky.cloudCoverage ?? 0.48,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudDensity'), env.sky.cloudDensity ?? 0.95);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudSpeed'), env.sky.cloudSpeed ?? 0.45);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cloudTime'), env.sky.cloudTime ?? 0);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_ambientSky'),
    env.ambient.skyColor.r,
    env.ambient.skyColor.g,
    env.ambient.skyColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_ambientGround'),
    env.ambient.groundColor.r,
    env.ambient.groundColor.g,
    env.ambient.groundColor.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_ambientIntensity'), env.ambient.intensity);

  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_waterTime'), w.time);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_waterfallMode'), w.waterfallMode ? 1 : 0);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_waterfallFlowSpeed'), w.waterfallFlowSpeed);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_waterfallFoamIntensity'),
    w.waterfallFoamIntensity,
  );
  gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_gerstnerWaves'), w.gerstnerWaves);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_horizonFade'), w.horizonFade ?? 0);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_unitsPerMeter'),
    Math.max(0.0001, w.unitsPerMeter ?? 1),
  );
  gl.uniform4fv(getCachedUniformLocation(gl, prog, 'u_gerstnerParams'), w.gerstnerParams);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shoreWaveDamping'), w.shoreWaveDamping);

  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_shallowColor'),
    w.shallowColor.r,
    w.shallowColor.g,
    w.shallowColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_deepColor'),
    w.deepColor.r,
    w.deepColor.g,
    w.deepColor.b,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_absorptionRgb'),
    w.absorptionRgb[0],
    w.absorptionRgb[1],
    w.absorptionRgb[2],
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_waterIor'), w.ior);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_fresnelF0'), w.fresnelF0);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_fresnelPower'), w.fresnelPower);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_refractionStrength'), w.refractionStrength);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_chromaticDispersion'), w.chromaticDispersion);

  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_normalDetailScaleA'), w.normalDetailScaleA);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_normalDetailScaleB'), w.normalDetailScaleB);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_normalDetailStrength'),
    w.normalDetailStrength,
  );
  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_normalScrollA'),
    w.normalScrollA[0],
    w.normalScrollA[1],
  );
  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_normalScrollB'),
    w.normalScrollB[0],
    w.normalScrollB[1],
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_normalScale'), mat.normalScale);

  const normTex = mat.normalTexture ? (textures.get(mat.normalTexture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, normTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_normalMap'), 1);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasNormalMap'), normTex ? 1 : 0);

  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsScale'), w.causticsScale);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsIntensity'), w.causticsIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsSpeed'), w.causticsSpeed);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_causticsDepthFade'), w.causticsDepthFade);

  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_foamColor'),
    w.foamColor.r,
    w.foamColor.g,
    w.foamColor.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foamCrestThreshold'), w.foamCrestThreshold);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foamCrestIntensity'), w.foamCrestIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foamShoreWidth'), w.foamShoreWidth);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foamShoreIntensity'), w.foamShoreIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_foamNoiseScale'), w.foamNoiseScale);

  const ov = env.worldOverlay;
  const ovTex = ov.enabled && ov.texture ? (textures.get(ov.texture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE0 + 6);
  gl.bindTexture(gl.TEXTURE_2D, ovTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_worldOverlayMap'), 6);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_worldOverlayEnabled'), ovTex ? 1 : 0);
  if (ovTex) {
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_worldOverlayBounds'),
      ov.minX,
      ov.minZ,
      1 / Math.max(1e-3, ov.sizeX),
      1 / Math.max(1e-3, ov.sizeZ),
    );
    gl.uniform1f(
      getCachedUniformLocation(gl, prog, 'u_worldOverlayMinBrightness'),
      ov.minBrightness,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_worldOverlayDesaturation'), ov.desaturation);
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_worldOverlayUnseenTint'),
      ov.unseenTint.r,
      ov.unseenTint.g,
      ov.unseenTint.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_worldOverlayHighlightColor'),
      ov.highlightColor.r,
      ov.highlightColor.g,
      ov.highlightColor.b,
    );
    gl.uniform3f(
      getCachedUniformLocation(gl, prog, 'u_worldOverlayAccentColor'),
      ov.accentColor.r,
      ov.accentColor.g,
      ov.accentColor.b,
    );
  }

  const colorCopyTex = sceneCopy?.colorTextures[0] ?? null;
  gl.activeTexture(gl.TEXTURE0 + 7);
  gl.bindTexture(gl.TEXTURE_2D, colorCopyTex ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneColorCopy'), 7);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneColorCopy'), colorCopyTex ? 1 : 0);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_sceneColorPyramidMaxMip'),
    colorCopyTex ? (cmd.sceneColorPyramidMaxMip ?? 0) : 0,
  );

  const depthCopyTex =
    cmd.hasSceneDepthCopy && sceneCopy?.depthTexture ? sceneCopy.depthTexture : null;
  gl.activeTexture(gl.TEXTURE0 + 8);
  gl.bindTexture(gl.TEXTURE_2D, depthCopyTex ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepthCopy'), 8);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneDepthCopy'), depthCopyTex ? 1 : 0);

  const interTex = w.interactionTexture ? (textures.get(w.interactionTexture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE0 + 9);
  gl.bindTexture(gl.TEXTURE_2D, interTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_interactionMap'), 9);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasInteractionMap'), interTex ? 1 : 0);
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_interactionBounds'),
    w.interactionBounds[0],
    w.interactionBounds[1],
    1 / Math.max(1e-3, w.interactionBounds[2]),
    1 / Math.max(1e-3, w.interactionBounds[3]),
  );

  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_viewportSize'),
    cmd.viewportPhysicalWidth ?? sceneCopy?.width ?? 1,
    cmd.viewportPhysicalHeight ?? sceneCopy?.height ?? 1,
  );
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_applyOutputEncoding'),
    cmd.applyOutputEncoding ? 1 : 0,
  );
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_toneMappingMode'),
    toneMappingToInt(env.postProcess.toneMapping),
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_exposure'), env.postProcess.exposure);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), env.postProcess.gamma);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_ssrIntensity'), mat.ssrIntensity);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_reflectionTint'),
    w.reflectionTint.r,
    w.reflectionTint.g,
    w.reflectionTint.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_reflectionIntensity'), w.reflectionIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shoreEdgeDarken'), w.shoreEdgeDarken);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shoreDarkenWidth'), w.shoreDarkenWidth);

  const flowTex = w.flowTexture ? (textures.get(w.flowTexture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE0 + 2);
  gl.bindTexture(gl.TEXTURE_2D, flowTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_flowMap'), 2);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasFlowMap'), flowTex ? 1 : 0);
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_flowParams'),
    w.flowStrength,
    Math.max(0.5, w.flowCyclePeriod),
    w.canopyReflectionOcclusion,
    w.bedReliefDepthScale,
  );
  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_canopyColorRough'),
    w.canopyColor.r,
    w.canopyColor.g,
    w.canopyColor.b,
    w.specularRoughness,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_submergedLightScatter'),
    w.submergedLightScatter,
  );
  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_sunGlitterTurbidity'),
    w.sunGlitterIntensity,
    w.turbidity,
  );
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_waterDebugView'),
    waterDebugViewToInt(w.debugView),
  );

  const shadowActive = Boolean(
    shadowRec && mat.receiveShadow && env.shadows.enabled && (cmd.lightViewProjection || cmd.csm),
  );
  gl.activeTexture(gl.TEXTURE0 + 10);
  gl.bindTexture(
    gl.TEXTURE_2D,
    shadowActive && shadowRec ? shadowRec.depthTexture : fallbackWhite.texture,
  );
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowMap'), 10);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowEnabled'), shadowActive ? 1 : 0);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowBias'), env.shadows.bias);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'), env.shadows.normalBias);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowPcf'), env.shadows.pcfEnabled ? 1 : 0);
  const csm = shadowActive && cmd.csm && cmd.csm.cascadeCount > 1 ? cmd.csm : null;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_csmCascadeCount'), csm ? csm.cascadeCount : 1);
  if (csm) {
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_csmMatrices[0]'),
      false,
      csm.matrices,
    );
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_csmSplits'),
      csm.splitDepths[0] ?? 10,
      csm.splitDepths[1] ?? 25,
      csm.splitDepths[2] ?? 65,
      csm.splitDepths[3] ?? 120,
    );
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_csmBlendFraction'), csm.blendFraction);
    const ve = cmd.camera.viewMatrix.elements;
    gl.uniform4f(
      getCachedUniformLocation(gl, prog, 'u_viewRow2'),
      ve[2] ?? 0,
      ve[6] ?? 0,
      ve[10] ?? -1,
      ve[14] ?? 0,
    );
  } else if (shadowActive && cmd.lightViewProjection) {
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
      false,
      cmd.lightViewProjection.elements,
    );
  }
}
