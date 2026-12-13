import type { DrawPrimitiveCommand } from '@ure/renderer-core';
export function put(d: Float32Array, i: number, x: number, y: number, z: number, w: number) {
  d[i] = x;
  d[i + 1] = y;
  d[i + 2] = z;
  d[i + 3] = w;
}
export function color(
  d: Float32Array,
  i: number,
  c: { r: number; g: number; b: number },
  w: number,
) {
  put(d, i, c.r, c.g, c.b, w);
}
export class InverseVP {
  private matrix?: DrawPrimitiveCommand['camera']['viewProjectionMatrix'];
  public write(d: Float32Array, i: number, camera: DrawPrimitiveCommand['camera']) {
    const vp = camera.viewProjectionMatrix;
    this.matrix ??= vp.clone();
    if (!this.matrix.copy(vp).invert()) this.matrix.identity();
    d.set(this.matrix.elements, i);
  }
}
