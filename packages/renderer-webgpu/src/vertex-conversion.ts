import type { GpuPrimitiveDesc, GpuVertexAttribute } from '@ure/renderer-core';

interface Field {
  readonly offset: number;
  readonly stride: number;
  readonly bytes: number;
  readonly divisor: number;
  readonly components: number;
  readonly target: number;
}

function width(a: GpuVertexAttribute) {
  return a.type === 'uint8' ? 1 : a.type === 'uint16' ? 2 : 4;
}

// WebGL vertexAttribPointer accepts integer triples and unnormalized integers.
// WGSL float inputs cannot consume those byte layouts directly.
export class VertexConversion {
  private readonly source: Float32Array;
  private accepted?: Float32Array;
  private readonly view: DataView;
  private readonly fields: Field[] = [];
  readonly output: GpuPrimitiveDesc;

  static prepare(p: GpuPrimitiveDesc) {
    for (const a of p.attributes) {
      if (a.location > 2) continue;
      if (
        a.type !== 'float32' ||
        a.components !== (a.location === 2 ? 2 : 3) ||
        a.strideBytes !== p.strideBytes ||
        a.offsetBytes % 4 !== 0 ||
        p.strideBytes % 4 !== 0 ||
        a.offsetBytes + a.components * 4 > p.strideBytes
      )
        return new VertexConversion(p);
    }
    return null;
  }

  private constructor(p: GpuPrimitiveDesc) {
    this.source = p.vertexData.slice();
    this.view = new DataView(this.source.buffer);
    const attributes: GpuVertexAttribute[] = [];
    for (const a of p.attributes) {
      if (a.location > 2) continue;
      const bytes = width(a);
      const stride = a.strideBytes || a.components * bytes;
      const components = a.location === 2 ? 2 : 3;
      const target = a.location * 3;
      if (
        !Number.isSafeInteger(stride) ||
        stride <= 0 ||
        !Number.isSafeInteger(a.offsetBytes) ||
        a.offsetBytes < 0 ||
        (p.vertexCount > 0 &&
          a.offsetBytes + (p.vertexCount - 1) * stride + a.components * bytes >
            this.view.byteLength)
      )
        throw new RangeError('Vertex attribute exceeds source buffer');
      this.fields.push({
        offset: a.offsetBytes,
        stride,
        bytes,
        divisor: a.normalized && bytes < 4 ? (bytes === 1 ? 255 : 65535) : 1,
        components: Math.min(components, a.components),
        target,
      });
      attributes.push({
        location: a.location,
        type: 'float32',
        normalized: false,
        components,
        strideBytes: 32,
        offsetBytes: target * 4,
      });
    }
    this.output = {
      ...p,
      attributes,
      strideBytes: 32,
      vertexData: new Float32Array(p.vertexCount * 8),
    };
    this.convert(this.view.byteLength);
  }

  update(data: Float32Array) {
    if (!data.length || data.length > this.source.length) return -1;
    // Only a packed stream that actually changes needs a rollback snapshot.
    this.accepted ??= this.source.slice();
    this.source.set(data);
    return this.convert(data.byteLength);
  }

  commit(data: Float32Array) {
    this.accepted?.set(data);
  }

  rollback() {
    if (!this.accepted) return;
    this.source.set(this.accepted);
    this.convert(this.source.byteLength);
  }

  private convert(end: number) {
    const { vertexData, vertexCount } = this.output;
    let written = 0;
    for (let f = 0; f < this.fields.length; f++) {
      const a = this.fields[f];
      if (!a) continue;
      let offset = a.offset;
      written = Math.max(written, Math.min(vertexCount, Math.ceil((end - offset) / a.stride)));
      for (let i = 0; i < vertexCount && offset < end; i++, offset += a.stride) {
        for (let j = 0; j < a.components; j++) {
          const pos = offset + j * a.bytes;
          const value =
            a.bytes === 1
              ? this.view.getUint8(pos)
              : a.bytes === 2
                ? this.view.getUint16(pos, true)
                : this.view.getFloat32(pos, true);
          vertexData[i * 8 + a.target + j] = value / a.divisor;
        }
      }
    }
    return written * 8;
  }
}
