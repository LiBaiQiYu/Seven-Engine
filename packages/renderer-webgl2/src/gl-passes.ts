import type {
  DrawPrimitiveCommand,
  DrawShadowCasterCommand,
  ShadowMapHandle,
} from '@ure/renderer-core';
import { uploadDistortionUniforms } from './distortion-shader';
import type { GlBuiltInResources } from './gl-programs';
import { uploadRefractionUniforms } from './gl-refraction-uniforms';
import type { GlStateAndResources } from './gl-state';
import {
  type UniformUploadScratch,
  uploadDrawUniforms,
  uploadSkinningUniforms,
} from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { uploadWaterUniforms } from './gl-water-uniforms';

/**
 * Low-level WebGL2 shadow-map depth pass and mesh draw dispatch helpers (PBR, Refraction, Distortion).
 */

export function executeBeginShadowPass(
  gl: WebGL2RenderingContext,
  store: GlStateAndResources,
  builtIn: GlBuiltInResources,
  shadowMap: ShadowMapHandle,
): void {
  const rec = store.shadowMaps.get(shadowMap.id);
  if (!rec) return;

  // Unbind shadow texture unit 5 to prevent WebGL2 FBO feedback loop
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, null);

  gl.bindFramebuffer(gl.FRAMEBUFFER, rec.framebuffer);
  store.boundFramebufferId = null;
  gl.viewport(0, 0, rec.resolution, rec.resolution);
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
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);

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
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  const prog = builtIn.shadowProgram;
  uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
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

  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
}

export function executeEndShadowPass(gl: WebGL2RenderingContext, store: GlStateAndResources): void {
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

  const program =
    command.material.shadingModel === 'unlit'
      ? builtIn.unlitProgram
      : command.material.shadingModel === 'lit-basic'
        ? builtIn.litProgram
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

  gl.bindVertexArray(prim.vao);
  if (prim.ibo && prim.indexCount > 0) {
    gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
  } else {
    gl.drawArrays(prim.mode, 0, prim.vertexCount);
  }
  gl.bindVertexArray(null);
}
