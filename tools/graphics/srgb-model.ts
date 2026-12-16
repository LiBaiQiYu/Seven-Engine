// G006 IEC 61966-2-1 Linear <-> sRGB Float64 reference, sampling grid, and error analysis.
export const LINEAR_THRESHOLD = 0.0031308;
export const SRGB_THRESHOLD = 0.04045;
export const limits = {
  encodeAbsolute: 2e-6,
  decodeAbsolute: 2e-6,
  roundtripAbsolute: 3e-6,
} as const;

export const interiorCount = 4096;
export const encodeEdges = [
  -1e-5,
  0,
  2 ** -24,
  0.001,
  0.003,
  LINEAR_THRESHOLD - 1e-5,
  LINEAR_THRESHOLD - 1e-6,
  LINEAR_THRESHOLD,
  LINEAR_THRESHOLD + 1e-6,
  LINEAR_THRESHOLD + 1e-5,
  0.02,
  0.08,
  0.18,
  0.25,
  0.5,
  0.7,
  1 - 1e-5,
  1,
  1 + 1e-5,
];
export const decodeEdges = [
  -1e-5,
  0,
  2 ** -24,
  0.01,
  0.03876,
  SRGB_THRESHOLD - 1e-5,
  SRGB_THRESHOLD - 1e-6,
  SRGB_THRESHOLD,
  SRGB_THRESHOLD + 1e-6,
  SRGB_THRESHOLD + 1e-5,
  0.1,
  0.18,
  0.5,
  0.73535698,
  1 - 1e-5,
  1,
  1 + 1e-5,
];
export const roundtripEdges = [
  0,
  0.001,
  0.003,
  LINEAR_THRESHOLD,
  LINEAR_THRESHOLD + 1e-6,
  0.02,
  0.08,
  0.18,
  0.25,
  0.5,
  0.7,
  1,
];

export const encodeCount = interiorCount + encodeEdges.length;
export const decodeCount = interiorCount + decodeEdges.length;
export const roundtripCount = interiorCount + roundtripEdges.length;
export const totalCount = encodeCount + decodeCount + roundtripCount;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G006 sample at ' + index);
  return v;
}

export function linearToSrgb(c: number) {
  const x = Math.min(Math.max(c, 0), 1);
  return x <= LINEAR_THRESHOLD ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
}

