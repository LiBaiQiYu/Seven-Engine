// G002 Schlick Fresnel Float64 reference, sampling grid, and error analysis.
export const limits = { absolute: 1e-6, relative: 1e-5 } as const;
export const f0Values = [0, 0.02, 0.04, 0.075, 0.08, 0.21, 0.52, 0.85, 0.95, 1];
const interiorCount = 4096;
const edges = [-1e-5, 0, 2 ** -24, 1e-4, 0.5, 1 - 1e-4, 1 - 2 ** -24, 1, 1 + 1e-5];
export const stride = interiorCount + edges.length;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G002 sample at ' + index);
  return v;
}

export function reference(f0: number, x: number) {
  const t = Math.min(Math.max(1 - x, 0), 1);
  const t2 = t * t;
  return f0 + (1 - f0) * (t2 * t2 * t);
}

export function wrongPow4(f0: number, x: number) {
  const t = Math.min(Math.max(1 - x, 0), 1);
  const t2 = t * t;
  return f0 + (1 - f0) * (t2 * t2);
}

export function samples() {
  const total = f0Values.length * stride;
  const pairs = new Float32Array(total * 2);
  for (const [row, f0] of f0Values.entries()) {
    const start = row * stride;
    for (let j = 0; j < interiorCount; j++) {
      // S-curve spacing clusters samples densely near both grazing (x=0) and normal (x=1).
      const u = (j + 0.5) / interiorCount;
      const x = u < 0.5 ? 0.5 * (2 * u) ** 2 : 1 - 0.5 * (2 * (1 - u)) ** 2;
      pairs[2 * (start + j)] = f0;
      pairs[2 * (start + j) + 1] = x;
    }
    for (let e = 0; e < edges.length; e++) {
      const i = start + interiorCount + e;
      pairs[2 * i] = f0;
      pairs[2 * i + 1] = at(edges, e);
    }
  }
  return { pairs };
}

function emptyStats() {
  return {
    absolute: { error: -1, f0: 0, x: 0, actual: 0, expected: 0 },
    relative: { error: -1, f0: 0, x: 0, actual: 0, expected: 0 },
  };
}

function recordError(
  stats: ReturnType<typeof emptyStats>,
  f0: number,
  x: number,
  actual: number,
  expected: number,
) {
  const abs = Math.abs(actual - expected);
  const rel = expected === 0 ? (abs === 0 ? 0 : Infinity) : abs / Math.abs(expected);
  if (abs > stats.absolute.error) stats.absolute = { error: abs, f0, x, actual, expected };
  if (rel > stats.relative.error) stats.relative = { error: rel, f0, x, actual, expected };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  const { pairs } = samples();
  const total = f0Values.length * stride;
  if (values.length !== total || (peer && peer.length !== total)) {
    throw Error('Wrong G002 sample count');
  }
  const standard = emptyStats();
  const cross = peer ? emptyStats() : null;
  let nonFinite = 0;
  let outOfRange = 0;
  let nonMonotonic = 0;

  const rows = f0Values.map((f0, row) => {
    const start = row * stride;
    let prev = Infinity;
    for (let j = 0; j < stride; j++) {
      const i = start + j;
      const rf0 = at(pairs, 2 * i);
      const rx = at(pairs, 2 * i + 1);
      const actual = at(values, i);
      if (!Number.isFinite(actual)) {
        nonFinite++;
        continue;
      }
      // Allow 2 ULP float32 rounding at exact endpoints [f0, 1].
      if (actual < rf0 - 2e-7 || actual > 1 + 2e-7) outOfRange++;
      if (j < interiorCount) {
        if (actual > prev + 2e-7) nonMonotonic++;
        prev = actual;
      }
      recordError(standard, rf0, rx, actual, reference(rf0, rx));
      if (peer && cross) recordError(cross, rf0, rx, actual, at(peer, i));
    }
    const edgeBase = start + interiorCount;
    return {
      f0,
      clampLow: at(values, edgeBase),
      grazing: at(values, edgeBase + 1),
      midpoint: at(values, edgeBase + 4),
      normal: at(values, edgeBase + 7),
      clampHigh: at(values, edgeBase + 8),
    };
  });

  const valid = nonFinite === 0 && outOfRange === 0 && nonMonotonic === 0;
  const endpointsOk = rows.every(
    (row) =>
      Math.abs(row.grazing - 1) <= 1e-6 &&
      Math.abs(row.clampLow - 1) <= 1e-6 &&
      Math.abs(row.normal - Math.fround(row.f0)) <= 1e-6 &&
      Math.abs(row.clampHigh - Math.fround(row.f0)) <= 1e-6,
  );
  const matchesStandard =
    valid &&
    endpointsOk &&
    standard.absolute.error < limits.absolute &&
    standard.relative.error < limits.relative;

  return {
    count: values.length,
    nonFinite,
    outOfRange,
    nonMonotonic,
    endpointsOk,
    matchesStandard,
    standard,
    cross,
    rows,
  };
}
