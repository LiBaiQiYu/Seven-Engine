import { GRASS_INSTANCE_FLOATS, MESH_INSTANCE_FLOATS } from '@ure/renderer-core';
import type { GpuPrimitiveDesc, RenderPipelineState } from '@ure/renderer-core';
import type { GpuDeviceLike, GpuShaderModuleLike } from './gpu-types';

export type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type VertexBuffer = Parameters<
  GpuDeviceLike['createRenderPipeline']
>[0]['vertex']['buffers'][number];

export interface MeshExtFlags {
  readonly color: number;
  readonly tangent: number;
  readonly uv1: number;
}

interface MeshVariantLayout {
  readonly key: string;
  readonly raster: Parameters<GpuDeviceLike['createRenderPipeline']>[0]['primitive'];
  readonly buffers: VertexBuffer[];
  readonly entry: string;
  readonly shadow?: string;
  readonly ext?: MeshExtFlags;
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
  const blade: VertexBuffer = {
    arrayStride: GRASS_INSTANCE_FLOATS * 4,
    stepMode: 'instance',
    attributes: [
      { format: 'float32x4', offset: 0, shaderLocation: 3 },
      { format: 'float32x4', offset: 16, shaderLocation: 4 },
    ],
  };
  return {
    needsDefaults: mainFallback.length > 0,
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
  };
}

export class MeshPipelines {
  private readonly layouts = new Map<string, Map<string, Map<string, Pipeline>>>();
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
  ) {}
  public resolve(
    layout: MeshVariantLayout,
    format: string,
    depth: boolean,
    state: RenderPipelineState,
    depthOnly: boolean,
    terrain: boolean,
    normal: boolean,
    lens: boolean,
    distortion: boolean,
    mrt: boolean,
    foliage = false,
    samples: 1 | 4 = 1,
  ): Pipeline {
    let formats = this.layouts.get(layout.key);
    if (!formats) {
      formats = new Map();
      this.layouts.set(layout.key, formats);
    }
    let cache = formats.get(format);
    if (!cache) {
      cache = new Map();
      formats.set(format, cache);
    }
    const compare = !state.depthTest
      ? 'always'
      : state.depthCompare === 'lequal'
        ? 'less-equal'
        : state.depthCompare;
    const write = state.depthTest && state.depthWrite;
    const color = !depthOnly && state.colorWrite !== false;
    const blend = !state.blend
      ? 0
      : state.blendMode === 'additive'
        ? 1
        : state.blendMode === 'premultiplied'
          ? 2
          : 3;
    const cull = state.cullMode === 'none' ? 0 : state.cullMode === 'front' ? 1 : 2;
    const test = compare === 'always' ? 0 : compare === 'never' ? 1 : compare === 'less' ? 2 : 3;
    const isTriList = layout.raster.topology === 'triangle-list';
    const biasSlope = isTriList ? (state.polygonOffsetFactor ?? 0) : 0;
    const biasUnits = isTriList ? Math.round(state.polygonOffsetUnits ?? 0) : 0;
    const a2c = samples > 1 && Boolean(state.alphaToCoverage);
    const baseKey =
      blend |
      (cull << 2) |
      (test << 4) |
      (depth ? 64 : 0) |
      (write ? 128 : 0) |
      (color ? 256 : 0) |
      (terrain ? 512 : 0) |
      (normal ? 1024 : 0) |
      (lens ? 2048 : 0) |
      (distortion ? 4096 : 0) |
      (mrt ? 8192 : 0) |
      (foliage ? 16384 : 0) |
      (samples > 1 ? 32768 : 0) |
      (a2c ? 65536 : 0);
    const key =
      biasSlope !== 0 || biasUnits !== 0 ? `${baseKey}|${biasSlope}|${biasUnits}` : `${baseKey}`;
    let pipeline = cache.get(key);
    if (!pipeline) {
      const component = {
        srcFactor: blend === 3 ? 'src-alpha' : 'one',
        dstFactor: blend === 1 ? 'one' : 'one-minus-src-alpha',
      } as const;
      const entry =
        layout.entry === 'vs_grass'
          ? 'fs_grass'
          : distortion
            ? 'fs_distortion'
            : lens
              ? 'fs_lens'
              : terrain
                ? 'fs_terrain'
                : normal
                  ? 'fs_normal'
                  : 'fs_main';
      const constants: Record<string, number> = {};
      if (foliage) constants['foliageEnabled'] = 1;
      if (layout.ext) {
        constants['hasVertexColor'] = layout.ext.color;
        constants['hasVertexTangent'] = layout.ext.tangent;
        constants['hasVertexUv1'] = layout.ext.uv1;
      }
      pipeline = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: this.shader,
          entryPoint: layout.entry,
          buffers: layout.buffers,
          ...(Object.keys(constants).length ? { constants } : {}),
        },
        fragment: {
          module: this.shader,
          entryPoint: mrt ? entry + '_mrt' : entry,
          targets: [
            {
              format,
              writeMask: color ? 15 : 0,
              ...(blend ? { blend: { color: component, alpha: component } } : {}),
            },
            ...(mrt
              ? [
                  {
                    format: 'rgba16float',
                    writeMask: color ? 15 : 0,
                    ...(blend ? { blend: { color: component, alpha: component } } : {}),
                  },
                ]
              : []),
          ],
        },
        primitive: { ...layout.raster, cullMode: state.cullMode },
        ...(depth
          ? {
              depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: write,
                depthCompare: compare,
                ...(biasSlope !== 0 || biasUnits !== 0
                  ? { depthBias: biasUnits, depthBiasSlopeScale: biasSlope }
                  : {}),
              },
            }
          : {}),
        ...(samples > 1
          ? { multisample: { count: samples, ...(a2c ? { alphaToCoverageEnabled: true } : {}) } }
          : {}),
      });
      cache.set(key, pipeline);
    }
    return pipeline;
  }
}
