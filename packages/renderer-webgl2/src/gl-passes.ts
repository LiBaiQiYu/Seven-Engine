import type {
  DrawPrimitiveCommand,
  DrawShadowCasterCommand,
  ShadowMapHandle,
  ShadowViewportRect,
} from '@ure/renderer-core';
import { uploadDistortionUniforms } from './distortion-shader';
import { uploadFoliageWindUniforms } from './foliage-wind-chunk';
import type { GlLightsUbo } from './gl-lights-ubo';
import type { GlLightProbeAtlas } from './gl-probe-atlas';
import type { GlBuiltInResources } from './gl-programs';
import { uploadRefractionUniforms } from './gl-refraction-uniforms';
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
import {
  uploadShadowDissolveUniforms,
  uploadShadowMaskUniforms,
  uploadSurfaceFxUniforms,
} from './surface-fx-chunk';

/**
 * Low-level WebGL2 shadow-map depth pass and mesh draw dispatch helpers (PBR, Refraction, Distortion).
 */

export function executeBeginShadowPass(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  shadowMap: ShadowMapHandle,
  viewportRect?: ShadowViewportRect,
): void {
  const rec = store.shadowMaps.get(shadowMap.id);
  if (!rec) return;

  // Unbind shadow texture unit 5 to prevent WebGL2 FBO feedback loop
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, null);

  gl.bindFramebuffer(gl.FRAMEBUFFER, rec.framebuffer);
  store.boundFramebufferId = null;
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
  if (!viewportRect || viewportRect.clear) {
    if (gl.SCISSOR_TEST !== undefined) gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, rec.resolution, rec.resolution);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
  }
  if (viewportRect) {
    gl.viewport(viewportRect.x, viewportRect.y, viewportRect.width, viewportRect.height);
    if (gl.SCISSOR_TEST !== undefined && typeof gl.scissor === 'function') {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(viewportRect.x, viewportRect.y, viewportRect.width, viewportRect.height);
    }
  } else {
    gl.viewport(0, 0, rec.resolution, rec.resolution);
  }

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
  if (command.material?.dissolve && command.material.dissolve.progress >= 0.999) {
    return;
  }
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  const prog = builtIn.shadowProgram;
  if (store.activeProgramId !== prog.id) {
    gl.useProgram(prog.program);
    store.activeProgramId = prog.id;
  }
  uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
  uploadFoliageWindUniforms(gl, prog, command.environment, command.material);
  uploadShadowDissolveUniforms(gl, prog, command);
  uploadShadowMaskUniforms(gl, prog, command.material, store.textures, builtIn.fallbackWhiteTex);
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

  const disableCull = command.material?.cullMode === 'none';
  if (disableCull) gl.disable(gl.CULL_FACE);
  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
  if (disableCull) gl.enable(gl.CULL_FACE);
}

export function executeEndShadowPass(gl: WebGL2RenderingContext, store: GlStateAndResources): void {
  if (gl.SCISSOR_TEST !== undefined) {
    gl.disable(gl.SCISSOR_TEST);
  }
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
  hasFloatColorBuffer: boolean = true,
  probeAtlas?: GlLightProbeAtlas,
  lightsUbo?: GlLightsUbo,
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
    uploadWaterUniforms(gl, prog, command, store.textures, sceneCopy, builtIn.fallbackWhiteTex);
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

  const isTerrainSplat = command.material.shadingModel === 'pbr' && command.material.isTerrainSplat;
  const program =
    command.material.shadingModel === 'unlit'
      ? builtIn.unlitProgram
      : command.material.shadingModel === 'lit-basic'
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
  if (program.id === builtIn.pbrProgram.id) {
    lightsUbo?.ensureUploaded(gl, command.environment, command.camera.worldPosition);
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
    lightsUbo?.ensureUploaded(gl, command.environment, command.camera.worldPosition);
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
