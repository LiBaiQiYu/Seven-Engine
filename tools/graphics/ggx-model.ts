// G001 probe v1. The diagnostic budget measures fidelity to the archived shader,
// not permission to promote a new GGX implementation.
export const limits = { relative: 5e-4, integral: 1e-3 } as const;
export const roughness = [0.04, 0.042, 0.1, 0.2, 0.25, 0.274, 0.275, 0.29, 0.31, 0.5, 1];
const count = 8192;
const edges = [0, 1, 1 - 2 ** -24, 1 - 2 ** -23, 0.5];
export const stride = count + edges.length;

export function at(values: ArrayLike<number>, index: number) {
  const value = values[index];
  if (value === undefined) throw Error('Missing GGX sample at ' + index);
  return value;
}

export function reference(r: number, x: number) {
  const b = r ** 4;
  return b / (Math.PI * (1 + (b - 1) * x * x) ** 2);
}

export function legacy(r: number, x: number) {
  const b = Math.max(r ** 4, 1e-4);
  return b / Math.max(Math.PI * (1 + (b - 1) * x * x) ** 2, 1e-4);
}

export function legacyArea(r: number) {
  const b = Math.max(r ** 4, 1e-4),
    t = Math.sqrt(1e-4 / Math.PI);
  return b >= t ? 1 : (b / (1 - b)) * (2 / t - 1 - b / (t * t));
}

// y=1-x², D projected over the hemisphere integrates to π∫D dy.
// Logarithmic midpoints resolve both the reference peak and the wide clipped tail.
export function samples() {
  const size = roughness.length * stride;
  const pairs = new Float32Array(size * 2),
    weights = new Float64Array(size);
  for (const [row, r] of roughness.entries()) {
    const b = Math.fround(r) ** 4;
    const h = Math.log1p(1 / b) / count;
    for (let j = 0; j < stride; j++) {
      const i = row * stride + j;
      const y = b * Math.expm1((j + 0.5) * h);
      pairs[2 * i] = r;
      pairs[2 * i + 1] = j < count ? Math.sqrt(1 - y) : at(edges, j - count);
      if (j < count) weights[i] = Math.PI * (y + b) * h;
    }
  }
  return { pairs, weights };
}

function errors() {
  return {
    absolute: { error: -1, r: 0, x: 0, actual: 0, expected: 0 },
    relative: { error: -1, r: 0, x: 0, actual: 0, expected: 0 },
  };
}

function measure(
  stats: ReturnType<typeof errors>,
  r: number,
  x: number,
  actual: number,
  expected: number,
) {
  const abs = Math.abs(actual - expected);
  const rel = expected === 0 ? (abs === 0 ? 0 : Infinity) : abs / Math.abs(expected);
  if (abs > stats.absolute.error) stats.absolute = { error: abs, r, x, actual, expected };
  if (rel > stats.relative.error) stats.relative = { error: rel, r, x, actual, expected };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  const { pairs, weights } = samples();
  if (values.length !== weights.length || (peer && peer.length !== values.length))
    throw Error('wrong sample count');
  const standard = errors(),
    archive = errors(),
    cross = peer ? errors() : null;
  let nonFinite = 0,
    negative = 0;
  const rows = roughness.map((r, row) => {
    let area = 0;
    const start = row * stride;
    for (let i = start; i < start + stride; i++) {
      const rr = at(pairs, 2 * i),
        x = at(pairs, 2 * i + 1),
        d = at(values, i);
      if (!Number.isFinite(d)) {
        nonFinite++;
        continue;
      }
      if (d < 0) negative++;
      area += at(weights, i) * d;
      measure(standard, rr, x, d, reference(rr, x));
      measure(archive, rr, x, d, legacy(rr, x));
      if (peer && cross) measure(cross, rr, x, d, at(peer, i));
    }
    return {
      r,
      peak: at(values, start + count + 1),
      area,
      expectedPeak: 1 / (Math.PI * Math.fround(r) ** 4),
      legacyArea: legacyArea(Math.fround(r)),
    };
  });
  const valid = nonFinite === 0 && negative === 0;
  const decreasingPeaks = rows.every((row, i) => !i || row.peak < (rows[i - 1]?.peak ?? NaN));
  const normalized = rows.every((row) => Math.abs(row.area - 1) < limits.integral);
  const matchesLegacy =
    valid &&
    archive.relative.error < limits.relative &&
    rows.every((row) => Math.abs(row.area - row.legacyArea) < limits.integral);
  const matchesStandard =
    valid && decreasingPeaks && normalized && standard.relative.error < limits.relative;
  return {
    count: values.length,
    nonFinite,
    negative,
    decreasingPeaks,
    normalized,
    matchesLegacy,
    matchesStandard,
    standard,
    archive,
    cross,
    rows,
  };
}
