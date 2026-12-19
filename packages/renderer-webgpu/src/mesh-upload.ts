import type { GpuMeshDesc } from '@ure/renderer-core';
import { GPU_BUFFER_USAGE, type GpuBufferLike, type GpuDeviceLike } from './gpu-types';
import { VertexConversion } from './vertex-conversion';
import { meshLayout } from './mesh-pipeline';
export interface WebGpuPrimitiveRecord {
  readonly conversion: VertexConversion | null;
  readonly layout: ReturnType<typeof meshLayout>;
  readonly vertexBuffer: GpuBufferLike;
  readonly skinBuffer: GpuBufferLike | null;
  readonly indexBuffer: GpuBufferLike | null;
  readonly indexFormat: 'uint16' | 'uint32';
  readonly indexCount: number;
  readonly vertexCount: number;
}

export interface WebGpuMeshRecord {
  readonly id: string;
  readonly primitives: readonly WebGpuPrimitiveRecord[];
}

// Hold new buffers privately until all primitives, including their optional streams, are ready.
export function uploadMeshBuffers(
  device: GpuDeviceLike,
  desc: GpuMeshDesc,
  defaults: GpuBufferLike | null,
) {
  const pending: GpuBufferLike[] = [];
  function allocate(size: number, usage: number, label: string) {
    const aligned = Math.max(4, Math.ceil(size / 4) * 4);
    if (aligned > (device.limits.maxBufferSize ?? 268435456))
      throw new RangeError('Mesh buffer exceeds device limit: ' + label);
    const buffer = device.createBuffer({ label, size: aligned, usage });
    pending.push(buffer);
    return buffer;
  }
  try {
    const prims: WebGpuPrimitiveRecord[] = [];
    let totalTriangles = 0;
    let totalVertices = 0;

    const conversions = desc.primitives.map(VertexConversion.prepare);
    let index = 0;
    for (const source of desc.primitives) {
      const conversion = conversions[index++] ?? null;
      const p = conversion?.output ?? source;
      const vb = allocate(
        p.vertexData.byteLength,
        GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
        `${desc.id}:vb`,
      );
      device.queue.writeBuffer(vb, 0, p.vertexData);

      let skinBuf: GpuBufferLike | null = null;
      if (p.skinVertexData) {
        skinBuf = allocate(
          p.skinVertexData.byteLength,
          GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
          `${desc.id}:skin`,
        );
        device.queue.writeBuffer(skinBuf, 0, p.skinVertexData);
      }

      let ib: GpuBufferLike | null = null;
      let indexFormat: 'uint16' | 'uint32' = 'uint16';
      let indexCount = 0;
      if (p.indices) {
        indexFormat = p.indices instanceof Uint32Array ? 'uint32' : 'uint16';
        indexCount = p.indices.length;
        ib = allocate(
          p.indices.byteLength,
          GPU_BUFFER_USAGE.INDEX | GPU_BUFFER_USAGE.COPY_DST,
          `${desc.id}:ib`,
        );
        if (p.indices.byteLength % 4 === 0) device.queue.writeBuffer(ib, 0, p.indices);
        else {
          const padded = new Uint16Array(indexCount + 1);
          padded.set(p.indices);
          device.queue.writeBuffer(ib, 0, padded);
        }
      }

      const layout = meshLayout(p);
      if (layout?.needsDefaults && !defaults) {
        // WebGPU initializes buffers to zero, matching disabled WebGL vertex attributes (16 B covers vec4f).
        defaults = allocate(16, GPU_BUFFER_USAGE.VERTEX, 'ure.default-attributes');
      }
      prims.push({
        conversion,
        layout,
        vertexBuffer: vb,
        skinBuffer: skinBuf,
        indexBuffer: ib,
        indexFormat,
        indexCount,
        vertexCount: p.vertexCount,
      });
      totalTriangles += p.triangleCount;
      totalVertices += p.vertexCount;
    }

    return {
      defaults,
      record: { id: desc.id, primitives: prims },
      handle: {
        id: desc.id,
        primitiveCount: prims.length,
        triangleCount: totalTriangles,
        vertexCount: totalVertices,
      },
    };
  } catch (error) {
    for (const buffer of pending) buffer.destroy();
    throw error;
  }
}
