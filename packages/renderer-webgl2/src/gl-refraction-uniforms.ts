import type { DrawPrimitiveCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import type { GlFramebufferRecord } from './gl-targets';
import { type UniformUploadScratch, toneMappingToInt, uploadSkinningUniforms } from './gl-uniforms';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/** Upload uniforms & snapshot textures (units 7/8) for `REFRACTION_FRAGMENT_SHADER` (ADR-0014). */
export function uploadRefractionUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  cmd: DrawPrimitiveCommand,
  primHasSkinning: boolean,
  primHasVertexColor: boolean,
  textures: ReadonlyMap<string, GlTextureRecord>,
  sceneCopy: GlFramebufferRecord | null,
  fallbackWhite: GlTextureRecord,
  scratch: UniformUploadScratch,
): void {
  const mat = cmd.material;
  const env = cmd.environment;

  uploadSkinningUniforms(gl, prog, primHasSkinning, cmd.jointMatrices);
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
  gl.uniformMatrix3fv(
    getCachedUniformLocation(gl, prog, 'u_normalMatrix'),
    false,
    cmd.normalMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
    false,
    scratch.identityMat4,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'), 0);
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvScale'), mat.uvScale[0], mat.uvScale[1]);
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvOffset'), mat.uvOffset[0], mat.uvOffset[1]);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasVertexColor'), primHasVertexColor ? 1 : 0);

  gl.uniform4f(
    getCachedUniformLocation(gl, prog, 'u_baseColor'),
    mat.baseColor.r,
    mat.baseColor.g,
    mat.baseColor.b,
    mat.baseColor.a,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_emissive'),
    mat.emissiveColor.r,
    mat.emissiveColor.g,
    mat.emissiveColor.b,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_roughness'), mat.roughness);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_normalScale'), mat.normalScale);

  const baseTex = mat.baseColorTexture ? (textures.get(mat.baseColorTexture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, baseTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_baseColorMap'), 0);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasBaseColorMap'), baseTex ? 1 : 0);

  const normTex = mat.normalTexture ? (textures.get(mat.normalTexture.id) ?? null) : null;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, normTex?.texture ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_normalMap'), 1);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasNormalMap'), normTex ? 1 : 0);

  const camPos = cmd.camera.worldPosition;
  gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_cameraPos'), camPos.x, camPos.y, camPos.z);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewMatrix'),
    false,
    cmd.camera.viewMatrix.elements,
  );
  gl.uniform2f(
    getCachedUniformLocation(gl, prog, 'u_cameraNearFar'),
    cmd.camera.near,
    cmd.camera.far,
  );
  const isOrtho = Math.abs((cmd.camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_isOrtho'), isOrtho);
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

  // World overlay on unit 6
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

  // Optical refraction uniforms + disjoint snapshot textures on units 7 & 8
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_transmission'), mat.transmission);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_ior'), mat.ior);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_refractionThickness'),
    mat.refractionThickness,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_chromaticDispersion'),
    mat.chromaticDispersion,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_fresnelRimColor'),
    mat.fresnelRimColor.r,
    mat.fresnelRimColor.g,
    mat.fresnelRimColor.b,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_fresnelRimIntensity'),
    mat.fresnelRimIntensity,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_fresnelPower'), mat.fresnelPower);
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_refractionTint'),
    mat.refractionTint.r,
    mat.refractionTint.g,
    mat.refractionTint.b,
  );
  const qInt = env.refraction.quality === 'full' ? 2 : env.refraction.quality === 'half' ? 1 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_refractionQuality'), qInt);
  const styleInt =
    mat.refractionStyle === 'water'
      ? 1
      : mat.refractionStyle === 'shield'
        ? 2
        : mat.refractionStyle === 'portal'
          ? 3
          : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_refractionStyle'), styleInt);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_refractionPhase'), mat.refractionPhase);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_refractionWaveScale'),
    mat.refractionWaveScale,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_refractionWaveStrength'),
    mat.refractionWaveStrength,
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_depthAbsorption'), mat.depthAbsorption);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_intersectionEdgeWidth'),
    mat.intersectionEdgeWidth,
  );
  gl.uniform3f(
    getCachedUniformLocation(gl, prog, 'u_intersectionEdgeColor'),
    mat.intersectionEdgeColor.r,
    mat.intersectionEdgeColor.g,
    mat.intersectionEdgeColor.b,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_intersectionEdgeIntensity'),
    mat.intersectionEdgeIntensity,
  );

  const colorCopyTex = sceneCopy?.colorTextures[0] ?? null;
  gl.activeTexture(gl.TEXTURE0 + 7);
  gl.bindTexture(gl.TEXTURE_2D, colorCopyTex ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneColorCopy'), 7);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneColorCopy'), colorCopyTex ? 1 : 0);
  const pyramidMaxMip =
    sceneCopy?.hasColorMipmaps && cmd.sceneColorPyramidMaxMip ? cmd.sceneColorPyramidMaxMip : 0;
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_sceneColorPyramidMaxMip'), pyramidMaxMip);

  const depthCopyTex =
    cmd.hasSceneDepthCopy && sceneCopy?.depthTexture ? sceneCopy.depthTexture : null;
  gl.activeTexture(gl.TEXTURE0 + 8);
  gl.bindTexture(gl.TEXTURE_2D, depthCopyTex ?? fallbackWhite.texture);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneDepthCopy'), 8);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_hasSceneDepthCopy'), depthCopyTex ? 1 : 0);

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
}
