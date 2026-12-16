import { type KerrMetric, at } from './kerr-metric';

// Normal observer frame: primitive rho, p, v[3], B[3]. Conserved
// sqrt(gamma) times D, Killing energy, and covariant spatial momenta.
export class MhdCell {
  readonly p = new Float64Array(8);
  readonly u = new Float64Array(5);
  readonly stress = new Float64Array(9);
  readonly electric = new Float64Array(3);
  readonly flux = new Float64Array(15);

  readonly delta = new Float64Array(5);
  readonly v = new Float64Array(3);
  magnetic = 0;
  energy = 0;
  constructor(public g: KerrMetric) {}

  encode() {
    const { g, p, u } = this;
    const rho = at(p, 0),
      pressure = at(p, 1);
    const vx = at(p, 2),
      vy = at(p, 3),
      vz = at(p, 4);
    const bx = at(p, 5),
      by = at(p, 6),
      bz = at(p, 7);
    const v2 = vx * vx + vy * vy + vz * vz;
    const b2 = bx * bx + by * by + bz * bz;
    const vb = vx * bx + vy * by + vz * bz;
    const z = (rho + 4 * pressure) / (1 - v2);
    this.magnetic = b2 * (1 - v2) + vb * vb;
    this.energy = z - pressure + b2 - 0.5 * this.magnetic;
    u[0] = (g.volume * rho) / Math.sqrt(1 - v2);
    for (let d = 0; d < 3; d++) {
      const h = g.h[d] ?? 1;
      const v = at(p, 2 + d),
        b = at(p, 5 + d);
      const mom = (z + b2) * v - vb * b;
      u[2 + d] = g.volume * h * mom;
      this.v[d] = (g.lapse * v) / h + (d === 2 ? g.omega : 0);
      for (let j = 0; j < 3; j++) {
        this.stress[d * 3 + j] =
          mom * at(p, 2 + j) -
          b * at(p, 5 + j) * (1 - v2) -
          v * vb * at(p, 5 + j) +
          (d === j ? pressure + 0.5 * this.magnetic : 0);
      }
    }
    u[1] = g.volume * g.lapse * this.energy + g.omega * at(u, 4);
    for (let d = 0; d < 3; d++) {
      const h = g.h[d] ?? 1;
      const shift = d === 2 ? g.omega : 0;
      const l = (d + 1) % 3,
        r = (d + 2) % 3;
      this.electric[d] =
        g.volume *
        ((at(this.v, r) * at(p, 5 + l)) / (g.h[l] ?? 1) -
          (at(this.v, l) * at(p, 5 + r)) / (g.h[r] ?? 1));
      this.flux[d * 5] = at(u, 0) * at(this.v, d);
      for (let j = 0; j < 3; j++) {
        this.flux[d * 5 + 2 + j] =
          ((g.volume * g.lapse * (g.h[j] ?? 1)) / h) * at(this.stress, 3 * d + j) +
          shift * at(u, 2 + j);
      }
      this.flux[d * 5 + 1] =
        g.lapse * ((g.lapse * at(u, 2 + d)) / (h * h) + shift * g.volume * this.energy) +
        g.omega * at(this.flux, d * 5 + 4);
    }
  }

  // Scalar inversion of Z = rho h W^2, gamma-law EOS with Gamma=4/3.
  recover() {
    const { g, p, u } = this;
    const d = at(u, 0) / g.volume;
    const e = (at(u, 1) - g.omega * at(u, 4)) / (g.lapse * g.volume);
    let s2 = 0,
      b2 = 0,
      sb = 0;
    for (let j = 0; j < 3; j++) {
      const s = at(u, 2 + j) / (g.volume * (g.h[j] ?? 1)),
        b = at(p, 5 + j);
      s2 += s * s;
      b2 += b * b;
      sb += s * b;
    }
    let lo = d,
      hi = Math.max(2 * e + d + b2, 2 * d);
    let pressure = 0,
      rho = 0,
      z = 0;
    for (let n = 0; n < 38; n++) {
      z = (hi + lo) / 2;
      const v2 = (s2 + (sb * sb * (2 * z + b2)) / (z * z)) / ((z + b2) * (z + b2));
      if (v2 >= 1) {
        lo = z;
        continue;
      }
      rho = d * Math.sqrt(1 - v2);
      pressure = (z * (1 - v2) - rho) / 4;
      const residual = z - pressure + 0.5 * (b2 * (1 + v2) - (sb * sb) / (z * z)) - e;
      if (residual > 0) hi = z;
      else lo = z;
    }
    if (!(rho > 0 && pressure > 0 && Number.isFinite(z))) return false;
    p[0] = rho;
    p[1] = pressure;
    for (let j = 0; j < 3; j++) {
      p[j + 2] = (at(u, j + 2) / (g.volume * (g.h[j] ?? 1)) + (sb * at(p, j + 5)) / z) / (z + b2);
    }
    return true;
  }
}
