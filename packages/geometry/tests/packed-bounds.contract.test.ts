import { expect, it } from 'vitest';
import { computeVertexBufferBounds, type VertexBufferData } from '@ure/geometry';

it('bounds normalized positions using the attribute stride and nonzero view offset', () => {
  const data = new Float32Array(8).subarray(1, 7);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (const [i, v] of [0, 65535, 32768, 65535, 0, 32768].entries())
    view.setUint16(2 + Math.floor(i / 3) * 10 + (i % 3) * 2, v, true);
  const buffer: VertexBufferData = {
    data,
    strideBytes: 10,
    vertexCount: 2,
    attributes: [
      {
        semantic: 'POSITION',
        location: 0,
        type: 'uint16',
        normalized: true,
        components: 3,
        strideBytes: 10,
        offsetBytes: 2,
      },
    ],
  };
  const { bounds, boundingSphere } = computeVertexBufferBounds(buffer);
  const z = Math.fround(32768 / 65535);
  expect(bounds.min.equals({ x: 0, y: 0, z })).toBe(true);
  expect(bounds.max.equals({ x: 1, y: 1, z })).toBe(true);
  expect(boundingSphere.radius).toBeCloseTo(Math.SQRT1_2);
  expect(() => computeVertexBufferBounds({ ...buffer, vertexCount: 3 })).toThrow(RangeError);
});

it('does not use adjacent attributes for the missing Z coordinate of a 2D mesh', () => {
  for (const type of ['float32', 'uint8'] as const) {
    const data = new Float32Array([1, 3, 99, 9, 5, 88]);
    if (type === 'uint8') new Uint8Array(data.buffer).set([1, 3, 99, 9, 5, 88]);
    const stride = type === 'uint8' ? 3 : 12;
    const { bounds, boundingSphere } = computeVertexBufferBounds({
      data,
      strideBytes: stride,
      vertexCount: 2,
      attributes: [
        {
          semantic: 'POSITION',
          location: 0,
          type,
          components: 2,
          strideBytes: stride,
          offsetBytes: 0,
        },
      ],
    });
    expect(bounds.min.equals({ x: 1, y: 3, z: 0 })).toBe(true);
    expect(bounds.max.equals({ x: 9, y: 5, z: 0 })).toBe(true);
    expect(boundingSphere.radius).toBeCloseTo(Math.sqrt(17));
  }
});
