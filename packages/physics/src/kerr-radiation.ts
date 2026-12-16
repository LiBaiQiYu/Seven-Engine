import { at, cell, count, nr, nt, np, spacing, type KerrMetric } from './kerr-metric';

export function opacity(nu: number, b: number) {
  return (0.32 + 6 * b) / (nu * nu);
}
export function blackbody(nu: number, t: number) {
  return nu ** 3 / Math.expm1(nu / Math.max(0.001, t));
}

// Three dimensionless frequency groups. Short characteristics in the six
// orthonormal directions, coherent isotropic scattering. No incident light
// through the radial and meridional boundaries. Freeze gas during iteration.
export class RadiationField {
  readonly mean = new Float64Array(count * 3);
  private readonly source = new Float64Array(count * 3);
  private readonly scatter = new Float64Array(count * 3);
  private readonly next = new Float64Array(count * 3);
  private readonly half = new Float64Array(count * 9);
  residual = 0;
  solve(volume: Float64Array, zones: readonly { g: KerrMetric }[]) {
    for (let i = 0; i < count; i++) {
      const g = zones[i]?.g;
      if (!g) continue;
      const rho = at(volume, i * 6),
        t = at(volume, i * 6 + 1) * 90,
        b = at(volume, i * 6 + 2);
      for (let f = 0; f < 3; f++) {
        const nu = 1 + f * 0.5,
          k = i * 3 + f;
        const absorption = opacity(nu, b);
        const extinction = absorption + 0.045;
        this.scatter[k] = 0.045 / extinction;
        this.source[k] = (absorption / extinction) * blackbody(nu, t);
        for (let d = 0; d < 3; d++)
          this.half[k * 3 + d] = Math.exp(
            -0.5 * rho * extinction * (g.h[d] ?? 1) * (spacing[d] ?? 1),
          );
      }
    }
    this.mean.fill(0);
    for (let n = 0; n < 12; n++) {
      this.next.fill(0);
      for (let d = 0; d < 3; d++) {
        const length = d === 0 ? nr : d === 1 ? nt : np;
        const stride = d === 0 ? nt * np : d === 1 ? np : 1;
        for (let l = 0; l < count / length; l++) {
          const base = d === 0 ? l : d === 1 ? cell(Math.floor(l / np), 0, l % np) : l * np;
          for (let f = 0; f < 3; f++) {
            this.sweep(base, length, stride, d, f);
            this.sweep(base + (length - 1) * stride, length, -stride, d, f);
          }
        }
      }
      this.residual = 0;
      for (let k = 0; k < this.next.length; k++) {
        this.residual = Math.max(this.residual, Math.abs(at(this.next, k) - at(this.mean, k)));
      }
      this.mean.set(this.next);
      if (this.residual < 1e-6) break;
    }
  }
  private sweep(base: number, length: number, stride: number, d: number, f: number) {
    let incident = 0;
    // On a closed ring, the one-lap map is I -> transmission*I + emission.
    for (let pass = d === 2 ? 0 : 1; pass <= 1; pass++) {
      let transmission = 1;
      for (let i = 0; i < length; i++) {
        const k = (base + i * stride) * 3 + f;
        const t = at(this.half, k * 3 + d);
        const emitted = (at(this.source, k) + at(this.scatter, k) * at(this.mean, k)) * (1 - t);
        const center = incident * t + emitted;
        if (pass === 1) this.next[k] = at(this.next, k) + center / 6;
        incident = center * t + emitted;
        transmission *= t * t;
      }
      if (pass === 0) incident = transmission < 1 ? incident / (1 - transmission) : 0;
    }
  }
}
