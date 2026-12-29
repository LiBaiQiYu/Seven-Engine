import type { ViewportMetrics } from '@ure/core';
import type { RenderPipelineState, TextureHandle } from '@ure/renderer-core/contract';
import type {
  CoreDrawPrimitiveCommand,
  CoreDrawShadowCommand,
  CorePostProcessConfig,
} from '@ure/renderer-core/session';
import {
  CORE_PBR_FRAGMENT_SHADER,
  CORE_POST_FRAGMENT_SHADER,
  CORE_POST_VERTEX_SHADER,
  CORE_SHADOW_FRAGMENT_SHADER,
  CORE_SHADOW_VERTEX_SHADER,
  CORE_UNLIT_FRAGMENT_SHADER,
  CORE_VERTEX_SHADER,
} from './core-shaders';
import type { GlCubemapRecord, GlPrimitiveRecord, GlTextureRecord } from './gl-resources';
import {
  type GlFramebufferRecord,
  type GlShadowMapRecord,
  resolveGlFramebuffer,
} from './gl-targets';
import {
  type CompiledGlProgram,
  compileGlProgram,
  getCachedUniformLocation,
  toGlDepthFunc,
} from './gl-utils';

export type CoreProgramKind = 'pbr' | 'unlit' | 'shadow' | 'post';

export function compileCoreGlProgram(
  gl: WebGL2RenderingContext,
  kind: CoreProgramKind,
): CompiledGlProgram {
  if (kind === 'pbr') {
    return compileGlProgram(gl, 'ure.core.pbr', CORE_VERTEX_SHADER, CORE_PBR_FRAGMENT_SHADER);
  }
  if (kind === 'unlit') {
    return compileGlProgram(gl, 'ure.core.unlit', CORE_VERTEX_SHADER, CORE_UNLIT_FRAGMENT_SHADER);
  }
  if (kind === 'shadow') {
    return compileGlProgram(
      gl,
      'ure.core.shadow',
      CORE_SHADOW_VERTEX_SHADER,
      CORE_SHADOW_FRAGMENT_SHADER,
    );
  }
  return compileGlProgram(gl, 'ure.core.post', CORE_POST_VERTEX_SHADER, CORE_POST_FRAGMENT_SHADER);
}

export function beginCoreGlShadowPass(gl: WebGL2RenderingContext, rec: GlShadowMapRecord): void {
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, rec.framebuffer);
  gl.viewport(0, 0, rec.resolution, rec.resolution);
  gl.colorMask(false, false, false, false);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.depthFunc(gl.LESS);
  gl.disable(gl.BLEND);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  if (gl.POLYGON_OFFSET_FILL !== undefined && typeof gl.polygonOffset === 'function') {
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2.0);
  }
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);
}

export function drawCoreGlShadowCaster(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  prim: GlPrimitiveRecord,
  cmd: CoreDrawShadowCommand,
): void {
  gl.useProgram(prog.program);
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_model'),
    false,
    cmd.modelMatrix.elements,
  );
  gl.uniformMatrix4fv(
    getCachedUniformLocation(gl, prog, 'u_lightViewProj'),
    false,
    cmd.lightViewProjection.elements,
  );
  gl.bindVertexArray(prim.vao);
  if (prim.ibo) gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  else gl.drawArrays(prim.mode, 0, prim.vertexCount);
}

const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export function applyCoreGlPipelineState(
  gl: WebGL2RenderingContext,
  state: RenderPipelineState,
): void {
  if (state.cullMode === 'none') {
    gl.disable(gl.CULL_FACE);
  } else {
    gl.enable(gl.CULL_FACE);
    gl.cullFace(state.cullMode === 'front' ? gl.FRONT : gl.BACK);
  }
  if (state.depthTest) gl.enable(gl.DEPTH_TEST);
  else gl.disable(gl.DEPTH_TEST);
  gl.depthMask(state.depthWrite);
  gl.depthFunc(toGlDepthFunc(gl, state.depthCompare));
  if (!state.blend) {
    gl.disable(gl.BLEND);
  } else {
    gl.enable(gl.BLEND);
    if (state.blendMode === 'additive') gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    else if (state.blendMode === 'premultiplied') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  const poF = state.polygonOffsetFactor ?? 0;
  const poU = state.polygonOffsetUnits ?? 0;
  if (gl.POLYGON_OFFSET_FILL !== undefined && typeof gl.polygonOffset === 'function') {
    if (poF !== 0 || poU !== 0) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(poF, poU);
    } else {
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
  }
  if (gl.SAMPLE_ALPHA_TO_COVERAGE !== undefined) {
    if (state.alphaToCoverage) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  }
}

function bindCoreTex(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  unit: number,
  samplerName: string,
  flagName: string,
  handle: TextureHandle | null,
  textures: ReadonlyMap<string, GlTextureRecord>,
  fallback: GlTextureRecord | null,
): void {
  const rec = handle ? textures.get(handle.id) : undefined;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, rec ? rec.texture : (fallback?.texture ?? null));
  gl.uniform1i(getCachedUniformLocation(gl, prog, samplerName), unit);
  gl.uniform1i(getCachedUniformLocation(gl, prog, flagName), rec ? 1 : 0);
}

