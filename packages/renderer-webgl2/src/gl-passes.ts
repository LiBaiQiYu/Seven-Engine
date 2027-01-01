import type { DrawPrimitiveCommand } from '@ure/renderer-core';
export {
  executeBeginShadowPass,
  executeDrawShadowCaster,
  executeEndShadowPass,
} from './gl-shadow-pass';
import { uploadDistortionUniforms } from './distortion-shader';
import { uploadFoliageWindUniforms } from './foliage-wind-chunk';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import { setCachedUniform1i } from './gl-frame-cache';
import { uploadFeatherUniforms } from './gl-feather-uniforms';
import { type GlLightsUbo, bindLocalShadowSampler } from './gl-lights-ubo';
import { bindVoxelTexture3D } from './gl-texture3d';
import type { GlLightProbeAtlas } from './gl-probe-atlas';
import type { GlBuiltInResources } from './gl-programs';
import { uploadRefractionUniforms } from './gl-refraction-uniforms';
import type { GlSceneUbo } from './gl-scene-ubo';
import { type GlShaderExtensionCache, hasGlslExtensionChunks } from './gl-shader-ext';
import { PBR_FRAGMENT_SHADER, SHARED_VERTEX_SHADER, UNLIT_FRAGMENT_SHADER } from './shaders';
import type { GlStateAndResources } from './gl-state';
import {
  type UniformUploadScratch,
  uploadDrawUniforms,
  uploadEnvIblUniforms,
  uploadSkinningUniforms,
} from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { uploadWaterUniforms } from './gl-water-uniforms';
import { uploadTerrainSplatUniforms } from './gl-terrain-uniforms';
import { uploadParallaxUniforms } from './parallax-chunk';
import { uploadPbrExtensionUniforms } from './pbr-ext-chunk';
import { uploadStylizedUniforms } from './stylized-pbr-chunk';
import { uploadSurfaceFxUniforms } from './surface-fx-chunk';

/**
 * Low-level WebGL2 mesh draw dispatch helpers (PBR, Refraction, Distortion).
 */

function useProg(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  prog: { id: string; program: WebGLProgram },
): void {
  if (store.activeProgramId !== prog.id) {
    gl.useProgram(prog.program);
    store.activeProgramId = prog.id;
  }
}

function drawPrim(
  gl: WebGL2RenderingContext,
  prim: {
    vao: WebGLVertexArrayObject;
    ibo: WebGLBuffer | null;
    indexCount: number;
    mode: number;
    indexType: number;
    vertexCount: number;
  },
): void {
  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
}

function syncSceneUbo(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  command: DrawPrimitiveCommand,
  sceneUbo?: GlSceneUbo,
): void {
  sceneUbo?.ensureUploaded(
    gl,
    command.camera,
    command.environment,
    command.csm,
    command.applyOutputEncoding,
    store.cubemaps,
    store.textures,
  );
}

