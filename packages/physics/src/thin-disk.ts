// Height-integrated, isothermal Euler flow in polar finite volumes.
// Units GM = inner radius = 1. Surface density, radial momentum and
// angular momentum per area are transported conservatively across faces.
const nr = 24,
  na = 64,
  dr = 0.125,
  da = (2 * Math.PI) / na;
const sound = 0.085,
  cs2 = sound * sound,
  viscosity = 0.012;
const dt = 1 / 60;

export class ThinDisk {
  readonly rings = nr;
  readonly sectors = na;
  readonly density = new Float64Array(nr * na);
  private readonly radial = new Float64Array(nr * na);
  private readonly angular = new Float64Array(nr * na);
  private readonly dm = new Float64Array(nr * na);
  private readonly dp = new Float64Array(nr * na);
  private readonly dl = new Float64Array(nr * na);
  accreted = 0;
  supplied = 0;
  private ticks = 0;

  constructor() {
    this.reset();
  }

  reset() {
    this.ticks = this.accreted = this.supplied = 0;
    for (let i = 0; i < nr; i++) {
      const r = 1 + (i + 0.5) * dr;
      for (let j = 0; j < na; j++) {
        const k = i * na + j;
        const a = j * da;
        const rho = (1 + 0.34 * Math.cos(2 * a + 4 * r) + 0.18 * Math.sin(5 * a - 3 * r)) / r;
        this.density[k] = rho;
        this.radial[k] = -0.028 * rho;
        this.angular[k] = rho * Math.sqrt(r);
      }
    }
  }

  get mass() {
    let total = 0;
    for (let k = 0; k < this.density.length; k++) {
      total += (this.density[k] ?? 0) * (1 + (Math.floor(k / na) + 0.5) * dr) * dr * da;
    }
    return total;
  }

  /** One fixed step of 1/60 dynamical time units. */
  step() {
    this.dm.fill(0);
    this.dp.fill(0);
    this.dl.fill(0);
    for (let i = 0; i < nr; i++) {
      const r = 1 + (i + 0.5) * dr;
      for (let j = 0; j < na; j++) {
        const k = i * na + j;
        const rho = this.density[k] ?? 0;
        const vr = (this.radial[k] ?? 0) / rho;
        const vt = (this.angular[k] ?? 0) / (rho * r);
        // Pressure curvature cancels the geometric divergence of constant pressure.
        this.dp[k] = (this.dp[k] ?? 0) + dt * dr * da * rho * (vt * vt + cs2 - 1 / r);
        this.face(k, i * na + ((j + 1) % na), r, false);
        if (i < nr - 1) this.face(k, k + na, r, true);
        if (i === 0) {
          // Absorbing inner edge. No flow can re-enter through it.
          const loss = dt * da * rho * Math.min(0, vr);
          this.accreted -= loss;
          this.dm[k] = (this.dm[k] ?? 0) + loss;
          this.dp[k] = (this.dp[k] ?? 0) + loss * vr + dt * da * rho * cs2;
          this.dl[k] = (this.dl[k] ?? 0) + loss * r * vt;
        } else if (i === nr - 1) {
          // A localized stream feeds the outer rim at circular angular momentum.
          const rate =
            0.002 + 0.018 * Math.pow(0.5 + 0.5 * Math.cos(j * da - this.ticks * dt * 0.16), 16);
          const gain = dt * da * 4 * rate;
          this.supplied += gain;
          this.dm[k] = (this.dm[k] ?? 0) + gain;
          this.dp[k] = (this.dp[k] ?? 0) - dt * da * 4 * rho * cs2 - gain * 0.06;
          this.dl[k] = (this.dl[k] ?? 0) + gain * 2;
        }
      }
    }
    for (let k = 0; k < this.density.length; k++) {
      const inv = 1 / ((1 + (Math.floor(k / na) + 0.5) * dr) * dr * da);
      this.density[k] = (this.density[k] ?? 0) + (this.dm[k] ?? 0) * inv;
      this.radial[k] = (this.radial[k] ?? 0) + (this.dp[k] ?? 0) * inv;
      this.angular[k] = (this.angular[k] ?? 0) + (this.dl[k] ?? 0) * inv;
    }
    this.ticks++;
  }

  // Local Lax-Friedrichs flux plus radial shear stress nu Sigma r^2 dOmega/dr.
  private face(a: number, b: number, r: number, outward: boolean) {
    const ra = this.density[a] ?? 0,
      rb = this.density[b] ?? 0;
    const pa = this.radial[a] ?? 0,
      pb = this.radial[b] ?? 0;
    const la = this.angular[a] ?? 0,
      lb = this.angular[b] ?? 0;
    const va = outward ? pa / ra : la / (ra * r);
    const vb = outward ? pb / rb : lb / (rb * r);
    const speed = Math.max(Math.abs(va), Math.abs(vb)) + sound;
    const edge = r + dr / 2;
    const weight = 0.5 * dt * (outward ? edge * da : dr);
    const pressure = cs2 * (ra + rb);
    const stress = outward
      ? (viscosity * (ra + rb) * edge * edge * (lb / (rb * (r + dr) ** 2) - la / (ra * r * r))) / dr
      : 0;
    const m = weight * (ra * va + rb * vb - speed * (rb - ra));
    const p = weight * (pa * va + pb * vb - speed * (pb - pa) + (outward ? pressure : 0));
    const l = weight * (la * va + lb * vb - speed * (lb - la) + (outward ? -stress : r * pressure));
    this.dm[a] = (this.dm[a] ?? 0) - m;
    this.dm[b] = (this.dm[b] ?? 0) + m;
    this.dp[a] = (this.dp[a] ?? 0) - p;
    this.dp[b] = (this.dp[b] ?? 0) + p;
    this.dl[a] = (this.dl[a] ?? 0) - l;
    this.dl[b] = (this.dl[b] ?? 0) + l;
  }
}
