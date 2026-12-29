import type { DrawPrimitiveCommand } from '@ure/renderer-core';
export {
  executeBeginShadowPass,
  executeDrawShadowCaster,
  executeEndShadowPass,
} from './gl-shadow-pass';
import { uploadDistortionUniforms } from './distortion-shader';
import { uploadFoliageWindUniforms } from './foliage-wind-chunk';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import { uploadFeatherUniforms } from './gl-feather-uniforms';
import { type GlLightsUbo, bindLocalShadowSampler } from './gl-lights-ubo';
import { bindVoxelTexture3D } from './gl-texture3d';
import type { GlLightProbeAtlas } from './gl-probe-atlas';
import type { GlBuiltInResources } from './gl-programs';
import { uploadRefractionUniforms } from './gl-refraction-uniforms';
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
): void {
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  if (command.material.isWater) {
    const prog = builtIn.waterProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }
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
    gl.bindVertexArray(prim.vao);
    if (prim.ibo && prim.indexCount > 0) {
      gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
    } else {
      gl.drawArrays(prim.mode, 0, prim.vertexCount);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 9);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 10);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return;
  }

  if (command.material.isDistortion) {
    const prog = builtIn.distortionProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }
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
    gl.bindVertexArray(prim.vao);
    if (prim.ibo && prim.indexCount > 0) {
      gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
    } else {
      gl.drawArrays(prim.mode, 0, prim.vertexCount);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return;
  }

  if (command.depthOnly) {
    const prog = builtIn.depthPrePassProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }
    uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_model'),
      false,
      command.modelMatrix.elements,
    );
    gl.uniformMatrix4fv(
      getCachedUniformLocation(gl, prog, 'u_viewProjection'),
      false,
      command.camera.viewProjectionMatrix.elements,
    );
    gl.bindVertexArray(prim.vao);
    if (prim.ibo && prim.indexCount > 0) {
      gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
    } else {
      gl.drawArrays(prim.mode, 0, prim.vertexCount);
    }
    gl.bindVertexArray(null);
    return;
  }

  if (command.material.isRefractive) {
    const prog = builtIn.refractionProgram;
    if (store.activeProgramId !== prog.id) {
      gl.useProgram(prog.program);
      store.activeProgramId = prog.id;
    }
    const sceneCopy = command.sceneColorCopy
      ? (store.framebuffers.get(command.sceneColorCopy.id) ?? null)
      : null;
    uploadRefractionUniforms(
      gl,
      prog,
      command,
      prim.hasSkinning,
      store.textures,
      sceneCopy,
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
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return;
  }

  if (isFeatherMaterial(command.material)) {
    const program = builtIn.featherProgram;
    if (store.activeProgramId !== program.id) {
      gl.useProgram(program.program);
      store.activeProgramId = program.id;
    }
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
    bindLocalShadowSampler(gl, program, localRec, builtIn.fallbackWhiteTex);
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
    );
    gl.bindVertexArray(prim.vao);
    if (prim.ibo && prim.indexCount > 0) {
      gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
    } else {
      gl.drawArrays(prim.mode, 0, prim.vertexCount);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0 + 13);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    gl.activeTexture(gl.TEXTURE0 + 14);
    gl.bindTexture(gl.TEXTURE_2D, null);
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
  uploadFoliageWindUniforms(gl, program, command.environment, command.material);
  gl.uniform1i(
    getCachedUniformLocation(gl, program, 'u_hasVertexColor'),
    prim.hasVertexColor ? 1 : 0,
  );
  if (useExt && extCache && ext) {
    extCache.uploadUniforms(gl, program, ext);
  }
  if (isPbr) {
    lightsUbo?.ensureUploaded(
      gl,
      command.environment,
      command.camera.worldPosition,
      command.localShadows,
    );
    const localRec = command.localShadowMap
      ? (store.shadowMaps.get(command.localShadowMap.id) ?? null)
      : null;
    bindLocalShadowSampler(gl, program, localRec, builtIn.fallbackWhiteTex);
    const voxHandle = command.environment.iblShadows?.voxelTexture ?? null;
    const voxRec = voxHandle ? (store.textures3d.get(voxHandle.id) ?? null) : null;
    bindVoxelTexture3D(gl, program, voxRec, builtIn.fallbackTexture3D);
    if (probeAtlas) {
      probeAtlas.uploadUniforms(gl, program, command.environment.gi, builtIn.fallbackWhiteTex);
    }
    uploadSurfaceFxUniforms(gl, program, command);
    uploadParallaxUniforms(gl, program, command, store.textures, builtIn.fallbackWhiteTex);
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
    );
  } else if (program.id === builtIn.terrainSplatProgram.id) {
    lightsUbo?.ensureUploaded(
      gl,
      command.environment,
      command.camera.worldPosition,
      command.localShadows,
    );
    const localRec = command.localShadowMap
      ? (store.shadowMaps.get(command.localShadowMap.id) ?? null)
      : null;
    bindLocalShadowSampler(gl, program, localRec, builtIn.fallbackWhiteTex);
    if (probeAtlas) {
      probeAtlas.uploadUniforms(gl, program, command.environment.gi, builtIn.fallbackWhiteTex);
    }
    uploadSurfaceFxUniforms(gl, program, command);
    uploadTerrainSplatUniforms(gl, program, command, store.textures, builtIn.fallbackWhiteTex);
  }

  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
  if (isTerrainSplat) {
    gl.activeTexture(gl.TEXTURE0 + 7);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 8);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0 + 9);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}