export function srgbToLinear(s: number) {
  const x = Math.min(Math.max(s, 0), 1);
  return x <= SRGB_THRESHOLD ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

export function legacyLinearToGamma22(c: number) {
  return Math.min(Math.max(c, 0), 1) ** (1 / 2.2);
}

export function legacyGamma22ToLinear(s: number) {
  return Math.min(Math.max(s, 0), 1) ** 2.2;
}

export function expectedFor(x: number, mode: number) {
  if (mode < 0.5) return linearToSrgb(x);
  if (mode < 1.5) return srgbToLinear(x);
  return Math.min(Math.max(x, 0), 1);
}

export function samples() {
  const pairs = new Float32Array(totalCount * 2);
  let cursor = 0;
  const pushBlock = (mode: number, edges: readonly number[]) => {
    for (let j = 0; j < interiorCount; j++) {
      // Quadratic spacing clusters densely near 0 and the piecewise threshold.
      const u = (j + 0.5) / interiorCount;
      pairs[2 * cursor] = u * u;
      pairs[2 * cursor + 1] = mode;
      cursor++;
    }
    for (const edge of edges) {
      pairs[2 * cursor] = edge;
      pairs[2 * cursor + 1] = mode;
      cursor++;
    }
  };
  pushBlock(0, encodeEdges);
  pushBlock(1, decodeEdges);
  pushBlock(2, roundtripEdges);
  return { pairs };
}

function emptyError() {
  return { error: -1, x: 0, actual: 0, expected: 0 };
}

function track(best: ReturnType<typeof emptyError>, x: number, actual: number, expected: number) {
  const err = Math.abs(actual - expected);
  if (err > best.error) {
    best.error = err;
    best.x = x;
    best.actual = actual;
    best.expected = expected;
  }
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  const { pairs } = samples();
  if (values.length !== totalCount || (peer && peer.length !== totalCount)) {
    throw Error(`Wrong G006 sample count: got ${values.length}, expected ${totalCount}`);
  }
  const encodeWorst = emptyError();
  const decodeWorst = emptyError();
  const roundtripWorst = emptyError();
  const crossWorst = peer ? emptyError() : null;
  let nonFinite = 0;
  let outOfRange = 0;
  let nonMonotonic = 0;

  const checkBlock = (
    offset: number,
    count: number,
    mode: number,
    worst: ReturnType<typeof emptyError>,
  ) => {
    let prev = -Infinity;
    for (let j = 0; j < count; j++) {
      const i = offset + j;
      const rx = at(pairs, 2 * i);
      const actual = at(values, i);
      if (!Number.isFinite(actual)) {
        nonFinite++;
        continue;
      }
      if (actual < -2e-7 || actual > 1 + 2e-7) outOfRange++;
      if (j < interiorCount) {
        if (actual < prev - 2e-7) nonMonotonic++;
        prev = actual;
      }
      track(worst, rx, actual, expectedFor(rx, mode));
      if (peer && crossWorst) track(crossWorst, rx, actual, at(peer, i));
    }
  };

  checkBlock(0, encodeCount, 0, encodeWorst);
  checkBlock(encodeCount, decodeCount, 1, decodeWorst);
  checkBlock(encodeCount + decodeCount, roundtripCount, 2, roundtripWorst);

  const encEdgeBase = interiorCount;
  const decEdgeBase = encodeCount + interiorCount;
  const endpointsOk =
    Math.abs(at(values, encEdgeBase) - 0) <= 1e-6 &&
    Math.abs(at(values, encEdgeBase + 1) - 0) <= 1e-6 &&
    Math.abs(at(values, encEdgeBase + 17) - 1) <= 1e-6 &&
    Math.abs(at(values, encEdgeBase + 18) - 1) <= 1e-6 &&
    Math.abs(at(values, decEdgeBase) - 0) <= 1e-6 &&
    Math.abs(at(values, decEdgeBase + 1) - 0) <= 1e-6 &&
    Math.abs(at(values, decEdgeBase + 15) - 1) <= 1e-6 &&
    Math.abs(at(values, decEdgeBase + 16) - 1) <= 1e-6;

  // Verify continuity and accuracy across both sides of 0.0031308 (encode) and 0.04045 (decode).
  const encBelow = at(values, encEdgeBase + 6);
  const encAt = at(values, encEdgeBase + 7);
  const encAbove = at(values, encEdgeBase + 8);
  const decBelow = at(values, decEdgeBase + 6);
  const decAt = at(values, decEdgeBase + 7);
  const decAbove = at(values, decEdgeBase + 8);
  const thresholdsOk =
    encBelow <= encAt + 2e-7 &&
    encAt <= encAbove + 2e-7 &&
    Math.abs(encAbove - encBelow) < 5e-5 &&
    decBelow <= decAt + 2e-7 &&
    decAt <= decAbove + 2e-7 &&
    Math.abs(decAbove - decBelow) < 5e-5;

  const valid = nonFinite === 0 && outOfRange === 0 && nonMonotonic === 0;
  const matchesStandard =
    valid &&
    endpointsOk &&
    thresholdsOk &&
    encodeWorst.error < limits.encodeAbsolute &&
    decodeWorst.error < limits.decodeAbsolute &&
    roundtripWorst.error < limits.roundtripAbsolute;

  return {
    count: values.length,
    nonFinite,
    outOfRange,
    nonMonotonic,
    endpointsOk,
    thresholdsOk,
    matchesStandard,
    encode: encodeWorst,
    decode: decodeWorst,
    roundtrip: roundtripWorst,
    cross: crossWorst,
    keyPoints: {
      encodeDark003: at(values, encEdgeBase + 4),
      encodeThreshold: encAt,
      encodeMid018: at(values, encEdgeBase + 12),
      decodeThreshold: decAt,
    },
  };
}
