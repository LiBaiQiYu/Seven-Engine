import {
  GPU_SHADER_STAGE,
  type GpuBindGroupLayoutEntryLike,
  type GpuDeviceLike,
} from './gpu-types';

export type MeshLayoutFamily = 'pbr' | 'pbr-normal' | 'terrain' | 'lens' | 'distortion' | 'feather';

export type Group1Kind = 'none' | 'skin' | 'vat';

const VF = GPU_SHADER_STAGE.VERTEX | GPU_SHADER_STAGE.FRAGMENT;
const V = GPU_SHADER_STAGE.VERTEX;
const F = GPU_SHADER_STAGE.FRAGMENT;

function dynUniform(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: VF, buffer: { type: 'uniform', hasDynamicOffset: true } };
}
function tex2d(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, texture: { sampleType: 'float', viewDimension: '2d' } };
}
function tex2dUnfilterable(binding: number): GpuBindGroupLayoutEntryLike {
  return {
    binding,
    visibility: F,
    texture: { sampleType: 'unfilterable-float', viewDimension: '2d' },
  };
}
function texCube(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, texture: { sampleType: 'float', viewDimension: 'cube' } };
}
function tex3d(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, texture: { sampleType: 'float', viewDimension: '3d' } };
}
function texDepth(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d' } };
}
function smpFilt(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, sampler: { type: 'filtering' } };
}
function smpNonFilt(binding: number): GpuBindGroupLayoutEntryLike {
  return { binding, visibility: F, sampler: { type: 'non-filtering' } };
}

/**
 * Bounded, insertion-ordered cache mapping GPU resource identity keys to cached BindGroups.
 * Uses a per-instance `WeakMap` for monotonic integer IDs with zero global mutable state.
 */
export class BindGroupCache {
  private readonly ids = new WeakMap<object, number>();
  private readonly groups = new Map<string, object>();
  private nextId = 1;
  private static readonly MAX_ENTRIES = 512;

  public idOf(obj: object | null | undefined): number {
    if (!obj) return 0;
    let id = this.ids.get(obj);
    if (id === undefined) {
      id = this.nextId++;
      this.ids.set(obj, id);
    }
    return id;
  }

  public getOrCreate(key: string, build: () => object): object {
    const existing = this.groups.get(key);
    if (existing) return existing;
    if (this.groups.size >= BindGroupCache.MAX_ENTRIES) {
      const oldest = this.groups.keys().next();
      if (!oldest.done) this.groups.delete(oldest.value);
    }
    const created = build();
    this.groups.set(key, created);
    return created;
  }

  public clear(): void {
    this.groups.clear();
  }
}

/**
 * Explicit `GPUBindGroupLayout` and `GPUPipelineLayout` registry shared by `MeshPass`,
 * `ShadowPass`, and `VertexStreams` to enable dynamic uniform offsets and BindGroup reuse (ADR-0146).
 */
export class WebGpuPipelineLayouts {
  public readonly supported: boolean;
  public readonly skinBgl: object | null = null;
  public readonly vatBgl: object | null = null;
  public readonly shadowBgl: object | null = null;
  public readonly shadowMaskBgl: object | null = null;
  private readonly meshBgls = new Map<MeshLayoutFamily, object>();
  private readonly pipelineLayouts = new Map<string, object>();

