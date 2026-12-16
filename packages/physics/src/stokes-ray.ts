// Affine exponential via homogeneous coordinates. Row-major scratch is
// private to the solver and does not cross the engine transform boundary.
function at(a: Float64Array, i: number) {
  return a[i] ?? 0;
}
function multiply(a: Float64Array, b: Float64Array, out: Float64Array) {
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++) {
      let value = 0;
      for (let k = 0; k < 5; k++) value += at(a, 5 * i + k) * at(b, 5 * k + j);
      out[i * 5 + j] = value;
    }
}

/** One observer frequency. Supply coefficients at nu_obs / g in a common
 * parallel-transported polarization basis. Traverse cells back to front. */
export class StokesRay {
  /** Observer-frame I, Q, U, V. Set the incident spectrum before tracing. */
  readonly stokes = new Float64Array(4);
  /** Local emissivities j_I,Q,U,V per proper length. */
  readonly emission = new Float64Array(4);
  /** Total extinction alpha_I and dichroism alpha_Q,U,V. */
  readonly absorption = new Float64Array(4);
  /** Faraday conversion and rotation rho_Q,U,V, right handed. */
  readonly faraday = new Float64Array(3);
  private readonly generator = new Float64Array(25);
  private readonly propagator = new Float64Array(25);
  private readonly term = new Float64Array(25);
  private readonly scratch = new Float64Array(25);
  reset() {
    this.stokes.fill(0);
    this.emission.fill(0);
    this.absorption.fill(0);
    this.faraday.fill(0);
  }
  /** Constant-coefficient segment. ds is comoving length, g=nu_obs/nu_local. */
  advance(ds: number, g: number) {
    if (!(ds >= 0 && g > 0 && Number.isFinite(ds) && Number.isFinite(g)))
      throw new RangeError('Ray segment');
    if (ds === 0) return;
    const a = this.generator,
      e = this.propagator,
      term = this.term,
      tmp = this.scratch;
    a.fill(0);
    for (let i = 0; i < 4; i++) {
      a[6 * i] = -at(this.absorption, 0);
      a[5 * i + 4] = at(this.emission, i) * g * g * g;
      if (i === 0) continue;
      a[i] = a[5 * i] = -at(this.absorption, i);
      const j = 1 + (i % 3),
        k = 1 + ((i + 1) % 3);
      a[5 * j + k] = -at(this.faraday, i - 1);
      a[5 * k + j] = at(this.faraday, i - 1);
    }
    let norm = 0;
    for (let i = 0; i < 4; i++) {
      let sum = 0;
      for (let j = 0; j < 5; j++) sum += Math.abs(at(a, 5 * i + j)) * ds;
      norm = Math.max(norm, sum);
    }
    if (!Number.isFinite(norm)) throw new RangeError('Non-finite optical depth');
    if (norm === 0) return;
    const power = Math.max(0, Math.ceil(Math.log2(norm)) + 2);
    const scale = ds * 2 ** -power;
    e.fill(0);
    for (let i = 0; i < 5; i++) e[6 * i] = 1;
    term.set(e);
    for (let i = 0; i < 25; i++) a[i] = at(a, i) * scale;
    // ||A|| <= 1/4, next Taylor term below double precision.
    for (let order = 1; order <= 13; order++) {
      multiply(term, a, tmp);
      for (let i = 0; i < 25; i++) {
        term[i] = at(tmp, i) / order;
        e[i] = at(e, i) + at(term, i);
      }
    }
    for (let i = 0; i < power; i++) {
      multiply(e, e, tmp);
      e.set(tmp);
    }
    for (let i = 0; i < 4; i++) {
      let s = at(e, 5 * i + 4);
      for (let j = 0; j < 4; j++) s += at(e, 5 * i + j) * at(this.stokes, j);
      tmp[i] = s;
    }
    for (let i = 0; i < 4; i++) this.stokes[i] = at(tmp, i);
  }
}