export function drawCoreGlMeshPrimitive(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  prim: GlPrimitiveRecord,
  cmd: CoreDrawPrimitiveCommand,
  textures: ReadonlyMap<string, GlTextureRecord>,
  cubemaps: ReadonlyMap<string, GlCubemapRecord>,
  shadowMaps: ReadonlyMap<string, GlShadowMapRecord>,
  fallback: GlTextureRecord | null,
  fallbackCube: GlCubemapRecord | null,
): void {
  const mat = cmd.material;
  const env = cmd.environment;
  const isUnlit = mat.shadingModel === 'unlit';
  gl.useProgram(prog.program);
  const u = (name: string) => getCachedUniformLocation(gl, prog, name);

  gl.uniformMatrix4fv(u('u_model'), false, cmd.modelMatrix.elements);
  gl.uniformMatrix3fv(u('u_normalMatrix'), false, cmd.normalMatrix.elements);
  gl.uniformMatrix4fv(u('u_viewProj'), false, cmd.camera.viewProjectionMatrix.elements);
  gl.uniformMatrix4fv(
    u('u_lightViewProj'),
    false,
    cmd.lightViewProjection ? cmd.lightViewProjection.elements : IDENTITY_MAT4,
  );
  gl.uniform1f(u('u_shadowNormalBias'), env.shadows.normalBias);
  gl.uniform4f(
    u('u_uvTransform'),
    mat.uvScale[0],
    mat.uvScale[1],
    mat.uvOffset[0],
    mat.uvOffset[1],
  );
  gl.uniform4f(
    u('u_baseColor'),
    mat.baseColor.r,
    mat.baseColor.g,
    mat.baseColor.b,
    mat.baseColor.a,
  );
  gl.uniform1f(u('u_alphaCutoff'), mat.alphaMode === 'mask' ? mat.alphaCutoff : 0);

  const toneMode =
    env.postProcess.toneMapping === 'reinhard' ? 1 : env.postProcess.toneMapping === 'aces' ? 2 : 0;
  gl.uniform1i(u('u_applyOutputEncoding'), cmd.applyOutputEncoding ? 1 : 0);
  gl.uniform1i(u('u_toneMappingMode'), toneMode);
  gl.uniform1f(u('u_exposure'), env.postProcess.exposure);
  gl.uniform1f(u('u_gamma'), env.postProcess.gamma);

  bindCoreTex(
    gl,
    prog,
    0,
    'u_baseColorMap',
    'u_hasBaseColorMap',
    mat.baseColorTexture,
    textures,
    fallback,
  );
  if (!isUnlit) {
    bindCoreTex(
      gl,
      prog,
      1,
      'u_normalMap',
      'u_hasNormalMap',
      mat.normalTexture,
      textures,
      fallback,
    );
    bindCoreTex(
      gl,
      prog,
      2,
      'u_metallicRoughnessMap',
      'u_hasMetallicRoughnessMap',
      mat.metallicRoughnessTexture,
      textures,
      fallback,
    );
    bindCoreTex(
      gl,
      prog,
      3,
      'u_occlusionMap',
      'u_hasOcclusionMap',
      mat.occlusionTexture,
      textures,
      fallback,
    );
    bindCoreTex(
      gl,
      prog,
      4,
      'u_emissiveMap',
      'u_hasEmissiveMap',
      mat.emissiveTexture,
      textures,
      fallback,
    );
    gl.uniform3f(u('u_emissive'), mat.emissive.r, mat.emissive.g, mat.emissive.b);
    gl.uniform1f(u('u_metallic'), mat.metallic);
    gl.uniform1f(u('u_roughness'), mat.roughness);
    gl.uniform1f(u('u_normalScale'), mat.normalScale);
    gl.uniform1f(u('u_occlusionStrength'), mat.occlusionStrength);
    gl.uniform3f(
      u('u_cameraPos'),
      cmd.camera.worldPosition.x,
      cmd.camera.worldPosition.y,
      cmd.camera.worldPosition.z,
    );
    gl.uniform3f(
      u('u_ambientSky'),
      env.ambient.skyColor.r,
      env.ambient.skyColor.g,
      env.ambient.skyColor.b,
    );
    gl.uniform3f(
      u('u_ambientGround'),
      env.ambient.groundColor.r,
      env.ambient.groundColor.g,
      env.ambient.groundColor.b,
    );
    gl.uniform1f(u('u_ambientIntensity'), env.ambient.intensity);
    gl.uniform1f(u('u_iblIntensity'), env.ambient.iblIntensity);
    gl.uniform3f(u('u_sunDir'), env.sun.direction.x, env.sun.direction.y, env.sun.direction.z);
    gl.uniform3f(u('u_sunColor'), env.sun.color.r, env.sun.color.g, env.sun.color.b);
    gl.uniform1f(u('u_sunIntensity'), env.sun.intensity);

    const sm = cmd.shadowMap ? shadowMaps.get(cmd.shadowMap.id) : undefined;
    const useShadow = Boolean(sm && mat.receiveShadow && env.shadows.enabled);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, sm ? sm.depthTexture : (fallback?.texture ?? null));
    gl.uniform1i(u('u_shadowMap'), 5);
    gl.uniform1i(u('u_shadowEnabled'), useShadow ? 1 : 0);
    gl.uniform1f(u('u_shadowBias'), env.shadows.bias);
    gl.uniform1i(u('u_shadowPcf'), env.shadows.pcfEnabled ? 1 : 0);

    const envCube = env.ambient.envMap ? cubemaps.get(env.ambient.envMap.id) : undefined;
    const brdfTex = env.ambient.brdfLut ? textures.get(env.ambient.brdfLut.id) : undefined;
    const useEnv = Boolean(envCube && brdfTex);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(
      gl.TEXTURE_CUBE_MAP,
      envCube ? envCube.texture : (fallbackCube?.texture ?? null),
    );
    gl.uniform1i(u('u_envMap'), 6);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, brdfTex ? brdfTex.texture : (fallback?.texture ?? null));
    gl.uniform1i(u('u_brdfLut'), 7);
    gl.uniform1i(u('u_hasEnvMap'), useEnv ? 1 : 0);
    gl.uniform1f(u('u_envMaxMip'), envCube ? Math.max(0, envCube.mipLevels - 1) : 0);
    gl.uniform1f(u('u_envRotation'), env.ambient.envRotation ?? 0);
    gl.uniform1i(u('u_envMultiScatter'), env.ambient.multiScatterEnabled !== false ? 1 : 0);
    const sh = env.ambient.irradianceSh;
    const hasSh = Boolean(sh && sh.length >= 27);
    gl.uniform1i(u('u_hasIrradianceSh'), hasSh ? 1 : 0);
    if (hasSh && sh) {
      gl.uniform3fv(u('u_irradianceSh[0]'), sh.length === 27 ? sh : sh.subarray(0, 27));
    }
  }

  gl.bindVertexArray(prim.vao);
  if (prim.ibo) gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  else gl.drawArrays(prim.mode, 0, prim.vertexCount);
}

export function renderCoreGlPostProcess(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  src: GlFramebufferRecord,
  viewport: ViewportMetrics,
  config: CorePostProcessConfig,
  fullscreenVao: WebGLVertexArrayObject | null,
): void {
  if (src.msaaFramebuffer) resolveGlFramebuffer(gl, src);
  const colorTex = src.colorTextures[0];
  if (!colorTex) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, viewport.physicalWidth, viewport.physicalHeight);
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(false);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.useProgram(prog.program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, colorTex);
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_sceneColor'), 0);
  const toneMode = config.toneMapping === 'reinhard' ? 1 : config.toneMapping === 'aces' ? 2 : 0;
  gl.uniform1i(getCachedUniformLocation(gl, prog, 'u_toneMappingMode'), toneMode);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_exposure'), config.exposure);
  gl.uniform1f(getCachedUniformLocation(gl, prog, 'u_gamma'), config.gamma);
  gl.bindVertexArray(fullscreenVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
