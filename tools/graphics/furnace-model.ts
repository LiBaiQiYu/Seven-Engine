// G010 White Furnace Test: Float64 GGX importance-sampled single-scattering E_ss(N.V, r)
// vs Turquin multi-scattering energy compensation E_ms(N.V, r) = 1.0.
export const limits = {
  maxSingleScatterError: 2e-3,
  maxMultiScatterError: 1e-3,
  maxEnergyOvershoot: 2e-3,
  maxPeerDiff: 5e-4,
} as const;

export const ndotvValues = [1.0, 0.8, 0.5, 0.25, 0.1] as const;
export const roughnessValues = [0.05, 0.2, 0.4, 0.6, 0.8, 1.0] as const;
export const sampleCount = 1024;
export const gridCount = ndotvValues.length * roughnessValues.length;
// Mode 0 = production single-scatter E_ss, Mode 1 = Turquin multi-scatter E_ms
export const totalCount = gridCount * 2;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G010 value at ' + index);
  return v;
}

function radicalInverseVdC(bits: number) {
  let b = bits >>> 0;
  b = ((b << 16) | (b >>> 16)) >>> 0;
  b = (((b & 0x55555555) << 1) | ((b & 0xaaaaaaaa) >>> 1)) >>> 0;
  b = (((b & 0x33333333) << 2) | ((b & 0xcccccccc) >>> 2)) >>> 0;
  b = (((b & 0x0f0f0f0f) << 4) | ((b & 0xf0f0f0f0) >>> 4)) >>> 0;
  b = (((b & 0x00ff00ff) << 8) | ((b & 0xff00ff00) >>> 8)) >>> 0;
  return b * 2.3283064365386963e-10;
}

function visibilitySmithGGX(nv: number, nl: number, r: number) {
  const a = r * r;
  const a2 = Math.max(a * a, 0.00000256);
  const gv = nl * Math.sqrt(nv * nv * (1 - a2) + a2);
  const gl = nv * Math.sqrt(nl * nl * (1 - a2) + a2);
  return 0.5 / Math.max(gv + gl, 1e-6);
}

// Float64 white-furnace integral E_ss(N.V, r) for a pure ideal conductor (F0 = 1, metallic = 1).
// Under GGX importance sampling, pdf(L) = D(N.H) * N.H / (4 * H.V), so D cancels analytically:
// weight = f_ss * N.L / pdf(L) = 4 * V_Smith(N.V, N.L, r) * N.L * H.V / N.H.
export function referenceSingleScatter(ndotv: number, roughness: number) {
  const r = Math.max(roughness, 0.04);
  const a = r * r;
  const a2 = Math.max(a * a, 0.00000256);
  const nv = Math.min(Math.max(ndotv, 1e-4), 1);
  const vx = Math.sqrt(Math.max(1 - nv * nv, 0));
  const vz = nv;
  let sum = 0;
  for (let i = 0; i < sampleCount; i++) {
    const u1 = (i + 0.5) / sampleCount;
    const u2 = radicalInverseVdC(i);
    const phi = 2 * Math.PI * u1;
    const cosTheta = Math.sqrt(Math.max((1 - u2) / (1 + (a2 - 1) * u2), 0));
    const sinTheta = Math.sqrt(Math.max(1 - cosTheta * cosTheta, 0));
    const hx = Math.cos(phi) * sinTheta;
    const hz = cosTheta;
    const vh = vx * hx + vz * hz;
    if (vh <= 0) continue;
    const lz = 2 * vh * hz - vz;
    if (lz <= 0) continue;
    const vis = visibilitySmithGGX(nv, lz, r);
    const weight = (4 * vis * lz * vh) / Math.max(hz, 1e-6);
    if (Number.isFinite(weight)) sum += weight;
  }
  return sum / sampleCount;
}

export function referenceTable() {
  const ess = new Float64Array(gridCount);
  let cursor = 0;
  for (const nv of ndotvValues) {
    for (const r of roughnessValues) {
      ess[cursor++] = referenceSingleScatter(nv, r);
    }
  }
  return ess;
}

export function gpuSamples() {
  const pairs = new Float32Array(totalCount * 2);
  let cursor = 0;
  for (let mode = 0; mode < 2; mode++) {
    for (const nv of ndotvValues) {
      for (const r of roughnessValues) {
        pairs[2 * cursor] = nv;
        // Pack mode into sign/offset: roughness in (0, 1] for single-scatter, roughness + 2 for multi-scatter.
        pairs[2 * cursor + 1] = mode === 0 ? r : r + 2;
        cursor++;
      }
    }
  }
  return { pairs };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  if (values.length !== totalCount || (peer && peer.length !== totalCount)) {
    throw Error(`Wrong G010 sample count: got ${values.length}, expected ${totalCount}`);
  }
  const refEss = referenceTable();
  let nonFinite = 0;
  let maxSingleScatterError = 0;
  let maxMultiScatterError = 0;
  let maxOvershoot = 0;
  let maxPeerDiff = 0;

  const rows = [];
  for (let i = 0; i < gridCount; i++) {
    const nv = at(ndotvValues, Math.floor(i / roughnessValues.length));
    const r = at(roughnessValues, i % roughnessValues.length);
    const ss = at(values, i);
    const ms = at(values, gridCount + i);
    const expectedSs = at(refEss, i);
    if (!Number.isFinite(ss) || !Number.isFinite(ms)) {
      nonFinite++;
      continue;
    }
    if (peer) {
      maxPeerDiff = Math.max(
        maxPeerDiff,
        Math.abs(ss - at(peer, i)),
        Math.abs(ms - at(peer, gridCount + i)),
      );
    }
    const ssErr = Math.abs(ss - expectedSs);
    const msErr = Math.abs(ms - 1.0);
    maxSingleScatterError = Math.max(maxSingleScatterError, ssErr);
    maxMultiScatterError = Math.max(maxMultiScatterError, msErr);
    maxOvershoot = Math.max(maxOvershoot, ss - 1.0, ms - 1.0);
    rows.push({
      ndotv: nv,
      roughness: r,
      singleScatter: ss,
      expectedSingleScatter: expectedSs,
      energyLossPct: (1 - ss) * 100,
      multiScatter: ms,
    });
  }

  const smoothNormal = rows.find((row) => row.ndotv === 1.0 && row.roughness === 0.05);
  const roughNormal = rows.find((row) => row.ndotv === 1.0 && row.roughness === 1.0);
  const roughGrazing = rows.find((row) => row.ndotv === 0.1 && row.roughness === 1.0);

  // Analytical GGX single-scattering limit at N.V=1, r=1 (alpha=1) is 1 - ln(2) ~= 0.3069 (~69.3% loss).
  const physicsOk =
    !!smoothNormal &&
    smoothNormal.singleScatter >= 0.99 &&
    !!roughNormal &&
    roughNormal.energyLossPct >= 66 &&
    roughNormal.energyLossPct <= 72;

  const matchesStandard =
    nonFinite === 0 &&
    physicsOk &&
    maxOvershoot <= limits.maxEnergyOvershoot &&
    maxSingleScatterError < limits.maxSingleScatterError &&
    maxMultiScatterError < limits.maxMultiScatterError;

  return {
    count: values.length,
    nonFinite,
    physicsOk,
    matchesStandard,
    maxSingleScatterError,
    maxMultiScatterError,
    maxOvershoot,
    maxPeerDiff: peer ? maxPeerDiff : null,
    smoothNormal,
    roughNormal,
    roughGrazing,
    rows,
  };
}
