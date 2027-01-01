import type { MaterialShaderExtension, RenderPipelineState } from '@ure/renderer-core';
import type { GpuDeviceLike, GpuShaderModuleLike } from './gpu-types';
import { compilePipelineAsync } from './gpu-types';
import { type MeshVariantLayout } from './mesh-layout';
import type { Group1Kind, MeshLayoutFamily, WebGpuPipelineLayouts } from './mesh-layouts';
import { resolveWgslMeshModule } from './shader-ext-wgsl';
import { WGSL_PBR_SHADER } from './wgsl-pbr';

export { type MeshExtFlags, type MeshVariantLayout, meshLayout } from './mesh-layout';
export type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type PipelineDescriptor = Parameters<GpuDeviceLike['createRenderPipeline']>[0];

export class MeshPipelines {
  private readonly layouts = new Map<string, Map<string, Map<string, Pipeline>>>();
  private readonly extModules = new Map<string, GpuShaderModuleLike>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
    private readonly pipelineLayouts: WebGpuPipelineLayouts | null = null,
  ) {}
  private prepare(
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
    foliage: boolean,
    samples: 1 | 4,
    ext: MaterialShaderExtension | null,
  ): {
    cache: Map<string, Pipeline>;
    key: string;
    fullKey: string;
    existing: Pipeline | undefined;
    build: () => PipelineDescriptor;
  } {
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
    const { module, extKey } = resolveWgslMeshModule(
      this.device,
      this.shader,
      this.extModules,
      WGSL_PBR_SHADER,
      ext,
      lens,
    );
    const rawKey =
      biasSlope !== 0 || biasUnits !== 0 ? `${baseKey}|${biasSlope}|${biasUnits}` : `${baseKey}`;
    const key = extKey ? `${rawKey}|e:${extKey}` : rawKey;
    const fullKey = `${layout.key}|${format}|${key}`;
    const build = (): PipelineDescriptor => {
      const component = {
        srcFactor: blend === 3 ? 'src-alpha' : 'one',
        dstFactor: blend === 1 ? 'one' : 'one-minus-src-alpha',
      } as const;
      const entry =
        layout.entry === 'vs_feather' || layout.entry === 'vs_feather_skinned'
          ? 'fs_feather'
          : layout.entry === 'vs_grass'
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
      const family: MeshLayoutFamily | null =
        entry === 'fs_grass'
          ? null
          : entry === 'fs_feather'
            ? 'feather'
            : distortion
              ? 'distortion'
              : lens
                ? 'lens'
                : terrain
                  ? 'terrain'
                  : normal
                    ? 'pbr-normal'
                    : 'pbr';
      const g1: Group1Kind =
        layout.entry === 'vs_instanced_vat'
          ? 'vat'
          : layout.entry.includes('skinned')
            ? 'skin'
            : 'none';
      const pipeLayout =
        family && this.pipelineLayouts?.supported
          ? this.pipelineLayouts.getMeshPipelineLayout(family, g1)
          : 'auto';
      return {
        layout: pipeLayout,
        vertex: {
          module,
          entryPoint: layout.entry,
          buffers: layout.buffers,
          ...(Object.keys(constants).length ? { constants } : {}),
        },
        fragment: {
          module,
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
      };
    };
    return { cache, key, fullKey, existing: cache.get(key), build };
  }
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
    ext: MaterialShaderExtension | null = null,
  ): Pipeline {
    const p = this.prepare(
      layout,
      format,
      depth,
      state,
      depthOnly,
      terrain,
      normal,
      lens,
      distortion,
      mrt,
      foliage,
      samples,
      ext,
    );
    if (p.existing) return p.existing;
    const pipeline = this.device.createRenderPipeline(p.build());
    p.cache.set(p.key, pipeline);
    return pipeline;
  }
  public async resolveAsync(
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
    foliage: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
    ext: MaterialShaderExtension | null = null,
  ): Promise<'cached' | 'compiled'> {
    const p = this.prepare(
      layout,
      format,
      depth,
      state,
      depthOnly,
      terrain,
      normal,
      lens,
      distortion,
      mrt,
      foliage,
      samples,
      ext,
    );
    if (p.existing) return 'cached';
    const pending = this.inFlight.get(p.fullKey);
    if (pending) {
      await pending;
      return 'cached';
    }
    const task = compilePipelineAsync(this.device, p.build());
    this.inFlight.set(p.fullKey, task);
    try {
      const pipeline = await task;
      if (!isStale() && !p.cache.has(p.key)) p.cache.set(p.key, pipeline);
      return 'compiled';
    } finally {
      if (this.inFlight.get(p.fullKey) === task) this.inFlight.delete(p.fullKey);
    }
  }
  public clearExtensions(): void {
    this.extModules.clear();
  }
}
