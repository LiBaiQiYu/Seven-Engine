// G009 Tone Mapping (Reinhard & ACES Narkowicz 2015) Float64 reference, sampling grid, and analysis.
export const limits = { maxAbsoluteError: 1e-6, maxPeerDiff: 1e-6 } as const;
export const exposures = [0.5, 1.0, 2.0] as const;
export const interiorCount = 512;
export const edges = [
  -1e-4, 0, 1e-4, 0.01, 0.18, 0.5, 1, 2, 4, 7.058, 10, 100, 65504, 1e20,
] as const;
export const curveCount = interiorCount + edges.length;
// 2 operators (0 = Reinhard, 1 = ACES) * 3 exposures * curveCount
export const totalCount = 2 * exposures.length * curveCount;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G009 sample at ' + index);
  return v;
}

export function toneMapReinhard(x: number) {
  const c = Math.max(x, 0);
  if (!Number.isFinite(c)) return 1;
  return c / (c + 1);
}

export function toneMapAces(x: number) {
  const v = Math.min(Math.max(x, 0), 65504);
  const y = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
  return Math.min(Math.max(y, 0), 1);
}

export function unclampedAcesFloat32(x: number) {
  const v = Math.fround(Math.max(x, 0));
  const num = Math.fround(v * Math.fround(Math.fround(2.51 * v) + 0.03));
  const den = Math.fround(Math.fround(v * Math.fround(Math.fround(2.43 * v) + 0.59)) + 0.14);
  return Math.fround(num / den);
}

export function samples() {
  const pairs = new Float32Array(totalCount * 2);
  let cursor = 0;
  for (let op = 0; op < 2; op++) {
    for (let eIdx = 0; eIdx < exposures.length; eIdx++) {
      const exp = at(exposures, eIdx);
      const encodedOp = op * 4 + eIdx;
      for (let j = 0; j < interiorCount; j++) {
        // Log-spaced HDR radiance from 1e-5 to 1000.
        const t = j / (interiorCount - 1);
        const x = 1e-5 * 1e8 ** t;
        pairs[2 * cursor] = Math.fround(x * exp);
        pairs[2 * cursor + 1] = encodedOp;
        cursor++;
      }
      for (const edge of edges) {
        pairs[2 * cursor] = Math.fround(edge * exp);
        pairs[2 * cursor + 1] = encodedOp;
        cursor++;
      }
    }
  }
  return { pairs };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  const { pairs } = samples();
  if (values.length !== totalCount || (peer && peer.length !== totalCount)) {
    throw Error(`Wrong G009 sample count: got ${values.length}, expected ${totalCount}`);
  }
  let nonFinite = 0;
  let outOfRange = 0;
  let nonMonotonic = 0;
  let maxReinhardError = 0;
  let maxAcesError = 0;
  let maxPeerDiff = 0;
  let worst = { op: '', exposure: 1, x: 0, actual: 0, expected: 0, error: 0 };

  const curves = [];
  for (let op = 0; op < 2; op++) {
    const opName = op === 0 ? 'reinhard' : 'aces';
    for (let eIdx = 0; eIdx < exposures.length; eIdx++) {
      const exp = at(exposures, eIdx);
      const base = (op * exposures.length + eIdx) * curveCount;
      let prev = -Infinity;
      let curveMaxErr = 0;
      for (let j = 0; j < curveCount; j++) {
        const i = base + j;
        const x = at(pairs, 2 * i);
        const actual = at(values, i);
        const expected = op === 0 ? toneMapReinhard(x) : toneMapAces(x);
        if (peer) maxPeerDiff = Math.max(maxPeerDiff, Math.abs(actual - at(peer, i)));
        if (!Number.isFinite(actual)) {
          nonFinite++;
          continue;
        }
        if (actual < -2e-7 || actual > 1 + 2e-7) outOfRange++;
        if (j < interiorCount) {
          if (actual < prev - 2e-7) nonMonotonic++;
          prev = actual;
        }
        const err = Math.abs(actual - expected);
        curveMaxErr = Math.max(curveMaxErr, err);
        if (op === 0) maxReinhardError = Math.max(maxReinhardError, err);
        else maxAcesError = Math.max(maxAcesError, err);
        if (err > worst.error)
          worst = { op: opName, exposure: exp, x, actual, expected, error: err };
      }
      const edgeBase = base + interiorCount;
      const clampNeg = at(values, edgeBase);
      const atZero = at(values, edgeBase + 1);
      const atMid = at(values, edgeBase + 4);
      const atOne = at(values, edgeBase + 6);
      const atHalfMax = at(values, edgeBase + 12);
      const atExtreme = at(values, edgeBase + 13);
      curves.push({
        op: opName,
        exposure: exp,
        maxError: curveMaxErr,
        clampNeg,
        atZero,
        atMid,
        atOne,
        atHalfMax,
        atExtreme,
      });
    }
  }

  const endpointsOk = curves.every(
    (c) =>
      Math.abs(c.clampNeg) <= 1e-6 &&
      Math.abs(c.atZero) <= 1e-6 &&
      Number.isFinite(c.atExtreme) &&
      c.atExtreme <= 1 + 1e-6 &&
      (c.op === 'aces' ? Math.abs(c.atExtreme - 1) <= 1e-6 : c.atExtreme > 0.999),
  );
  const maxAbsoluteError = Math.max(maxReinhardError, maxAcesError);
  const matchesStandard =
    nonFinite === 0 &&
    outOfRange === 0 &&
    nonMonotonic === 0 &&
    endpointsOk &&
    maxAbsoluteError < limits.maxAbsoluteError;

  return {
    count: values.length,
    nonFinite,
    outOfRange,
    nonMonotonic,
    endpointsOk,
    matchesStandard,
    maxReinhardError,
    maxAcesError,
    maxAbsoluteError,
    maxPeerDiff: peer ? maxPeerDiff : null,
    worst,
    curves,
  };
}
