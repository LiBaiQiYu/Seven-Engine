import type { DrawInstancedMeshCommand, DrawPrimitiveCommand } from '@ure/renderer-core';
import type { GpuTextureViewLike } from './gpu-types';
import type { MeshTexture } from './mesh-texture';
import {
  DISSOLVE_FLOATS,
  MESH_FLOATS,
  OVERLAY_FLOATS,
  PARALLAX_FLOATS,
  SCATTER_FLOATS,
  TERRAIN_FLOATS,
  packLens,
  packMeshUniforms,
} from './mesh-uniforms';
import { color, put } from './uniform-helpers';
import { packOverlay } from './world-overlay';

export interface MeshPassPackInput {
  readonly scratch: Float32Array;
  readonly command: DrawPrimitiveCommand | DrawInstancedMeshCommand;
  readonly hasShadowMap: boolean;
  readonly terrain: DrawPrimitiveCommand['material']['terrainSplat'];
  readonly distortion: boolean;
  readonly lens: boolean;
  readonly optical: boolean;
  readonly scene: GpuTextureViewLike | null;
  readonly sceneDepth: GpuTextureViewLike | null;
  readonly normal: MeshTexture | null;
  readonly overlay: MeshTexture | null;
  readonly pom: DrawPrimitiveCommand['material']['parallax'];
  readonly height: MeshTexture | null;
  readonly base: MeshTexture;
  readonly emission: MeshTexture;
  readonly fallback: MeshTexture | null;
}

/** Pack mesh uniforms, optical/FX extensions, and sRGB color-space flags, returning float count to upload. */
export function packMeshPassUniforms(input: MeshPassPackInput): number {
  const {
    scratch: d,
    command,
    hasShadowMap,
    terrain,
    distortion,
    lens,
    optical,
    scene,
    sceneDepth,
    normal,
    overlay,
    pom,
    height,
    base,
    emission,
    fallback,
  } = input;
  const m = 'batch' in command ? command.batch.material : command.material;
  const ov = command.environment.worldOverlay;

  packMeshUniforms(d, command, hasShadowMap, terrain);
  if (distortion && !('batch' in command)) {
    d.set(command.camera.viewMatrix.elements, 80);
    d[158] = command.viewportPhysicalWidth ?? 1;
    d[159] = command.viewportPhysicalHeight ?? 1;
    d[144] = m.distortionMode === 'heatwave' ? 2 : m.distortionMode === 'shockwave' ? 1 : 0;
    d[145] = m.distortionStrength;
    d[146] = m.distortionPhase;
    d[147] = m.distortionNoiseScale;
    d[148] = Number(!!sceneDepth);
    d[149] = m.distortionSwirl;
    d[150] = m.distortionHorizonRadius;
    color(d, 152, m.distortionRingColor, m.distortionRingIntensity);
  }
  if (lens && !('batch' in command)) packLens(d, command, !!scene, !!sceneDepth, !!normal);
  // light.w is reset to zero by packMeshUniforms, so inactive overlays need no tail upload.
  if (overlay) {
    d[55] = 1;
    packOverlay(d, TERRAIN_FLOATS, ov, true);
  }
  if (pom && height) {
    d[159] = m.stylized ? 3 : 2;
    put(d, OVERLAY_FLOATS, pom.uvScale, pom.scale, Math.trunc(pom.steps), pom.selfShadowStrength);
    put(
      d,
      OVERLAY_FLOATS + 4,
      pom.cavityStrength,
      pom.normalStrength,
      Number(pom.displaceBaseUv),
      0,
    );
  } else if (terrain) {
    put(
      d,
      OVERLAY_FLOATS,
      terrain.layerTileAspect[0],
      terrain.layerTileAspect[1],
      m.wetness,
      m.wetPuddleScale,
    );
    put(
      d,
      OVERLAY_FLOATS + 4,
      terrain.shoreWetLevel,
      terrain.shoreWetBandHeight,
      terrain.shoreWetStrength,
      terrain.dualBiome ? 1 : 0,
    );
  }
  const pbr = !optical && !terrain && m.shadingModel === 'pbr';
  const sss = pbr ? m.subsurface : null;
  let count =
    height || terrain
      ? PARALLAX_FLOATS
      : overlay
        ? OVERLAY_FLOATS
        : lens || (!distortion && d[159] === 1)
          ? TERRAIN_FLOATS
          : MESH_FLOATS;
  if (sss && sss.strength > 0.001) {
    d[159] = (d[159] ?? 0) | 4;
    color(d, PARALLAX_FLOATS, sss.color, sss.strength);
    put(d, PARALLAX_FLOATS + 4, sss.power, sss.distortion, 0, 0);
    count = SCATTER_FLOATS;
  }
  const dissolve = pbr ? m.dissolve : null;
  if (dissolve && dissolve.progress > 0.001) {
    d[159] = (d[159] ?? 0) | 8;
    color(d, SCATTER_FLOATS, dissolve.edgeColor, dissolve.edgeIntensity);
    put(d, SCATTER_FLOATS + 4, dissolve.progress, dissolve.noiseScale, dissolve.edgeWidth, 0);
    count = DISSOLVE_FLOATS;
  }
  const holo = pbr ? m.hologram : null;
  if (holo && holo.strength > 0.001) {
    d[159] = (d[159] ?? 0) | 16;
    color(d, DISSOLVE_FLOATS, holo.color, holo.strength);
    put(d, DISSOLVE_FLOATS + 4, holo.scanlineDensity, holo.phase, 0, 0);
    count = DISSOLVE_FLOATS + 8;
  }
  if (!optical && base !== fallback && base.isSrgb) {
    d[159] = (d[159] ?? 0) | 32;
  }
  if (!optical && emission !== fallback && emission.isSrgb) {
    d[159] = (d[159] ?? 0) | 64;
  }
  if (!optical && m.alphaMap) {
    d[159] = (d[159] ?? 0) | 128;
  }
  if (!optical && m.useVertexAlpha) {
    d[159] = (d[159] ?? 0) | 256;
  }
  return count;
}
