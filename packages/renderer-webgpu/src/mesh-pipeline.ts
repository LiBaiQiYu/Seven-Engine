import { GRASS_INSTANCE_FLOATS, MESH_INSTANCE_FLOATS } from '@ure/renderer-core';
import type { GpuPrimitiveDesc, RenderPipelineState } from '@ure/renderer-core';
import type { GpuDeviceLike, GpuShaderModuleLike } from './gpu-types';

export type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type VertexBuffer = Parameters<
  GpuDeviceLike['createRenderPipeline']
>[0]['vertex']['buffers'][number];

export function meshLayout(desc: GpuPrimitiveDesc) {
  if (desc.topology !== 'triangles') return null;
  const buffer: VertexBuffer = { arrayStride: desc.strideBytes, attributes: [] };
  for (let i = 0; i < 3; i++) {
    const attr = desc.attributes.find((a) => a.location === i);
    if (!attr || attr.type !== 'float32' || attr.components !== (i === 2 ? 2 : 3)) return null;
    buffer.attributes.push({
      shaderLocation: i,
      offset: attr.offsetBytes,
      format: 'float32x' + attr.components,
    });
  }
  const key = JSON.stringify(buffer);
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
    grass: { key: key + '-grass', buffers: [buffer, blade], entry: 'vs_grass' },
    static: { key, buffers: [buffer], entry: 'vs_main', shadow: 'vs_shadow' },
    skinned: {
      key: key + '-skin',
      buffers: [buffer, skin],
      entry: 'vs_skinned',
      shadow: 'vs_shadow_skinned',
    },
    instanced: {
      key: key + '-instances',
      buffers: [buffer, instances],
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
          entryPoint: mrt && !distortion ? entry + '_mrt' : entry,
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
                    writeMask: color && !distortion ? 15 : 0,
                    ...(blend ? { blend: { color: component, alpha: component } } : {}),
                  },
                ]
              : []),
          ],
        },
        primitive: { topology: 'triangle-list', cullMode: state.cullMode },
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
