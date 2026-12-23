import {
  type DebugViewMode,
  type DrawPrimitiveCommand,
  type PostProcessConfig,
  type PostProcessOverlayInput,
  type ToneMappingMode,
  toneMappingModeToInt,
} from '@ure/renderer-core';
import type { GlCubemapRecord, GlTextureRecord } from './gl-resources';
import type { GlShadowMapRecord } from './gl-targets';
import { ensureSkinningUboBound, uploadSkinningPalette } from './gl-skinning-ubo';
import { uploadClippingUniforms } from './gl-clipping';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Per-backend scratch typed arrays to upload point-light uniform arrays with zero GC allocations.
 */
export class UniformUploadScratch {
  public readonly identityMat4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  public readonly disk = new Float32Array(800);
  public readonly invViewProjection = new Float32Array(16);
  public readonly clipPlanes = new Float32Array(16);
}

export function debugViewModeToInt(mode: DebugViewMode | undefined): number {
  if (mode === 'normals') return 1;
  if (mode === 'depth') return 2;
  return 0;
}

export function toneMappingToInt(mode: ToneMappingMode): number {
  return toneMappingModeToInt(mode);
}

function bindTextureSlot(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  unit: number,
  samplerName: string,
  flagName: string,
  record: GlTextureRecord | null,
  fallback: GlTextureRecord | null,
): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  const tex = record?.texture ?? fallback?.texture ?? null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(getCachedUniformLocation(gl, prog, samplerName), unit);
  gl.uniform1i(getCachedUniformLocation(gl, prog, flagName), record ? 1 : 0);
}

export function uploadSkinningUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  hasSkinning: boolean,
  jointMatrices: Float32Array | null | undefined,
): void {
  const active = Boolean(hasSkinning && jointMatrices && jointMatrices.length >= 16);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_skinningEnabled'), active ? 1 : 0);
  ensureSkinningUboBound(gl, prog);
  if (active) uploadSkinningPalette(gl, prog, jointMatrices);
}

/**
 * Upload per-draw transform, material, PBR textures, directional + point lights, shadow map,
 * GPU skinning matrices, and output-encoding uniforms for WebGL2 (ADR-0001, ADR-0006, ADR-0007).
 */
export interface DrawUniformInput {
  readonly material: DrawPrimitiveCommand['material'];
  readonly environment: DrawPrimitiveCommand['environment'];
  readonly camera: DrawPrimitiveCommand['camera'];
  readonly shadowMap: DrawPrimitiveCommand['shadowMap'];
  readonly lightViewProjection: DrawPrimitiveCommand['lightViewProjection'];
  readonly csm?: DrawPrimitiveCommand['csm'];
  readonly applyOutputEncoding: boolean;
  readonly jointMatrices?: DrawPrimitiveCommand['jointMatrices'];
  readonly modelMatrix?: { readonly elements: Float32Array } | undefined;
  readonly normalMatrix?: { readonly elements: Float32Array } | undefined;
}

