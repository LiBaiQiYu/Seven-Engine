/** Boyer-Lindquist coordinates (log r, theta, phi), G=M=c=1.
 * ZAMO lapse, positive frame dragging and spatial scale factors. */
export class KerrMetric {
  readonly lapse: number;
  readonly omega: number;
  readonly h: readonly number[];
  readonly volume: number;
  constructor(r: number, theta: number, spin: number) {
    const s = Math.sin(theta);
    const delta = r * r - 2 * r + spin * spin;
    const sigma = r * r + spin * spin * Math.cos(theta) ** 2;
    const a = (r * r + spin * spin) ** 2 - spin * spin * delta * s * s;
    this.lapse = Math.sqrt((delta * sigma) / a);
    this.omega = (2 * r * spin) / a;
    this.h = [r * Math.sqrt(sigma / delta), Math.sqrt(sigma), s * Math.sqrt(a / sigma)];
    this.volume = (r * sigma * s) / this.lapse;
  }
}
export const nr = 8,
  nt = 5,
  np = 10,
  count = nr * nt * np;
export const dx = Math.log(24 / 3.6) / nr,
  dy = 0.19,
  dz = (2 * Math.PI) / np;
export const spacing = [dx, dy, dz] as const;
export function metric(i: number, j: number, spin: number) {
  return new KerrMetric(3.6 * Math.exp(dx * (i + 0.5)), Math.PI / 2 + dy * (j - 2), spin);
}
export function cell(i: number, j: number, k: number) {
  return (i * nt + j) * np + ((k + np) % np);
}
export function at(x: Float64Array, k: number) {
  return x[k] ?? 0;
}
