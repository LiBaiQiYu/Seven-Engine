import { WIND_FLOATS } from './foliage-wind';
import {
  type DrawInstancedGrassCommand,
  type DrawInstancedMeshCommand,
  type DrawPrimitiveCommand,
} from '@ure/renderer-core/contract';
import {
  CLIPPING_UNIFORM_FLOATS,
  SHADER_EXT_UNIFORM_FLOATS,
  type TerrainSplatParams,
} from '@ure/renderer-core/material';
import { toneMappingModeToInt } from '@ure/renderer-core/pipeline';
import { FEATHER_UNIFORM_FLOATS } from '@ure/renderer-core/experimental';

export const MESH_FLOATS = 168;
export const TERRAIN_FLOATS = MESH_FLOATS + 20;
export const OVERLAY_FLOATS = TERRAIN_FLOATS + 16;
export const PARALLAX_FLOATS = OVERLAY_FLOATS + 8;
export const SCATTER_FLOATS = PARALLAX_FLOATS + 8;
export const DISSOLVE_FLOATS = SCATTER_FLOATS + 8;
/** Start of the wind block inside the packed mesh uniform buffer. */
export const WIND_OFFSET_FLOATS = DISSOLVE_FLOATS + 8;
/** Start of the feather uniform block (after the 24-float wind block). */
export const FEATHER_OFFSET_FLOATS = WIND_OFFSET_FLOATS + WIND_FLOATS;
/** Total mesh uniform block size including the 80-float feather block. */
export const FULL_MESH_FLOATS = FEATHER_OFFSET_FLOATS + FEATHER_UNIFORM_FLOATS;
/** Start of the 32-float user shader extension uniform block (ADR-0112). */
export const EXT_OFFSET_FLOATS = FULL_MESH_FLOATS;
/** Total mesh uniform block size including the 32-float extension block. */
export const EXT_FULL_MESH_FLOATS = EXT_OFFSET_FLOATS + SHADER_EXT_UNIFORM_FLOATS;
/** Start of the 20-float local clipping planes block (ADR-0113). */
export const CLIP_OFFSET_FLOATS = EXT_FULL_MESH_FLOATS;
/** Total mesh uniform block size including the 20-float clipping block. */
export const CLIP_FULL_MESH_FLOATS = CLIP_OFFSET_FLOATS + CLIPPING_UNIFORM_FLOATS;
function vector(dst: Float32Array, offset: number, x: number, y: number, z: number, w: number) {
  dst[offset] = x;
  dst[offset + 1] = y;
  dst[offset + 2] = z;
  dst[offset + 3] = w;
}