export function uploadDrawUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  cmd: DrawUniformInput,
  primHasSkinning: boolean,
  textures: ReadonlyMap<string, GlTextureRecord>,
  shadowRecord: GlShadowMapRecord | null,
  fallbackWhite: GlTextureRecord | null,
  scratch: UniformUploadScratch,
): void {
  const mat = cmd.material;
  const env = cmd.environment;
  const shadowActive = Boolean(
    shadowRecord && cmd.lightViewProjection && mat.receiveShadow && env.shadows.enabled,
  );

  uploadSkinningUniforms(gl, prog, primHasSkinning, cmd.jointMatrices);

  if (cmd.modelMatrix) {
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_model'),
      false,
      cmd.modelMatrix.elements,
    );
  }
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_viewProjection'),
    false,
    cmd.camera.viewProjectionMatrix.elements,
  );
  if (cmd.normalMatrix) {
    gl.uniformMatrix3fv(
      getCachedUniformLocation(gl, prog, 'u_normalMatrix'),
      false,
      cmd.normalMatrix.elements,
    );
  }
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_lightViewProjection'),
    false,
    cmd.lightViewProjection ? cmd.lightViewProjection.elements : scratch.identityMat4,
  );
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_shadowNormalBias'),
    shadowActive ? env.shadows.normalBias : 0,
  );
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvScale'), mat.uvScale[0], mat.uvScale[1]);
  gl.uniform2f(getCachedUniformLocation(gl, prog, 'u_uvOffset'), mat.uvOffset[0], mat.uvOffset[1]);

  const c = mat.baseColor;
  gl.uniform4f(getCachedUniformLocation(gl, prog, 'u_baseColor'), c.r, c.g, c.b, c.a);
  const e = mat.emissiveColor;
  gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_emissive'), e.r, e.g, e.b);
  gl.uniform1f(
    getCachedUniformLocation(gl, prog, 'u_alphaCutoff'),
    mat.alphaMode === 'mask' ? mat.alphaCutoff : 0,
  );

  const baseTex = mat.baseColorTexture ? (textures.get(mat.baseColorTexture.id) ?? null) : null;
  bindTextureSlot(gl, prog, 0, 'u_baseColorMap', 'u_hasBaseColorMap', baseTex, fallbackWhite);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_baseColorIsSrgb'), baseTex?.isSrgb ? 1 : 0);

  const alphaTex = mat.alphaMap ? (textures.get(mat.alphaMap.id) ?? null) : null;
  bindTextureSlot(gl, prog, 12, 'u_alphaMap', 'u_hasAlphaMap', alphaTex, fallbackWhite);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_useVertexAlpha'), mat.useVertexAlpha ? 1 : 0);

  const emissiveTex = mat.emissiveTexture ? (textures.get(mat.emissiveTexture.id) ?? null) : null;
  bindTextureSlot(gl, prog, 4, 'u_emissiveMap', 'u_hasEmissiveMap', emissiveTex, fallbackWhite);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_emissiveIsSrgb'), emissiveTex?.isSrgb ? 1 : 0);
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_isShadowOnly'),
    mat.shadingModel === 'shadow-only' ? 1 : 0,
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
  uploadClippingUniforms(gl, prog, mat, scratch.clipPlanes, false);
  const camPos = cmd.camera.worldPosition;
  gl.uniform3f(getCachedUniformLocation(gl, prog, 'u_cameraPos'), camPos.x, camPos.y, camPos.z);

  if (mat.shadingModel === 'unlit') return;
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

  // Directional shadow map on texture unit 5
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(
    gl.TEXTURE_2D,
    shadowActive && shadowRecord ? shadowRecord.depthTexture : (fallbackWhite?.texture ?? null),
  );
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowMap'), 5);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_shadowEnabled'), shadowActive ? 1 : 0);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shadowBias'), env.shadows.bias);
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
  }

  // Generic world-space XZ lighting modulation & tactical highlight overlay on texture unit 6
  const ov = env.worldOverlay;
  const ovTex = ov.enabled && ov.texture ? (textures.get(ov.texture.id) ?? null) : null;
  bindTextureSlot(gl, prog, 6, 'u_worldOverlayMap', 'u_worldOverlayEnabled', ovTex, fallbackWhite);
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

  if (mat.shadingModel === 'lit-basic') {
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_specularStrength'), mat.specularStrength);
    gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_shininess'), mat.shininess);
    return;
  }

  // Metallic-Roughness PBR + Normal Map + Occlusion + Point Lights + Debug View
  gl.uniform1i(
    getCachedUniformLocation(gl, prog, 'u_debugViewMode'),
    debugViewModeToInt(env.debugViewMode),
  );
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_cameraFar'), cmd.camera.far);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_metallic'), mat.metallic);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_roughness'), mat.roughness);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_normalScale'), mat.normalScale);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_occlusionStrength'), mat.occlusionStrength);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_wetness'), mat.wetness);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_wetPuddleScale'), mat.wetPuddleScale);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_ssrIntensity'), mat.ssrIntensity);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_iblIntensity'), env.ambient.iblIntensity);

  const normalTex = mat.normalTexture ? (textures.get(mat.normalTexture.id) ?? null) : null;
  bindTextureSlot(gl, prog, 1, 'u_normalMap', 'u_hasNormalMap', normalTex, fallbackWhite);

  const mrTex = mat.metallicRoughnessTexture
    ? (textures.get(mat.metallicRoughnessTexture.id) ?? null)
    : null;
  bindTextureSlot(
    gl,
    prog,
    2,
    'u_metallicRoughnessMap',
    'u_hasMetallicRoughnessMap',
    mrTex,
    fallbackWhite,
  );

  const aoTex = mat.occlusionTexture ? (textures.get(mat.occlusionTexture.id) ?? null) : null;
  bindTextureSlot(gl, prog, 3, 'u_occlusionMap', 'u_hasOcclusionMap', aoTex, fallbackWhite);
}

/** Upload optional HDR cubemap + BRDF LUT + L2 SH IBL uniforms onto texture units 13 and 14 (ADR-0092). */
export function uploadEnvIblUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  env: DrawPrimitiveCommand['environment'],
  textures: ReadonlyMap<string, GlTextureRecord>,
  cubemaps: ReadonlyMap<string, GlCubemapRecord>,
  fallbackWhite: GlTextureRecord | null,
  fallbackCube: GlCubemapRecord | null,
): void {
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  const envCube = env.ambient.envMap ? (cubemaps.get(env.ambient.envMap.id) ?? null) : null;
  const brdfTex = env.ambient.brdfLut ? (textures.get(env.ambient.brdfLut.id) ?? null) : null;
  const active = Boolean(envCube && brdfTex);
  gl.activeTexture(gl.TEXTURE0 + 13);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, envCube?.texture ?? fallbackCube?.texture ?? null);
  gl.uniform1i(loc('u_envMap'), 13);
  gl.activeTexture(gl.TEXTURE0 + 14);
  gl.bindTexture(gl.TEXTURE_2D, brdfTex?.texture ?? fallbackWhite?.texture ?? null);
  gl.uniform1i(loc('u_brdfLut'), 14);
  gl.uniform1i(loc('u_hasEnvMap'), active ? 1 : 0);
  gl.uniform1f(loc('u_envMaxMip'), envCube ? Math.max(0, envCube.mipLevels - 1) : 0);
  gl.uniform1f(loc('u_envRotation'), env.ambient.envRotation ?? 0);
  gl.uniform1i(loc('u_envMultiScatter'), env.ambient.multiScatterEnabled !== false ? 1 : 0);
  const sh = env.ambient.irradianceSh;
  const hasSh = Boolean(sh && sh.length >= 27);
  gl.uniform1i(loc('u_hasIrradianceSh'), hasSh ? 1 : 0);
  if (hasSh && sh) {
    gl.uniform3fv(loc('u_irradianceSh[0]'), sh.length === 27 ? sh : sh.subarray(0, 27));
  }
}

