import { GPU_BUFFER_USAGE, type GpuBufferLike, type GpuDeviceLike } from './gpu-types';
import type { BindGroupCache, WebGpuPipelineLayouts } from './mesh-layouts';
import type { Pipeline } from './mesh-pipeline';
import type { MeshTexture } from './mesh-texture';
import type { DynamicUniformRing } from './uniform-ring';

export interface ShadowGroupEntry {
  group: object;
  view: object | null;
}

export interface ShadowSlot {
  buffer: GpuBufferLike;
  maskBuffer: GpuBufferLike | null;
  groups: Map<Pipeline, ShadowGroupEntry>;
  hasClip: boolean;
}

export interface ShadowBindContext {
  readonly device: GpuDeviceLike;
  readonly layouts: WebGpuPipelineLayouts | null;
  readonly shadowRing: DynamicUniformRing | null;
  readonly maskRing: DynamicUniformRing | null;
  readonly bgCache: BindGroupCache;
  readonly slots: ShadowSlot[];
  readonly zeroClipMeta: Float32Array;
  readonly uniformByteLength: number;
  readonly maskByteLength: number;
  readonly clipOffsetFloats: number;
}

export interface ShadowBindArgs {
  readonly pipeline: Pipeline;
  readonly cursor: number;
  readonly mask: boolean;
  readonly clipped: boolean;
  readonly baseTex: MeshTexture | null;
  readonly uploadData: Float32Array;
  readonly uploadFloats: number;
  readonly maskScratch: Float32Array;
}

export function bindShadowGroupAndUpload(
  ctx: ShadowBindContext,
  args: ShadowBindArgs,
  dynOne: number[],
  dynTwo: number[],
): { readonly group: object; readonly dynOffsets?: number[]; readonly nextCursor: number } {
  const { device, layouts, shadowRing, maskRing, bgCache, slots, zeroClipMeta } = ctx;
  const boundView = args.baseTex?.view ?? null;

  if (shadowRing && maskRing && layouts?.supported) {
    const sAlloc = shadowRing.allocate();
    if (sAlloc.grew) bgCache.clear();
    const mAlloc = args.mask ? maskRing.allocate() : null;
    if (mAlloc?.grew) bgCache.clear();
    const bgl = args.mask ? layouts.shadowMaskBgl : layouts.shadowBgl;
    const cacheKey = `${args.mask ? 1 : 0}|${bgCache.idOf(sAlloc.buffer)}|${bgCache.idOf(mAlloc?.buffer)}|${bgCache.idOf(boundView)}`;
    const group = bgCache.getOrCreate(cacheKey, () =>
      device.createBindGroup({
        layout: bgl ?? args.pipeline.getBindGroupLayout(0),
        entries:
          args.baseTex && mAlloc
            ? [
                {
                  binding: 0,
                  resource: {
                    buffer: sAlloc.buffer,
                    offset: 0,
                    size: shadowRing.bindingSizeBytes,
                  },
                },
                { binding: 1, resource: args.baseTex.view },
                { binding: 2, resource: args.baseTex.sampler },
                {
                  binding: 3,
                  resource: {
                    buffer: mAlloc.buffer,
                    offset: 0,
                    size: maskRing.bindingSizeBytes,
                  },
                },
              ]
            : [
                {
                  binding: 0,
                  resource: {
                    buffer: sAlloc.buffer,
                    offset: 0,
                    size: shadowRing.bindingSizeBytes,
                  },
                },
              ],
      }),
    );
    if (!args.clipped && shadowRing.hasClip(sAlloc.slotIndex)) {
      device.queue.writeBuffer(
        sAlloc.buffer,
        sAlloc.offset + ctx.clipOffsetFloats * 4,
        zeroClipMeta,
        0,
        4,
      );
    }
    shadowRing.setClip(sAlloc.slotIndex, args.clipped);
    device.queue.writeBuffer(sAlloc.buffer, sAlloc.offset, args.uploadData, 0, args.uploadFloats);
    if (mAlloc) {
      device.queue.writeBuffer(mAlloc.buffer, mAlloc.offset, args.maskScratch, 0, 8);
      dynTwo[0] = sAlloc.offset;
      dynTwo[1] = mAlloc.offset;
      return { group, dynOffsets: dynTwo, nextCursor: args.cursor };
    }
    dynOne[0] = sAlloc.offset;
    return { group, dynOffsets: dynOne, nextCursor: args.cursor };
  }

  let slot = slots[args.cursor];
  if (!slot) {
    slot = {
      buffer: device.createBuffer({
        size: ctx.uniformByteLength,
        usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
      }),
      maskBuffer: null,
      groups: new Map(),
      hasClip: false,
    };
    slots.push(slot);
  }
  if (args.mask && !slot.maskBuffer) {
    slot.maskBuffer = device.createBuffer({
      size: ctx.maskByteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  let entry = slot.groups.get(args.pipeline);
  if (!entry || entry.view !== boundView) {
    const group = device.createBindGroup({
      layout: args.pipeline.getBindGroupLayout(0),
      entries:
        args.baseTex && slot.maskBuffer
          ? [
              { binding: 0, resource: { buffer: slot.buffer } },
              { binding: 1, resource: args.baseTex.view },
              { binding: 2, resource: args.baseTex.sampler },
              { binding: 3, resource: { buffer: slot.maskBuffer } },
            ]
          : [{ binding: 0, resource: { buffer: slot.buffer } }],
    });
    entry = { group, view: boundView };
    slot.groups.set(args.pipeline, entry);
  }
  if (args.mask && slot.maskBuffer) {
    device.queue.writeBuffer(slot.maskBuffer, 0, args.maskScratch, 0, 8);
  }
  if (!args.clipped && slot.hasClip) {
    device.queue.writeBuffer(slot.buffer, ctx.clipOffsetFloats * 4, zeroClipMeta, 0, 4);
  }
  slot.hasClip = args.clipped;
  device.queue.writeBuffer(slot.buffer, 0, args.uploadData, 0, args.uploadFloats);
  return { group: entry.group, nextCursor: args.cursor + 1 };
}
