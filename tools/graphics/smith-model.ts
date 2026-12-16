// G003 Height-Correlated Smith GGX Visibility Float64 reference, sampling grid, and error analysis.
// Defines V(ndotv, ndotl, r) = G2 / (4 * ndotv * ndotl) with alpha = r^2 (Heitz 2014 / glTF 2.0).

export const limits = { relative: 1e-5, grazingLimitRel: 1e-3 } as const;
export const roughnessValues = [0.04, 0.1, 0.2, 0.29, 0.5, 0.75, 1];

// 24 angles spanning grazing (0.001) through normal incidence (1.0), tested over full 24x24 (nv, nl) grid.
export const angles = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7,
  0.78, 0.85, 0.9, 0.95, 0.98, 0.999, 1,
];
export const stride = angles.length * angles.length;

function at(values: ArrayLike<number>, index: number) {
  const v = values[index];
  if (v === undefined) throw Error('Missing G003 sample at ' + index);
  return v;
}

export function reference(ndotv: number, ndotl: number, r: number) {
  const a = r * r;
  const a2 = a * a;
  const ggxV = ndotl * Math.sqrt(ndotv * ndotv + a2 * (1 - ndotv) * (1 + ndotv));
  const ggxL = ndotv * Math.sqrt(ndotl * ndotl + a2 * (1 - ndotl) * (1 + ndotl));
  return 0.5 / Math.max(ggxV + ggxL, 1e-12);
}

export function legacyVisibility(ndotv: number, ndotl: number, r: number) {
  const k = ((r + 1) * (r + 1)) / 8;
  const g1 = (x: number) => x / Math.max(x * (1 - k) + k, 0.0001);
  return (g1(ndotv) * g1(ndotl)) / Math.max(4 * ndotv * ndotl, 0.001);
}

// Pack (ndotv, ndotl, r) into vec4f-aligned Float32Array (4 floats per sample for RG/RGBA texture or storage buffer).
// We reuse fragment-readback's 2-float `pairs` convention by packing each row's (ndotv, ndotl) or encoding r via row index!
// Even cleaner: since r has 7 fixed values and angles has 24 values (576 pairs/row, total 4032 samples),
// we encode (ndotv, ndotl) in pairs and pass r via a tiny lookup or pack (ndotv, ndotl) + r in a 3-float tuple.
// To reuse fragment-readback.mjs with zero changes, we pack:
//   p.x = ndotv + rowIndex * 2.0  (Wait: integer shift loses precision! Don't do that!)
// Instead, we pass 7 rows cleanly or use exact (ndotv, ndotl) where p.x = ndotv, p.y = ndotl per roughness?
// Better: encode (r, ndotv) for symmetric/fixed slices OR pack (r, idx) where idx decodes (nv, nl) cleanly?
// No! Exact float inputs are best: put 256-wide texture rows where rowIndex = floor(y / ...) OR write a small 4-float readback?
// Wait: fragment-readback reads `pairs` of 2 floats. For each (r, nv, nl), how many total samples?
// 7 roughness * 24 * 24 = 4,032 samples! If we evaluate 7 roughness levels in 1 pass, each fragment knows its pixel index
// `idx = y * 256 + x`, so `row = idx / 576` gives exact roughness from a 7-element constant array in the probe wrapper,
// while `p.x = ndotv` and `p.y = ndotl` are passed with 100% full Float32 precision!
export function samples() {
  const total = roughnessValues.length * stride;
  const pairs = new Float32Array(total * 2);
  const meta = new Float32Array(total * 3);
  for (const [ri, r] of roughnessValues.entries()) {
    const base = ri * stride;
    for (let iv = 0; iv < angles.length; iv++) {
      for (let il = 0; il < angles.length; il++) {
        const i = base + iv * angles.length + il;
        const nv = at(angles, iv);
        const nl = at(angles, il);
        pairs[2 * i] = nv;
        pairs[2 * i + 1] = nl;
        meta[3 * i] = nv;
        meta[3 * i + 1] = nl;
        meta[3 * i + 2] = r;
      }
    }
  }
  return { pairs, meta };
}