// Offsets are in floats. WGSL mat3x3f columns each occupy a full 16-byte slot.
export function packMeshUniforms(
  dst: Float32Array,
  command: DrawPrimitiveCommand | DrawInstancedMeshCommand,
  shadows: boolean,
  t: TerrainSplatParams | null,
) {
  // WebGL2 uses its PBR program for instanced batches.
  const basic = !('batch' in command) && command.material.shadingModel === 'lit-basic';
  const m = 'batch' in command ? command.batch.material : command.material;
  dst[159] = 0;
  dst[157] = m.normalScale;
  dst[158] = m.ssrIntensity;
  vector(dst, 160, m.uvScale[0], m.uvScale[1], m.uvOffset[0], m.uvOffset[1]);
  if (t) {
    dst.set(t.layerTileScales, 164);
    dst.set(t.layerPomWeights, 168);
    dst.set(t.layerNormalScales, 172);
    vector(
      dst,
      176,
      t.heightBlendContrast,
      t.triplanarCliffLayer,
      t.triplanarScale,
      t.macroVariationStrength,
    );
    vector(
      dst,
      180,
      t.cliffSlopeRange[0],
      t.cliffSlopeRange[1],
      t.macroScale,
      m.baseColorTexture ? t.biomeTintStrength : 0,
    );
    vector(dst, 184, t.pomScale, t.pomSteps, t.pomSelfShadow, t.pomCavity);
  } else {
    // Standard PBR reuses the first terrain/lens vector.
    const s = m.shadingModel === 'pbr' ? m.stylized : null;
    vector(dst, 164, m.wetness, m.wetPuddleScale, s?.triplanarScale ?? 0, s?.gradientStrength ?? 0);
    if (s) {
      dst[159] = 1;
      const a = s.gradientBottomColor,
        b = s.gradientTopColor,
        r = s.rimColor,
        h = s.highlightColor;
      vector(dst, 168, a.r, a.g, a.b, s.gradientMinY);
      vector(dst, 172, b.r, b.g, b.b, s.gradientMaxY);
      vector(dst, 176, r.r, r.g, r.b, s.rimIntensity);
      vector(dst, 180, h.r, h.g, h.b, s.highlightIntensity);
      vector(dst, 184, s.rimPower, s.rimSkyBias, s.clearcoat, s.clearcoatRoughness);
    }
  }
  packSceneUniforms(dst, command, shadows, basic);
  const base = m.baseColor,
    e = m.emissiveColor;
  vector(dst, 64, base.r, base.g, base.b, base.a);
  vector(
    dst,
    68,
    basic ? m.specularStrength : m.metallic,
    basic ? m.shininess : m.roughness,
    m.occlusionStrength,
    m.alphaMode === 'mask' ? m.alphaCutoff : 0,
  );
  vector(
    dst,
    72,
    e.r,
    e.g,
    e.b,
    basic ? 2 : m.shadingModel === 'unlit' ? 1 : m.shadingModel === 'shadow-only' ? 3 : 0,
  );
}
export function packSceneUniforms(
  dst: Float32Array,
  command: DrawPrimitiveCommand | DrawInstancedMeshCommand | DrawInstancedGrassCommand,
  shadows: boolean,
  basic = false,
) {
  const { camera, environment } = command;
  const { sun, ambient, postProcess: post, debugViewMode } = environment;
  dst.set(camera.viewProjectionMatrix.elements, 0);
  if ('modelMatrix' in command) {
    dst.set(command.modelMatrix.elements, 16);
    const normal = command.normalMatrix.elements;
    for (let i = 0; i < 9; i++) dst[32 + i + Math.floor(i / 3)] = normal[i] ?? 0;
  }
  const csm = basic ? undefined : command.csm;
  const cfg = environment.shadows;
  const cascades = shadows ? (csm?.cascadeCount ?? 1) : 0;
  vector(dst, 144, cascades, cfg.bias, cfg.normalBias, cfg.pcfEnabled ? 1 : 0);
  if (shadows) {
    // Basic lighting samples the entire atlas with the first light matrix.
    dst[156] = basic && (command.csm?.cascadeCount ?? 1) > 1 ? -1 : 0;
    if (csm && cascades > 1) {
      dst.set(csm.matrices, 80);
      dst.set(csm.splitDepths, 148);
      const view = camera.viewMatrix.elements;
      for (let i = 0; i < 4; i++) dst[152 + i] = view[i * 4 + 2] ?? 0;
      dst[156] = csm.blendFraction;
    } else if (command.lightViewProjection) dst.set(command.lightViewProjection.elements, 80);
  }
  const eye = camera.worldPosition;
  vector(dst, 44, eye.x, eye.y, eye.z, camera.far);
  const dir = sun.direction;
  vector(dst, 48, dir.x, dir.y, dir.z, sun.intensity);
  vector(dst, 52, sun.color.r, sun.color.g, sun.color.b, 0);
  const sky = ambient.skyColor,
    ground = ambient.groundColor;
  vector(dst, 56, sky.r, sky.g, sky.b, ambient.intensity);
  vector(dst, 60, ground.r, ground.g, ground.b, ambient.iblIntensity);
  const mode = toneMappingModeToInt(post.toneMapping);
  vector(
    dst,
    76,
    command.applyOutputEncoding ? mode : -1,
    post.exposure,
    post.gamma,
    debugViewMode === 'normals' ? 1 : debugViewMode === 'depth' ? 2 : 0,
  );
}

// Lens and terrain are mutually exclusive. Reuse terrain slots and the unused shadow matrix.
export function packLens(
  dst: Float32Array,
  cmd: DrawPrimitiveCommand,
  hasColor: boolean,
  hasDepth: boolean,
  normal: boolean,
) {
  const m = cmd.material;
  const { camera } = cmd;
  dst.set(camera.viewMatrix.elements, 80);
  dst[158] = cmd.viewportPhysicalWidth ?? 1;
  dst[159] = cmd.viewportPhysicalHeight ?? 1;
  const rim = m.fresnelRimColor,
    tint = m.refractionTint;
  vector(
    dst,
    164,
    m.transmission,
    m.ior,
    m.refractionThickness,
    cmd.environment.refraction.quality === 'full' ? m.chromaticDispersion : 0,
  );
  vector(dst, 168, rim.r, rim.g, rim.b, m.fresnelRimIntensity);
  vector(dst, 172, tint.r, tint.g, tint.b, m.fresnelPower);
  vector(
    dst,
    176,
    camera.near,
    camera.far,
    Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0,
    cmd.sceneColorPyramidMaxMip ?? 0,
  );
  vector(
    dst,
    180,
    Number(hasColor),
    Number(hasDepth),
    Number(normal),
    m.refractionStyle === 'water'
      ? 1
      : m.refractionStyle === 'shield'
        ? 2
        : m.refractionStyle === 'portal'
          ? 3
          : 0,
  );
  vector(
    dst,
    184,
    m.refractionWaveScale,
    m.refractionPhase,
    m.refractionWaveStrength,
    m.depthAbsorption,
  );
  const edge = m.intersectionEdgeColor;
  vector(dst, 144, edge.r, edge.g, edge.b, m.intersectionEdgeIntensity);
  dst[148] = m.intersectionEdgeWidth;
}