export function executeDrawMeshPrimitive(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  command: DrawPrimitiveCommand,
  scratch: UniformUploadScratch,
  hasFloatColorBuffer: boolean = true,
  probeAtlas?: GlLightProbeAtlas,
  lightsUbo?: GlLightsUbo,
  extCache?: GlShaderExtensionCache,
  sceneUbo?: GlSceneUbo,
): void {
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;
  const cache = store.frameCache;

  if (command.material.isWater) {
    const prog = builtIn.waterProgram;
    useProg(gl, store, prog);
    const sceneCopy = command.sceneColorCopy
      ? (store.framebuffers.get(command.sceneColorCopy.id) ?? null)
      : null;
    const shadowRec =
      command.shadowMap &&
      command.material.receiveShadow &&
      command.environment.shadows.enabled &&
      (command.lightViewProjection || command.csm)
        ? (store.shadowMaps.get(command.shadowMap.id) ?? null)
        : null;
    lightsUbo?.ensureUploaded(
      gl,
      command.environment,
      command.camera.worldPosition,
      command.localShadows,
    );
    uploadWaterUniforms(
      gl,
      prog,
      command,
      store.textures,
      sceneCopy,
      builtIn.fallbackWhiteTex,
      shadowRec,
    );
    drawPrim(gl, prim);
    for (const unit of [7, 8, 9, 10]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    cache?.invalidateTextures();
    return;
  }

  if (command.material.isDistortion) {
    const prog = builtIn.distortionProgram;
    useProg(gl, store, prog);
    syncSceneUbo(gl, store, command, sceneUbo);
    const depthSrc = command.sceneDepthSource
      ? (store.framebuffers.get(command.sceneDepthSource.id) ?? null)
      : null;
    if (!hasFloatColorBuffer) {
      gl.disable(gl.BLEND);
      store.activePipelineState = null;
    }
    uploadDistortionUniforms(
      gl,
      prog,
      command,
      prim.hasSkinning,
      depthSrc,
      builtIn.fallbackWhiteTex,
      hasFloatColorBuffer,
      scratch,
    );
    drawPrim(gl, prim);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    cache?.invalidateTextures();
    return;
  }

  if (command.depthOnly) {
    const ext = command.material.shaderExtension;
    const useDepthExt = Boolean(extCache && ext?.glsl?.vertexTransform);
    const prog =
      useDepthExt && extCache && ext
        ? extCache.getDepthPrePassProgram(gl, ext)
        : builtIn.depthPrePassProgram;
    useProg(gl, store, prog);
    syncSceneUbo(gl, store, command, sceneUbo);
    uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
    if (useDepthExt && extCache && ext) extCache.uploadUniforms(gl, prog, ext);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_model'),
      false,
      command.modelMatrix.elements,
    );
    drawPrim(gl, prim);
    return;
  }

  if (command.material.isRefractive) {
    const ext = command.material.shaderExtension;
    const useRefExt = Boolean(extCache && hasGlslExtensionChunks(ext));
    const prog =
      useRefExt && extCache && ext
        ? extCache.getRefractionProgram(gl, ext)
        : builtIn.refractionProgram;
    useProg(gl, store, prog);
    syncSceneUbo(gl, store, command, sceneUbo);
    const sceneCopy = command.sceneColorCopy
      ? (store.framebuffers.get(command.sceneColorCopy.id) ?? null)
      : null;
    uploadRefractionUniforms(
      gl,
      prog,
      command,
      prim.hasSkinning,
      prim.hasVertexColor,
      store.textures,
      sceneCopy,
      builtIn.fallbackWhiteTex,
      scratch,
    );
    if (useRefExt && extCache && ext) extCache.uploadUniforms(gl, prog, ext);
    drawPrim(gl, prim);
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    cache?.invalidateTextures();
    return;
  }

  if (isFeatherMaterial(command.material)) {
    const program = builtIn.featherProgram;
    useProg(gl, store, program);
    syncSceneUbo(gl, store, command, sceneUbo);
    const shadowRec = command.shadowMap
      ? (store.shadowMaps.get(command.shadowMap.id) ?? null)
      : null;
    uploadDrawUniforms(
      gl,
      program,
      command,
      prim.hasSkinning,
      store.textures,
      shadowRec,
      builtIn.fallbackWhiteTex,
      scratch,
      cache,
    );
    lightsUbo?.ensureUploaded(
      gl,
      command.environment,
      command.camera.worldPosition,
      command.localShadows,
    );
    const localRec = command.localShadowMap
      ? (store.shadowMaps.get(command.localShadowMap.id) ?? null)
      : null;
    bindLocalShadowSampler(gl, program, localRec, builtIn.fallbackWhiteTex, cache);
    uploadSurfaceFxUniforms(gl, program, command);
    uploadFeatherUniforms(gl, program, command.material);
    uploadEnvIblUniforms(
      gl,
      program,
      command.environment,
      store.textures,
      store.cubemaps,
      builtIn.fallbackWhiteTex,
      builtIn.fallbackCubemap,
      cache,
    );
    drawPrim(gl, prim);
    if (cache) {
      cache.unbindTextureCube(gl, 13);
      cache.unbindTexture2D(gl, 14);
    } else {
      gl.activeTexture(gl.TEXTURE0 + 13);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
      gl.activeTexture(gl.TEXTURE0 + 14);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    return;
  }

  const isTerrainSplat = command.material.shadingModel === 'pbr' && command.material.isTerrainSplat;
  const isUnlit = command.material.shadingModel === 'unlit';
  const isLitBasic = command.material.shadingModel === 'lit-basic';
  const isPbr = !isUnlit && !isLitBasic && !isTerrainSplat;
  const ext = command.material.shaderExtension;
  const useExt = Boolean(extCache && hasGlslExtensionChunks(ext) && (isPbr || isUnlit));
  const program =
    useExt && extCache && ext
      ? extCache.getMeshProgram(
          gl,
          isUnlit ? 'unlit' : 'pbr',
          SHARED_VERTEX_SHADER,
          isUnlit ? UNLIT_FRAGMENT_SHADER : PBR_FRAGMENT_SHADER,
          ext,
        )
      : isUnlit
        ? builtIn.unlitProgram
        : isLitBasic
          ? builtIn.litProgram
          : isTerrainSplat
            ? builtIn.terrainSplatProgram
            : builtIn.pbrProgram;

  useProg(gl, store, program);
  syncSceneUbo(gl, store, command, sceneUbo);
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
    cache,
  );
  uploadFoliageWindUniforms(gl, program, command.environment, command.material);
  setCachedUniform1i(gl, program, 'u_hasVertexColor', prim.hasVertexColor ? 1 : 0);
  if (useExt && extCache && ext) {
    extCache.uploadUniforms(gl, program, ext);
  }
  if (isPbr || program.id === builtIn.terrainSplatProgram.id) {
    lightsUbo?.ensureUploaded(
      gl,
      command.environment,
      command.camera.worldPosition,
      command.localShadows,
    );
    const localRec = command.localShadowMap
      ? (store.shadowMaps.get(command.localShadowMap.id) ?? null)
      : null;
    bindLocalShadowSampler(gl, program, localRec, builtIn.fallbackWhiteTex, cache);
    if (isPbr) {
      const voxHandle = command.environment.iblShadows?.voxelTexture ?? null;
      const voxRec = voxHandle ? (store.textures3d.get(voxHandle.id) ?? null) : null;
      bindVoxelTexture3D(gl, program, voxRec, builtIn.fallbackTexture3D, cache);
    }
    probeAtlas?.uploadUniforms(
      gl,
      program,
      command.environment.gi,
      builtIn.fallbackWhiteTex,
      cache,
    );
    uploadSurfaceFxUniforms(gl, program, command);
    if (isPbr) {
      uploadParallaxUniforms(gl, program, command, store.textures, builtIn.fallbackWhiteTex, cache);
      uploadStylizedUniforms(gl, program, command);
      uploadPbrExtensionUniforms(
        gl,
        program,
        command.material,
        command.environment,
        prim.hasVertexColor,
        prim.hasTangent,
      );
      uploadEnvIblUniforms(
        gl,
        program,
        command.environment,
        store.textures,
        store.cubemaps,
        builtIn.fallbackWhiteTex,
        builtIn.fallbackCubemap,
        cache,
      );
    } else {
      uploadTerrainSplatUniforms(
        gl,
        program,
        command,
        store.textures,
        builtIn.fallbackWhiteTex,
        cache,
      );
    }
  }

  drawPrim(gl, prim);
  if (isTerrainSplat) {
    if (cache) {
      cache.unbindTexture2D(gl, 7);
      cache.unbindTexture2D(gl, 8);
      cache.unbindTexture2D(gl, 9);
    } else {
      for (const unit of [7, 8, 9]) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    }
  }
}