function emptyStats() {
  return {
    absolute: { error: -1, r: 0, nv: 0, nl: 0, actual: 0, expected: 0 },
    relative: { error: -1, r: 0, nv: 0, nl: 0, actual: 0, expected: 0 },
  };
}

function recordError(
  stats: ReturnType<typeof emptyStats>,
  r: number,
  nv: number,
  nl: number,
  actual: number,
  expected: number,
) {
  const abs = Math.abs(actual - expected);
  const rel = expected === 0 ? (abs === 0 ? 0 : Infinity) : abs / Math.abs(expected);
  if (abs > stats.absolute.error) stats.absolute = { error: abs, r, nv, nl, actual, expected };
  if (rel > stats.relative.error) stats.relative = { error: rel, r, nv, nl, actual, expected };
}

export function analyze(values: Float32Array, peer?: Float32Array) {
  const { meta } = samples();
  const total = roughnessValues.length * stride;
  if (values.length !== total || (peer && peer.length !== total)) {
    throw Error('Wrong G003 sample count');
  }
  const standard = emptyStats();
  const archive = emptyStats();
  const cross = peer ? emptyStats() : null;
  let nonFinite = 0;
  let negative = 0;
  let g2OverOne = 0;
  let maxReciprocityErr = 0;

  const rows = roughnessValues.map((r, ri) => {
    const base = ri * stride;
    for (let iv = 0; iv < angles.length; iv++) {
      for (let il = 0; il < angles.length; il++) {
        const i = base + iv * angles.length + il;
        const nv = at(meta, 3 * i);
        const nl = at(meta, 3 * i + 1);
        const rr = at(meta, 3 * i + 2);
        const v = at(values, i);
        if (!Number.isFinite(v)) {
          nonFinite++;
          continue;
        }
        if (v < 0) negative++;
        const g2 = 4 * nv * nl * v;
        if (g2 > 1 + 1e-5) g2OverOne++;
        recordError(standard, rr, nv, nl, v, reference(nv, nl, rr));
        recordError(archive, rr, nv, nl, v, legacyVisibility(nv, nl, rr));
        if (peer && cross) recordError(cross, rr, nv, nl, v, at(peer, i));

        // Symmetry / reciprocity check: V(nv, nl, r) == V(nl, nv, r).
        const sym = at(values, base + il * angles.length + iv);
        const symRel = Math.abs(v - sym) / Math.max(Math.abs(v), Math.abs(sym), 1e-12);
        if (symRel > maxReciprocityErr) maxReciprocityErr = symRel;
      }
    }
    const idxNormal = base + (angles.length - 1) * angles.length + (angles.length - 1);
    const idxGrazing = base + 0 * angles.length + 3; // nv=0.001, nl=0.01
    const idxBrass = base + 14 * angles.length + 14; // nv=0.5, nl=0.5
    return {
      r,
      normalV: at(values, idxNormal),
      grazingV: at(values, idxGrazing),
      expectedGrazingV: reference(0.001, 0.01, r),
      legacyGrazingV: legacyVisibility(0.001, 0.01, r),
      midV: at(values, idxBrass),
      expectedMidV: reference(0.5, 0.5, r),
      legacyMidV: legacyVisibility(0.5, 0.5, r),
    };
  });

  const valid = nonFinite === 0 && negative === 0 && g2OverOne === 0;
  const normalOk = rows.every((row) => Math.abs(row.normalV - 0.25) < 1e-6);
  const reciprocal = maxReciprocityErr < limits.relative;
  const matchesStandard =
    valid && normalOk && reciprocal && standard.relative.error < limits.relative;
  const matchesLegacy = valid && archive.relative.error < 1e-4;

  return {
    count: values.length,
    nonFinite,
    negative,
    g2OverOne,
    normalOk,
    reciprocal,
    maxReciprocityErr,
    matchesStandard,
    matchesLegacy,
    standard,
    archive,
    cross,
    rows,
  };
}
