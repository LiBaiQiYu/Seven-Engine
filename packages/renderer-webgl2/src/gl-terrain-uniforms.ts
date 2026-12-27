import type { DrawPrimitiveCommand } from '@ure/renderer-core';
import type { GlTextureRecord } from './gl-resources';
import { type CompiledGlProgram, getCachedUniformLocation } from './gl-utils';

/**
 * Upload 4-layer height-blended terrain splat textures (units 7, 8, 9) and uniforms (ADR-0025).
 */
export function uploadTerrainSplatUniforms(
  gl: WebGL2RenderingContext,
  prog: CompiledGlProgram,
  command: DrawPrimitiveCommand,
  textures: ReadonlyMap<string, GlTextureRecord>,
  fallbackWhite: GlTextureRecord | null,
): void {
  const ts = command.material.terrainSplat;
  if (!ts) return;

  const loc = (n: string) => getCachedUniformLocation(gl, prog, n);
  const weightTex = ts.weightMap ? (textures.get(ts.weightMap.id) ?? null) : null;
  const albedoTex = ts.albedoAtlas ? (textures.get(ts.albedoAtlas.id) ?? null) : null;
  const nhTex = ts.normalHeightAtlas ? (textures.get(ts.normalHeightAtlas.id) ?? null) : null;

  gl.activeTexture(gl.TEXTURE0 + 7);
  gl.bindTexture(gl.TEXTURE_2D, weightTex?.texture ?? fallbackWhite?.texture ?? null);
  gl.uniform1i(loc('u_splatWeightMap'), 7);

  gl.activeTexture(gl.TEXTURE0 + 8);
  gl.bindTexture(gl.TEXTURE_2D, albedoTex?.texture ?? fallbackWhite?.texture ?? null);
  gl.uniform1i(loc('u_layerAlbedoAtlas'), 8);

  gl.activeTexture(gl.TEXTURE0 + 9);
  gl.bindTexture(gl.TEXTURE_2D, nhTex?.texture ?? fallbackWhite?.texture ?? null);
  gl.uniform1i(loc('u_layerNormalHeightAtlas'), 9);

  gl.uniform4f(
    loc('u_layerTileScales'),
    ts.layerTileScales[0],
    ts.layerTileScales[1],
    ts.layerTileScales[2],
    ts.layerTileScales[3],
  );
  gl.uniform2f(loc('u_layerTileAspect'), ts.layerTileAspect[0], ts.layerTileAspect[1]);
  gl.uniform4f(
    loc('u_layerPomWeights'),
    ts.layerPomWeights[0],
    ts.layerPomWeights[1],
    ts.layerPomWeights[2],
    ts.layerPomWeights[3],
  );
  gl.uniform4f(
    loc('u_layerNormalScales'),
    ts.layerNormalScales[0],
    ts.layerNormalScales[1],
    ts.layerNormalScales[2],
    ts.layerNormalScales[3],
  );
  gl.uniform1f(loc('u_heightBlendContrast'), ts.heightBlendContrast);
  gl.uniform1i(loc('u_triplanarCliffLayer'), ts.triplanarCliffLayer);
  gl.uniform1f(loc('u_triplanarScale'), ts.triplanarScale);
  gl.uniform2f(loc('u_cliffSlopeRange'), ts.cliffSlopeRange[0], ts.cliffSlopeRange[1]);
  gl.uniform1f(loc('u_macroVariationStrength'), ts.macroVariationStrength);
  gl.uniform1f(loc('u_macroScale'), ts.macroScale);
  gl.uniform1f(loc('u_biomeTintStrength'), ts.biomeTintStrength);
  gl.uniform1f(loc('u_terrainPomScale'), ts.pomScale);
  gl.uniform1i(loc('u_terrainPomSteps'), ts.pomSteps);
  gl.uniform1f(loc('u_terrainPomSelfShadow'), ts.pomSelfShadow);
  gl.uniform1f(loc('u_terrainPomCavity'), ts.pomCavity);
  gl.uniform3f(
    loc('u_shoreWetParams'),
    ts.shoreWetLevel,
    ts.shoreWetBandHeight,
    ts.shoreWetStrength,
  );
  gl.uniform1i(loc('u_dualBiomeAtlas'), ts.dualBiome ? 1 : 0);
}
