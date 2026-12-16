import {
  at,
  cell,
  count,
  nr,
  nt,
  np,
  dx,
  dy,
  dz,
  spacing,
  metric,
  type KerrMetric,
} from './kerr-metric';
import { MhdCell } from './kerr-state';
import type { StokesRay } from './stokes-ray';
import { RadiationField, opacity, blackbody } from './kerr-radiation';
import { Induction } from './kerr-induction';

const step = 0.025;
class Zone extends MhdCell {
  readonly walls: KerrMetric[];
  constructor(
    readonly i: number,
    readonly j: number,
    readonly k: number,
    spin: number,
  ) {
    super(metric(i, j, spin));
    this.walls = [
      metric(i - 0.5, j, spin),
      metric(i + 0.5, j, spin),
      metric(i, j - 0.5, spin),
      metric(i, j + 0.5, spin),
    ];
  }
}

/** Fixed-background ideal GRMHD demonstration. Read-only by convention:
 * volume stores rho, p/rho, comoving |B|, and three ZAMO velocities per zone.
 * Index order is radial, polar, azimuthal (fastest). */
export class KerrTorus {
  readonly volume = new Float64Array(count * 6);
  private readonly zones: Zone[] = [];
  private readonly induction = new Induction();
  private readonly radiation = new RadiationField();
  private dirty = true;
  /** Stable view. Refresh once after a batch of fluid steps. */
  private refreshRadiation() {
    if (this.dirty) {
      this.radiation.solve(this.volume, this.zones);
      this.dirty = false;
    }
  }
  get intensity() {
    this.refreshRadiation();
    return this.radiation.mean;
  }
  get radiationResidual() {
    this.refreshRadiation();
    return this.radiation.residual;
  }
  /** Set unpolarized thermal + coherent scattering coefficients in a cell.
   * Supply a polarization model in the ray basis after this call if needed. */
  coefficients(ray: StokesRay, zone: number, frequency: number) {
    if (
      !Number.isInteger(zone) ||
      zone < 0 ||
      zone >= count ||
      !Number.isFinite(frequency) ||
      frequency <= 0
    )
      throw new RangeError('Invalid zone or frequency');
    const k = zone * 6;
    const rho = at(this.volume, k);
    const absorption = opacity(frequency, at(this.volume, k + 2));
    const j = this.intensity;
    const f = Math.max(0, Math.min(2, (frequency - 1) * 2));
    const band = Math.min(1, Math.floor(f));
    const i = zone * 3 + band;
    const mean = at(j, i) + (f - band) * (at(j, i + 1) - at(j, i));
    ray.emission.fill(0);
    ray.absorption.fill(0);
    ray.faraday.fill(0);
    ray.emission[0] =
      rho * (absorption * blackbody(frequency, at(this.volume, k + 1) * 90) + 0.045 * mean);
    ray.absorption[0] = rho * (absorption + 0.045);
  }
  private ticks = 0;
  private repairs = 0;
  private netMass = 0;
  private netEnergy = 0;
  get boundaryMass() {
    return this.netMass;
  }
  get boundaryEnergy() {
    return this.netEnergy;
  }
  get energy() {
    let energy = 0;
    for (const c of this.zones) energy += at(c.u, 1);
    return energy * dx * dy * dz;
  }
  constructor(readonly spin = 0.8) {
    if (!Number.isFinite(spin) || Math.abs(spin) > 0.998)
      throw new RangeError('Kerr spin outside [-0.998,0.998]');
    for (let i = 0; i < nr; i++)
      for (let j = 0; j < nt; j++)
        for (let k = 0; k < np; k++) this.zones.push(new Zone(i, j, k, spin));
    this.reset();
  }
  get time() {
    return this.ticks * step;
  }
  get recoveryFailures() {
    return this.repairs;
  }
  get magneticDivergence() {
    return this.induction.divergence;
  }
  get mass() {
    let mass = 0;
    for (const c of this.zones) mass += at(c.u, 0);
    return mass * dx * dy * dz;
  }
  reset() {
    this.ticks = this.repairs = this.netMass = this.netEnergy = 0;
    this.induction.reset();
    this.induction.sample(this.zones);
    for (const c of this.zones) {
      const r = 3.6 * Math.exp((c.i + 0.5) * dx);
      const theta = (c.j - 2) * dy,
        phi = c.k * dz;
      const height = theta - 0.036 * Math.cos(phi + 0.2 * r);
      const rho =
        0.015 +
        Math.exp(-12 * height * height - 0.09 * (r - 5)) * (1 + 0.25 * Math.sin(2 * phi + 0.7 * r));
      c.p[0] = rho;
      c.p[1] = (0.057 * rho) / r;
      c.p[2] = -0.032;
      c.p[3] = 0.004 * Math.sin(phi);
      c.p[4] = Math.min(
        0.72,
        (0.94 * (c.g.h[2] ?? 1) * (1 / (r ** 1.5 + this.spin) - c.g.omega)) / c.g.lapse,
      );
      c.encode();
    }
    this.publish();
  }
  private publish() {
    this.dirty = true;
    let k = 0;
    for (const c of this.zones) {
      this.volume[k++] = at(c.p, 0);
      this.volume[k++] = at(c.p, 1) / at(c.p, 0);
      this.volume[k++] = Math.sqrt(c.magnetic);
      for (let d = 0; d < 3; d++) this.volume[k++] = at(c.p, 2 + d);
    }
  }
  // Reconstruct both states in the same face tetrad. Differencing the
  // densitized conserved states at different radii creates spurious heating.
  private readonly left = new MhdCell(metric(0, 0, 0));
  private readonly right = new MhdCell(metric(0, 0, 0));
  private project(tmp: MhdCell, c: Zone, g: KerrMetric) {
    tmp.g = g;
    tmp.p.set(c.p);
    tmp.encode();
  }
  private face(c: Zone, n: Zone, d: number) {
    const g = c.walls[2 * d + 1] ?? c.g;
    const speed = g.lapse / (g.h[d] ?? 1) + (d === 2 ? Math.abs(g.omega) : 0);
    const coeff = (0.5 * step) / (spacing[d] ?? 1);
    const a = this.left,
      b = this.right;
    this.project(a, c, g);
    this.project(b, n, g);
    for (let v = 0; v < 5; v++) {
      const fl = at(a.flux, d * 5 + v),
        fr = at(b.flux, d * 5 + v);
      const jump = at(b.u, v) - at(a.u, v);
      const transfer = coeff * (fl + fr - speed * jump);
      c.delta[v] = at(c.delta, v) - transfer;
      n.delta[v] = at(n.delta, v) + transfer;
    }
  }
  private sources(c: Zone) {
    for (let d = 0; d < 2; d++) {
      const a = c.walls[2 * d],
        b = c.walls[2 * d + 1];
      if (!a || !b) continue;
      const g = c.g;
      let source = -c.energy * (b.lapse - a.lapse) - (at(c.u, 4) / g.volume) * (b.omega - a.omega);
      for (let j = 0; j < 3; j++)
        source += (g.lapse * at(c.stress, j * 4) * ((b.h[j] ?? 1) - (a.h[j] ?? 1))) / (g.h[j] ?? 1);
      const factor = step / (spacing[d] ?? 1);
      c.delta[d + 2] = at(c.delta, d + 2) + factor * g.volume * source;
      // Zero-gradient radial reservoir, reflecting meridional caps.
      const sign =
        d === 0
          ? c.i === 0
            ? 1
            : c.i === nr - 1
              ? -1
              : 0
          : c.j === 0
            ? 1
            : c.j === nt - 1
              ? -1
              : 0;
      if (sign !== 0) this.project(this.left, c, sign > 0 ? a : b);
      if (sign !== 0)
        for (let v = 0; v < 5; v++) {
          const flow = sign * factor * at(this.left.flux, 5 * d + v);
          if (d === 0 || v === 3) c.delta[v] = at(c.delta, v) + flow;
          if (d === 0 && v === 0) this.netMass += flow * dx * dy * dz;
          if (d === 0 && v === 1) this.netEnergy += flow * dx * dy * dz;
        }
    }
  }
  step() {
    for (const c of this.zones) c.delta.fill(0);
    for (const c of this.zones) {
      this.sources(c);
      for (let d = 0; d < 3; d++) {
        if ((d === 0 && c.i === nr - 1) || (d === 1 && c.j === nt - 1)) continue;
        const n =
          this.zones[
            cell(c.i + (d === 0 ? 1 : 0), c.j + (d === 1 ? 1 : 0), c.k + (d === 2 ? 1 : 0))
          ];
        if (n) this.face(c, n, d);
      }
    }
    this.induction.advance(this.zones, step);
    this.induction.sample(this.zones);
    for (const c of this.zones) {
      for (let v = 0; v < 5; v++) c.u[v] = at(c.u, v) + at(c.delta, v);
      if (!c.recover()) this.repairs++;
      c.encode();
    }
    this.ticks++;
    this.publish();
  }
}
