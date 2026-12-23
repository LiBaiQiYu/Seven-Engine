import { GRASS_INSTANCE_FLOATS, MESH_INSTANCE_FLOATS } from '@ure/renderer-core';
import type { GpuPrimitiveDesc } from '@ure/renderer-core';
import type { GpuDeviceLike } from './gpu-types';

type VertexBuffer = Parameters<
  GpuDeviceLike['createRenderPipeline']
>[0]['vertex']['buffers'][number];

export interface MeshExtFlags {
  readonly color: number;
  readonly tangent: number;
  readonly uv1: number;
}

export interface MeshVariantLayout {
  readonly key: string;
  readonly raster: Parameters<GpuDeviceLike['createRenderPipeline']>[0]['primitive'];
  readonly buffers: VertexBuffer[];
  readonly entry: string;
  readonly shadow?: string;
  readonly ext?: MeshExtFlags;
  readonly feather?: boolean;
}

function findExtFloatAttr(desc: GpuPrimitiveDesc, location: number, components: number) {
  const bytes = components * 4;
  return desc.attributes.find(
    (a) =>
      a.location === location &&
      a.type === 'float32' &&
      a.components === components &&
      a.strideBytes === desc.strideBytes &&
      a.offsetBytes >= 0 &&
      a.offsetBytes % 4 === 0 &&
      a.offsetBytes + bytes <= desc.strideBytes,
  );
}

