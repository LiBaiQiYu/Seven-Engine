import { GRASS_INSTANCE_FLOATS, MESH_INSTANCE_FLOATS } from '@ure/renderer-core';
import type { GpuPrimitiveDesc, RenderPipelineState } from '@ure/renderer-core';
import type { GpuDeviceLike, GpuShaderModuleLike } from './gpu-types';

export type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type VertexBuffer = Parameters<
  GpuDeviceLike['createRenderPipeline']
>[0]['vertex']['buffers'][number];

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
  const blade: VertexBuffer = {
    arrayStride: GRASS_INSTANCE_FLOATS * 4,
    stepMode: 'instance',
    attributes: [
      { format: 'float32x4', offset: 0, shaderLocation: 3 },
      { format: 'float32x4', offset: 16, shaderLocation: 4 },
    ],
  };
  return {
    needsDefaults: fallback.length > 0,
    grass: {
      key: key + '-grass',
      raster,
      buffers: [buffer, blade, ...fallback],
      entry: 'vs_grass',
    },
    static: { raster, key, buffers: [buffer, ...fallback], entry: 'vs_main', shadow: 'vs_shadow' },
    skinned: {
      key: key + '-skin',
      raster,
      buffers: [buffer, skin, ...fallback],
      entry: 'vs_skinned',
      shadow: 'vs_shadow_skinned',
    },
    instanced: {
      key: key + '-instances',
      raster,
      buffers: [buffer, instances, ...fallback],
      entry: 'vs_instanced',
      shadow: 'vs_shadow_instanced',
    },
  };
}

export class MeshPipelines {
  private readonly layouts = new Map<string, Map<string, Map<number, Pipeline>>>();
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
  ) {}
  public resolve(
    layout: NonNullable<ReturnType<typeof meshLayout>>['static' | 'grass'],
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
    const key =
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
      (foliage ? 16384 : 0);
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
      pipeline = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: this.shader,
          entryPoint: layout.entry,
          buffers: layout.buffers,
          ...(foliage ? { constants: { foliageEnabled: 1 } } : {}),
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
              },
            }
          : {}),
      });
      cache.set(key, pipeline);
    }
    return pipeline;
  }
}
