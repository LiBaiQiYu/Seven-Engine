import type {
  DrawShadowCasterCommand,
  ShadowMapHandle,
  ShadowViewportRect,
} from '@ure/renderer-core';
import { uploadFoliageWindUniforms } from './foliage-wind-chunk';
import { isFeatherMaterial } from '@ure/renderer-core/experimental';
import { uploadFeatherUniforms } from './gl-feather-uniforms';
import { uploadClippingUniforms } from './gl-clipping';
import type { GlBuiltInResources } from './gl-programs';
import type { GlShaderExtensionCache } from './gl-shader-ext';
import { SHADOW_DEPTH_FRAGMENT_SHADER, SHADOW_DEPTH_VERTEX_SHADER } from './postprocess-shaders';
import type { GlStateAndResources } from './gl-state';
import { type UniformUploadScratch, uploadSkinningUniforms } from './gl-uniforms';
import { getCachedUniformLocation } from './gl-utils';
import { uploadShadowDissolveUniforms, uploadShadowMaskUniforms } from './surface-fx-chunk';

/**
 * Low-level WebGL2 shadow-map depth pass helpers shared by `gl-passes.ts` and `WebGL2Backend`.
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

  // Unbind shadow texture units 5 & 15 to prevent WebGL2 FBO feedback loop
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0 + 15);
  gl.bindTexture(gl.TEXTURE_2D, null);
  store.frameCache.invalidateTextures();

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
  extCache?: GlShaderExtensionCache,
  scratch?: UniformUploadScratch,
): void {
  if (command.material?.dissolve && command.material.dissolve.progress >= 0.999) {
    return;
  }
  const prim = store.meshes.get(command.mesh.id)?.primitives[command.primitiveIndex];
  if (!prim) return;

  const featherShadow = Boolean(command.material && isFeatherMaterial(command.material));
  const ext = command.material?.shaderExtension;
  const useExtShadow =
    !featherShadow &&
    Boolean(extCache && ext && ext.affectsShadow !== false && ext.glsl?.vertexTransform);
  const prog = featherShadow
    ? builtIn.featherShadowProgram
    : useExtShadow && extCache && ext
      ? extCache.getShadowProgram(gl, SHADOW_DEPTH_VERTEX_SHADER, SHADOW_DEPTH_FRAGMENT_SHADER, ext)
      : builtIn.shadowProgram;
  if (store.activeProgramId !== prog.id) {
    gl.useProgram(prog.program);
    store.activeProgramId = prog.id;
  }
  if (useExtShadow && extCache && ext) {
    extCache.uploadUniforms(gl, prog, ext);
  }
  uploadSkinningUniforms(gl, prog, prim.hasSkinning, command.jointMatrices);
  uploadFoliageWindUniforms(gl, prog, command.environment, command.material);
  if (featherShadow && command.material) {
    uploadFeatherUniforms(gl, prog, command.material);
  }
  uploadShadowDissolveUniforms(gl, prog, command);
  uploadShadowMaskUniforms(gl, prog, command.material, store.textures, builtIn.fallbackWhiteTex);
  if (scratch) uploadClippingUniforms(gl, prog, command.material ?? null, scratch.clipPlanes, true);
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
  store.frameCache.invalidateTextures();
}