export function uploadPostProcessUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  config: PostProcessConfig,
  bloomActive: boolean = false,
  fullW: number = 1,
  fullH: number = 1,
  sharpenStrength: number = 0,
  hasLutA: boolean = false,
  hasLutB: boolean = false,
  overlay: PostProcessOverlayInput | null = null,
  hasOverlay: boolean = false,
): void {
  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  gl.uniform1i(loc('u_sceneColor'), 0);
  gl.uniform1i(loc('u_bloomMap'), 1);
  gl.uniform1i(loc('u_lutA'), 2);
  gl.uniform1i(loc('u_lutB'), 3);
  gl.uniform1i(loc('u_overlayMap'), 4);
  gl.uniform1i(loc('u_overlayActive'), overlay && hasOverlay ? 1 : 0);
  gl.uniform1f(loc('u_overlayReveal'), overlay ? overlay.reveal : 1);
  gl.uniform1i(loc('u_overlayPaperGrid'), overlay?.paperGrid ? 1 : 0);
  gl.uniform1f(loc('u_overlayGridDpr'), Math.max(1, overlay?.gridDpr ?? 1));
  const pc = overlay?.paperColor ?? [0.945, 0.941, 0.91];
  const gc = overlay?.gridColor ?? [0.435, 0.561, 0.416];
  const ic = overlay?.inkColor;
  gl.uniform3f(loc('u_overlayPaperColor'), pc[0], pc[1], pc[2]);
  gl.uniform3f(loc('u_overlayGridColor'), gc[0], gc[1], gc[2]);
  gl.uniform3f(loc('u_overlayInkColor'), ic ? ic[0] : 0, ic ? ic[1] : 0, ic ? ic[2] : 0);
  gl.uniform1f(loc('u_overlayInkOpacity'), overlay?.inkOpacity ?? 0.85);
  gl.uniform1i(loc('u_overlayUseInkColor'), ic ? 1 : 0);
  gl.uniform1f(loc('u_viewportHeight'), Math.max(1, fullH));
  gl.uniform1i(loc('u_hasLutA'), hasLutA ? 1 : 0);
  gl.uniform1i(loc('u_hasLutB'), hasLutB ? 1 : 0);
  gl.uniform1f(loc('u_lutBlend'), config.lutBlend ?? 0);
  gl.uniform1f(loc('u_lutIntensity'), config.lutIntensity ?? 1);
  gl.uniform1f(loc('u_lutSize'), config.lutSize ?? 16);
  gl.uniform1i(loc('u_bloomEnabled'), bloomActive ? 1 : 0);
  gl.uniform1f(loc('u_bloomIntensity'), config.bloomIntensity);
  gl.uniform1i(loc('u_toneMappingMode'), toneMappingToInt(config.toneMapping));
  gl.uniform1f(loc('u_exposure'), config.exposure);
  gl.uniform1f(loc('u_gamma'), config.gamma);
  gl.uniform1f(loc('u_contrast'), config.contrast);
  gl.uniform1f(loc('u_saturation'), config.saturation);
  gl.uniform1f(loc('u_vignette'), config.vignette);
  gl.uniform2f(loc('u_texelSize'), 1 / Math.max(1, fullW), 1 / Math.max(1, fullH));
  gl.uniform1f(loc('u_sharpenStrength'), sharpenStrength);
  gl.uniform1f(loc('u_chromaticAberration'), config.chromaticAberration ?? 0);
  gl.uniform1f(loc('u_filmGrain'), config.filmGrain ?? 0);
  gl.uniform1f(loc('u_paperSketch'), config.paperSketch ?? 0);
  gl.uniform1f(loc('u_grainTime'), config.grainTime ?? 0);
  gl.uniform1f(loc('u_temperature'), config.temperature ?? 0);
  gl.uniform1f(loc('u_tint'), config.tint ?? 0);
  const wb = config.whiteBalance ?? [1, 1, 1];
  const lf = config.lift ?? [0, 0, 0];
  const gg = config.gradeGamma ?? [1, 1, 1];
  const gn = config.gain ?? [1, 1, 1];
  gl.uniform3f(loc('u_whiteBalance'), wb[0], wb[1], wb[2]);
  gl.uniform3f(loc('u_lift'), lf[0], lf[1], lf[2]);
  gl.uniform3f(loc('u_gradeGamma'), gg[0], gg[1], gg[2]);
  gl.uniform3f(loc('u_gain'), gn[0], gn[1], gn[2]);
}