  public constructor(private readonly device: GpuDeviceLike) {
    this.supported =
      typeof device.createBindGroupLayout === 'function' &&
      typeof device.createPipelineLayout === 'function';
    if (!this.supported || !device.createBindGroupLayout) return;

    const mk = (label: string, entries: readonly GpuBindGroupLayoutEntryLike[]) =>
      device.createBindGroupLayout?.({ label, entries }) as object;

    this.skinBgl = mk('ure.bgl.skin', [{ binding: 0, visibility: V, buffer: { type: 'uniform' } }]);
    this.vatBgl = mk('ure.bgl.vat', [
      {
        binding: 1,
        visibility: V,
        texture: { sampleType: 'unfilterable-float', viewDimension: '2d' },
      },
    ]);
    this.shadowBgl = mk('ure.bgl.shadow', [dynUniform(0)]);
    this.shadowMaskBgl = mk('ure.bgl.shadow-mask', [
      dynUniform(0),
      tex2d(1),
      smpFilt(2),
      dynUniform(3),
    ]);

    const terrainEntries: GpuBindGroupLayoutEntryLike[] = [
      dynUniform(0),
      tex2d(1),
      smpFilt(2),
      tex2d(3),
      smpFilt(4),
      tex2d(5),
      smpFilt(6),
      tex2d(7),
      smpFilt(8),
      { binding: 9, visibility: F, buffer: { type: 'uniform' } },
      texDepth(10),
      tex2d(14),
      smpFilt(15),
      tex2dUnfilterable(16),
      texCube(19),
      smpFilt(20),
      tex2d(21),
      texDepth(24),
      tex3d(25),
      smpFilt(26),
    ];
    const pbrEntries: GpuBindGroupLayoutEntryLike[] = [
      ...terrainEntries,
      tex2d(17),
      smpFilt(18),
      tex2d(22),
      smpFilt(23),
    ];
    const pbrNormalEntries: GpuBindGroupLayoutEntryLike[] = [...pbrEntries, tex2d(11), smpFilt(12)];
    this.meshBgls.set('terrain', mk('ure.bgl.terrain', terrainEntries));
    this.meshBgls.set('pbr', mk('ure.bgl.pbr', pbrEntries));
    this.meshBgls.set('pbr-normal', mk('ure.bgl.pbr-normal', pbrNormalEntries));
    this.meshBgls.set(
      'distortion',
      mk('ure.bgl.distortion', [dynUniform(0), texDepth(10), smpNonFilt(13)]),
    );
    this.meshBgls.set(
      'lens',
      mk('ure.bgl.lens', [
        dynUniform(0),
        tex2d(1),
        smpFilt(2),
        tex2d(3),
        smpFilt(4),
        texDepth(10),
        tex2d(11),
        smpFilt(12),
        tex2d(14),
        smpFilt(15),
      ]),
    );
    this.meshBgls.set(
      'feather',
      mk('ure.bgl.feather', [
        dynUniform(0),
        { binding: 9, visibility: F, buffer: { type: 'uniform' } },
        texDepth(10),
        tex2d(14),
        smpFilt(15),
        texCube(19),
        smpFilt(20),
        tex2d(21),
        texDepth(24),
      ]),
    );
  }

  public getMeshGroup0Layout(family: MeshLayoutFamily): object | null {
    return this.meshBgls.get(family) ?? null;
  }

  public getMeshPipelineLayout(family: MeshLayoutFamily, g1: Group1Kind): object | 'auto' {
    const g0 = this.meshBgls.get(family);
    if (!g0 || !this.device.createPipelineLayout) return 'auto';
    return this.getOrCreatePipelineLayout(`m:${family}|${g1}`, g0, g1);
  }

  public getShadowPipelineLayout(masked: boolean, g1: Group1Kind): object | 'auto' {
    const g0 = masked ? this.shadowMaskBgl : this.shadowBgl;
    if (!g0 || !this.device.createPipelineLayout) return 'auto';
    return this.getOrCreatePipelineLayout(`s:${masked ? 1 : 0}|${g1}`, g0, g1);
  }

  private getOrCreatePipelineLayout(key: string, g0: object, g1: Group1Kind): object {
    const existing = this.pipelineLayouts.get(key);
    if (existing) return existing;
    const bindGroupLayouts: object[] = [g0];
    if (g1 === 'skin' && this.skinBgl) bindGroupLayouts.push(this.skinBgl);
    else if (g1 === 'vat' && this.vatBgl) bindGroupLayouts.push(this.vatBgl);
    const created = this.device.createPipelineLayout?.({
      label: `ure.pl.${key}`,
      bindGroupLayouts,
    }) as object;
    this.pipelineLayouts.set(key, created);
    return created;
  }

  public dispose(): void {
    this.meshBgls.clear();
    this.pipelineLayouts.clear();
  }
}
