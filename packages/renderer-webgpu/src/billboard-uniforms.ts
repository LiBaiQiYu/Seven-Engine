import {
  resolvePhysicalDofParams,
  toneMappingModeToInt,
  type DrawInstancedBillboardsCommand,
  type DrawRibbonsCommand,
} from '@ure/renderer-core';
import { color, put } from './uniform-helpers';

export const BILLBOARD_UNIFORM_FLOATS = 68;
export const RIBBON_UNIFORM_FLOATS = 32;

const BILLBOARD_MODES = {
  standard: 0,
  fire: 1,
  smoke: 2,
  spark: 3,
  frost: 4,
  electric: 5,
} as const;

/** Pack ribbon strip uniforms (128 bytes = 32 floats). */
export function packRibbonUniforms(
  d: Float32Array,
  cmd: DrawRibbonsCommand,
  hasCopy: boolean,
): number {
  const { batch, camera, environment } = cmd;
  const post = environment.postProcess;
  d.set(camera.viewProjectionMatrix.elements);
  d[16] = camera.worldPosition.x;
  d[17] = camera.worldPosition.y;
  d[18] = camera.worldPosition.z;
  d[19] = batch.coreSharpness ?? 5.5;
  d[20] = batch.coreIntensity ?? 3.2;
  d[21] = batch.time ?? 0;
  d[22] = Number(batch.blendMode === 'premultiplied');
  d[23] = 0;
  d[24] = camera.near;
  d[25] = camera.far;
  d[26] = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
  d[27] = hasCopy ? (batch.softFadeDistance ?? 0) : 0;
  d[28] = !cmd.applyOutputEncoding ? -1 : toneMappingModeToInt(post.toneMapping);
  d[29] = post.exposure;
  d[30] = post.gamma;
  d[31] = 0;
  return RIBBON_UNIFORM_FLOATS;
}

/** Pack billboard uniforms including DOF bokeh & alphaCutoff parameters (272 bytes = 68 floats, ADR-0121). */
export function packBillboardUniforms(
  d: Float32Array,
  cmd: DrawInstancedBillboardsCommand,
  hasCopy: boolean,
): number {
  const { batch, camera, environment } = cmd;
  const v = camera.viewMatrix.elements;
  const post = environment.postProcess;
  d.set(camera.viewProjectionMatrix.elements);
  for (let i = 0; i < 3; i++) {
    d[16 + i] = v[i * 4] ?? 0;
    d[20 + i] = v[i * 4 + 1] ?? 0;
  }
  d[19] = Math.max(batch.tilesX ?? 1, 1);
  d[23] = Math.max(batch.tilesY ?? 1, 1);
  const mode = BILLBOARD_MODES[batch.shadingMode ?? 'standard'];
  put(
    d,
    32,
    mode,
    batch.time ?? 0,
    Number(batch.blendMode === 'premultiplied'),
    batch.stretchFactor ?? 0.18,
  );
  if (mode === 1 || mode === 2 || mode === 4) {
    const { sun, ambient } = environment;
    const scale = sun.intensity * 0.55;
    put(d, 36, v[2] ?? 0, v[6] ?? 0, v[10] ?? 0, 0);
    put(d, 40, sun.direction.x, sun.direction.y, sun.direction.z, 0);
    put(d, 44, sun.color.r * scale, sun.color.g * scale, sun.color.b * scale, 0);
    color(d, 48, ambient.skyColor, 0);
    color(d, 52, ambient.groundColor, 0);
  }
  d[24] = camera.near;
  d[25] = camera.far;
  d[26] = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
  d[27] = hasCopy ? (batch.softFadeDistance ?? 0) : 0;
  d[28] = !cmd.applyOutputEncoding ? -1 : toneMappingModeToInt(post.toneMapping);
  d[29] = post.exposure;
  d[30] = post.gamma;
  d[31] = 0;

  const bokehActive = Boolean(batch.bokeh && post.dofEnabled);
  const dof = resolvePhysicalDofParams(post);
  const maxBlur = bokehActive ? dof.maxBlur : 0;
  const minPx = Math.max(batch.bokehMinPixels ?? 1.5, 0.5);
  put(d, 56, dof.focusDistance, dof.focusRange, maxBlur, minPx);
  put(d, 60, v[2] ?? 0, v[6] ?? 0, v[10] ?? -1, v[14] ?? 0);
  const focalPx =
    Math.abs(camera.projectionMatrix.elements[5] ?? 1) *
    Math.max(cmd.viewportPhysicalHeight ?? 1, 1) *
    0.5;
  put(d, 64, focalPx, Math.max(batch.alphaCutoff ?? 0, 0), bokehActive ? 1 : 0, 0);
  return BILLBOARD_UNIFORM_FLOATS;
}