/** Resolve WebGPU vertex buffer layouts and entry points for a mesh primitive (ADR-0103, ADR-0107). */
export function meshLayout(desc: GpuPrimitiveDesc) {
  const topology =
    desc.topology === 'points'
      ? 'point-list'
      : desc.topology === 'lines'
        ? 'line-list'
        : desc.topology === 'triangles'
          ? 'triangle-list'
          : 'line-strip';
  const raster: Parameters<GpuDeviceLike['createRenderPipeline']>[0]['primitive'] = { topology };
  if (topology === 'line-strip' && desc.indices)
    raster.stripIndexFormat = desc.indices instanceof Uint32Array ? 'uint32' : 'uint16';
  // A zero stride supplies the same missing attributes for every vertex.
  const defaults: VertexBuffer = { arrayStride: 0, attributes: [] };
  const buffer: VertexBuffer = { arrayStride: desc.strideBytes, attributes: [] };
  for (let i = 0; i < 3; i++) {
    const attr = desc.attributes.find((a) => a.location === i);
    if (!attr && i > 0) {
      defaults.attributes.push({
        shaderLocation: i,
        offset: 0,
        format: i === 1 ? 'float32x3' : 'float32x2',
      });
      continue;
    }
    if (!attr || attr.type !== 'float32' || attr.components !== (i === 2 ? 2 : 3)) return null;
    buffer.attributes.push({
      shaderLocation: i,
      offset: attr.offsetBytes,
      format: 'float32x' + attr.components,
    });
  }
  const fallback = defaults.attributes.length ? [defaults] : [];
  const key = JSON.stringify([buffer, defaults, raster]);

  // Optional PBR/detail streams (ADR-0103): TANGENT (3), COLOR_0 (4), TEXCOORD_1 (12).
  // Kept isolated from grass layout because grass instance attributes occupy locations 3 and 4.
  const tanAttr = findExtFloatAttr(desc, 3, 4);
  const colAttr = findExtFloatAttr(desc, 4, 4);
  const uv1Attr = findExtFloatAttr(desc, 12, 2);
  const hasExt = Boolean(tanAttr || colAttr || uv1Attr);
  let mainBuf: VertexBuffer = buffer;
  let mainFallback: VertexBuffer[] = fallback;
  let mainKey = key;
  let ext: MeshExtFlags | undefined;
  if (hasExt) {
    const extAttrs = [...buffer.attributes];
    const extDefAttrs = [...defaults.attributes];
    if (tanAttr)
      extAttrs.push({ shaderLocation: 3, offset: tanAttr.offsetBytes, format: 'float32x4' });
    else extDefAttrs.push({ shaderLocation: 3, offset: 0, format: 'float32x4' });
    if (colAttr)
      extAttrs.push({ shaderLocation: 4, offset: colAttr.offsetBytes, format: 'float32x4' });
    else extDefAttrs.push({ shaderLocation: 4, offset: 0, format: 'float32x4' });
    if (uv1Attr)
      extAttrs.push({ shaderLocation: 12, offset: uv1Attr.offsetBytes, format: 'float32x2' });
    else extDefAttrs.push({ shaderLocation: 12, offset: 0, format: 'float32x2' });
    mainBuf = { arrayStride: desc.strideBytes, attributes: extAttrs };
    mainFallback = extDefAttrs.length ? [{ arrayStride: 0, attributes: extDefAttrs }] : [];
    ext = { color: colAttr ? 1 : 0, tangent: tanAttr ? 1 : 0, uv1: uv1Attr ? 1 : 0 };
    mainKey = JSON.stringify([mainBuf, extDefAttrs, raster, ext]);
  }
  // Feather card stream (ADR-0107): CUSTOM_0..CUSTOM_4 at 7..11 and CUSTOM_5..CUSTOM_7 at 13..15.
  // Kept as its own layout because these slots overlap the instancing stream locations.
  const CUSTOM_LOCS = [7, 8, 9, 10, 11, 13, 14, 15] as const;
  const customAttrs = CUSTOM_LOCS.map((loc) => findExtFloatAttr(desc, loc, 4));
  const featherAttrs = [...buffer.attributes];
  const featherDefaults = [...defaults.attributes];
  let customCount = 0;
  for (let i = 0; i < CUSTOM_LOCS.length; i++) {
    const loc = CUSTOM_LOCS[i];
    if (loc === undefined) continue;
    const attr = customAttrs[i];
    if (attr) {
      featherAttrs.push({ shaderLocation: loc, offset: attr.offsetBytes, format: 'float32x4' });
      customCount++;
    } else {
      featherDefaults.push({ shaderLocation: loc, offset: 0, format: 'float32x4' });
    }
  }
  const featherBuf: VertexBuffer = { arrayStride: desc.strideBytes, attributes: featherAttrs };
  const featherFallback: VertexBuffer[] =
    customCount > 0 && featherDefaults.length
      ? [{ arrayStride: 0, attributes: featherDefaults }]
      : [];
  const featherKey = JSON.stringify([featherBuf, featherDefaults, raster, 'feather', customCount]);
  const skin: VertexBuffer = {
    arrayStride: 32,
    stepMode: 'vertex',
    attributes: [
      { format: 'float32x4', offset: 0, shaderLocation: 5 },
      { format: 'float32x4', offset: 16, shaderLocation: 6 },
    ],
  };
  const instances: VertexBuffer = {
    arrayStride: MESH_INSTANCE_FLOATS * 4,
    stepMode: 'instance',
    attributes: Array.from({ length: 5 }, (_, i) => ({
      format: 'float32x4',
      offset: i * 16,
      shaderLocation: 7 + i,
    })),
  };
  const emissive: VertexBuffer = {
    arrayStride: 16,
    stepMode: 'instance',
    attributes: [{ format: 'float32x4', offset: 0, shaderLocation: 13 }],
  };
  const anim: VertexBuffer = {
    arrayStride: 16,
    stepMode: 'instance',
    attributes: [{ format: 'float32x4', offset: 0, shaderLocation: 14 }],
  };
  const blade: VertexBuffer = {
    arrayStride: GRASS_INSTANCE_FLOATS * 4,
    stepMode: 'instance',
    attributes: [
      { format: 'float32x4', offset: 0, shaderLocation: 3 },
      { format: 'float32x4', offset: 16, shaderLocation: 4 },
    ],
  };
  return {
    needsDefaults: mainFallback.length > 0 || (customCount > 0 && featherDefaults.length > 0),
    grass: {
      key: key + '-grass',
      raster,
      buffers: [buffer, blade, ...fallback],
      entry: 'vs_grass',
    } satisfies MeshVariantLayout,
    static: {
      raster,
      key: mainKey,
      buffers: [mainBuf, ...mainFallback],
      entry: hasExt ? 'vs_main_ext' : 'vs_main',
      shadow: 'vs_shadow',
      ...(ext ? { ext } : {}),
    } satisfies MeshVariantLayout,
    skinned: {
      key: mainKey + '-skin',
      raster,
      buffers: [mainBuf, skin, ...mainFallback],
      entry: hasExt ? 'vs_skinned_ext' : 'vs_skinned',
      shadow: 'vs_shadow_skinned',
      ...(ext ? { ext } : {}),
    } satisfies MeshVariantLayout,
    instanced: {
      key: mainKey + '-instances',
      raster,
      buffers: [mainBuf, instances, ...mainFallback],
      entry: hasExt ? 'vs_instanced_ext' : 'vs_instanced',
      shadow: 'vs_shadow_instanced',
      ...(ext ? { ext } : {}),
    } satisfies MeshVariantLayout,
    instancedEmissive: {
      key: mainKey + '-instances-emissive',
      raster,
      buffers: [mainBuf, instances, emissive, ...mainFallback],
      entry: hasExt ? 'vs_instanced_emissive_ext' : 'vs_instanced_emissive',
      shadow: 'vs_shadow_instanced',
      ...(ext ? { ext } : {}),
    } satisfies MeshVariantLayout,
    instancedVat: {
      key: key + '-instances-vat',
      raster,
      buffers: [buffer, instances, skin, anim, ...fallback],
      entry: 'vs_instanced_vat',
      shadow: 'vs_shadow_instanced_vat',
    } satisfies MeshVariantLayout,
    feather: {
      key: featherKey,
      raster,
      buffers: [featherBuf, ...featherFallback],
      entry: 'vs_feather',
      shadow: 'vs_feather_shadow',
      feather: true,
    } satisfies MeshVariantLayout,
    featherSkinned: {
      key: featherKey + '-skin',
      raster,
      buffers: [featherBuf, skin, ...featherFallback],
      entry: 'vs_feather_skinned',
      shadow: 'vs_feather_shadow_skinned',
      feather: true,
    } satisfies MeshVariantLayout,
  };
}
