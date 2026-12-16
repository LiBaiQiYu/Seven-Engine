// G004 Cook-Torrance Metallic-Roughness BRDF & G005 Lambert Diffuse Float64 reference and analysis.

const PI = Math.PI;
export const limits = {
  relative: 5e-5,
  reciprocity: 1e-5,
  lambertIntegral: 5e-4,
} as const;

export const BRASS_BASE: readonly [number, number, number] = [0.92, 0.5, 0.14];

export interface BrdfTestCase {
  readonly id: string;
  readonly base: readonly [number, number, number];
  readonly metallic: number;
  readonly roughness: number;
  readonly thetaV: number;
  readonly phiV: number;
  readonly thetaL: number;
  readonly phiL: number;
}

// Canonical direction pairs testing reciprocity (V <-> L), dielectrics, semi-metallic brass, and metals.
export const BRDF_CASES: readonly BrdfTestCase[] = [
  // Dielectric (m = 0) at asymmetric angles (V != L) for strict reciprocity verification
  {
    id: 'diel-asym',
    base: [0.62, 0.28, 0.14],
    metallic: 0,
    roughness: 0.35,
    thetaV: 0.35,
    phiV: 0,
    thetaL: 0.95,
    phiL: 1.7,
  },
  // Semi-metallic radio brass (m = 0.84) off-peak where diffuse hue bug is dramatic
  {
    id: 'brass-offpeak',
    base: BRASS_BASE,
    metallic: 0.84,
    roughness: 0.29,
    thetaV: 0.2,
    phiV: 0,
    thetaL: 1.15,
    phiL: 0.9,
  },
  // Semi-metallic brass near specular peak
  {
    id: 'brass-peak',
    base: BRASS_BASE,
    metallic: 0.84,
    roughness: 0.29,
    thetaV: 0.55,
    phiV: 0,
    thetaL: 0.62,
    phiL: Math.PI - 0.08,
  },
  // Pure copper metal (m = 1) smooth
  {
    id: 'metal-smooth',
    base: [0.52, 0.21, 0.06],
    metallic: 1,
    roughness: 0.1,
    thetaV: 0.45,
    phiV: 0,
    thetaL: 0.48,
    phiL: Math.PI - 0.05,
  },
  // Pure white metal (m = 1) rough for G004 energy bound check
  {
    id: 'metal-rough',
    base: [1, 1, 1],
    metallic: 1,
    roughness: 0.75,
    thetaV: 0.25,
    phiV: 0,
    thetaL: 1.1,
    phiL: 2.3,
  },
  // White dielectric (m = 0) rough for G005 Lambert 1/pi check
  {
    id: 'lambert-white',
    base: [1, 1, 1],
    metallic: 0,
    roughness: 1,
    thetaV: 0.1,
    phiV: 0,
    thetaL: 0.8,
    phiL: 1.2,
  },
  // Mid-grey Lambert dielectric
  {
    id: 'lambert-mid',
    base: [0.5, 0.18, 0.04],
    metallic: 0,
    roughness: 1,
    thetaV: 0.2,
    phiV: 0,
    thetaL: 0.6,
    phiL: 0.7,
  },
  // Grazing asymmetric dielectric
  {
    id: 'diel-grazing',
    base: [0.85, 0.85, 0.85],
    metallic: 0,
    roughness: 0.5,
    thetaV: 1.35,
    phiV: 0,
    thetaL: 0.4,
    phiL: 2.6,
  },
];

export function dirFromAngles(theta: number, phi: number): readonly [number, number, number] {
  const s = Math.sin(theta);
  return [s * Math.cos(phi), Math.cos(theta), s * Math.sin(phi)];
}

function distributionGGX(ndoth: number, r: number) {
  const a = r * r;
  const a2 = a * a;
  const x = Math.min(Math.max(ndoth, 0), 1);
  const denom = (1 - x) * (1 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

function visibilitySmithGGX(nv: number, nl: number, r: number) {
  const a = r * r;
  const a2 = a * a;
  const ggxV = nl * Math.sqrt(nv * nv + a2 * (1 - nv) * (1 + nv));
  const ggxL = nv * Math.sqrt(nl * nl + a2 * (1 - nl) * (1 + nl));
  return 0.5 / Math.max(ggxV + ggxL, 1e-7);
}

function fresnelSchlick(x: number, f0: number) {
  const t = Math.min(Math.max(1 - x, 0), 1);
  const t2 = t * t;
  return f0 + (1 - f0) * (t2 * t2 * t);
}

/**
 * Evaluate direct Cook-Torrance + Lambert BRDF f(V, L) (in sr^-1, WITHOUT N.L factor).
 * mode = 'gltf2': exact glTF 2.0 dielectric-metallic linear blend (achromatic F_diel in diffuse).
 * mode = 'legacy': pre-fix Seven shortcut using colored metallic F(F0) in diffuse.
 */
export function evaluateBrdfF64(
  V: readonly [number, number, number],
  L: readonly [number, number, number],
  base: readonly [number, number, number],
  metallic: number,
  roughness: number,
  mode: 'gltf2' | 'legacy' = 'gltf2',
): [number, number, number] {
  const nl = Math.max(L[1], 0);
  if (nl <= 0) return [0, 0, 0];
  const nv = Math.max(V[1], 0.001);
  let hx = V[0] + L[0];
  let hy = V[1] + L[1];
  let hz = V[2] + L[2];
  const invH = 1 / Math.hypot(hx, hy, hz);
  hx *= invH;
  hy *= invH;
  hz *= invH;
  const nh = Math.max(hy, 0);
  const hv = Math.max(hx * V[0] + hy * V[1] + hz * V[2], 0);
  const d = distributionGGX(nh, roughness);
  const vis = visibilitySmithGGX(nv, nl, roughness);
  const fDiel = fresnelSchlick(hv, 0.04);

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const alb = base[c] ?? 0;
    const f0 = 0.04 * (1 - metallic) + alb * metallic;
    const f = fresnelSchlick(hv, f0);
    const spec = d * vis * f;
    const kD = (mode === 'legacy' ? 1 - f : 1 - fDiel) * (1 - metallic);
    const diff = (kD * alb) / PI;
    out[c] = diff + spec;
  }
  return out;
}

/**
 * Numerically integrate directional hemispherical reflectance R_dh(thetaV) = ∫_Ω f(V, L) cos(thetaL) dω.
 * Uses cosine-weighted quadrature for the smooth diffuse term and exact GGX NDF importance
 * quadrature (sampling H from D_GGX) for the specular term so even r = 0.04 converges cleanly.
 */
export function directionalHemisphericalReflectance(
  thetaV: number,
  base: readonly [number, number, number],
  metallic: number,
  roughness: number,
  mode: 'gltf2' | 'legacy' = 'gltf2',
  nU = 64,
  nPhi = 48,
): [number, number, number] {
  const V = dirFromAngles(thetaV, 0);
  const nv = Math.max(V[1], 0.001);
  const a = roughness * roughness;
  const a2 = a * a;
  const sum: [number, number, number] = [0, 0, 0];
  const du = 1 / nU;
  const dPhi = (2 * PI) / nPhi;
  const invCount = 1 / (nU * nPhi);

  // 1. Diffuse integral over upper hemisphere (u = cos^2(thetaL) => cos(thetaL) dω = 0.5 du dphi).
  if (metallic < 1) {
    for (let it = 0; it < nU; it++) {
      const u = (it + 0.5) * du;
      const cosL = Math.sqrt(u);
      const sinL = Math.sqrt(Math.max(1 - u, 0));
      const w = 0.5 * du * dPhi;
      for (let ip = 0; ip < nPhi; ip++) {
        const phi = (ip + 0.5) * dPhi;
        const lx = sinL * Math.cos(phi);
        const ly = cosL;
        const lz = sinL * Math.sin(phi);
        const hx = V[0] + lx;
        const hy = V[1] + ly;
        const hz = V[2] + lz;
        const invH = 1 / Math.hypot(hx, hy, hz);
        const hv = Math.max((hx * V[0] + hy * V[1] + hz * V[2]) * invH, 0);
        const fDiel = fresnelSchlick(hv, 0.04);
        for (let c = 0; c < 3; c++) {
          const alb = base[c] ?? 0;
          const f0 = 0.04 * (1 - metallic) + alb * metallic;
          const f = fresnelSchlick(hv, f0);
          const kD = (mode === 'legacy' ? 1 - f : 1 - fDiel) * (1 - metallic);
          sum[c] += ((kD * alb) / PI) * w;
        }
      }
    }
  }

  // 2. Specular integral via exact GGX inverse-CDF importance sampling of H:
  //    pdf(L) = D(N.H) * (N.H) / (4 * H.V), so (D * V_Smith * F * N.L) / pdf(L)
  //    = (4 * N.V * N.L * V_Smith) * F * (H.V) / (N.V * N.H) = G2 * F * (H.V) / (N.V * N.H).
  for (let iu = 0; iu < nU; iu++) {
    const u = (iu + 0.5) * du;
    const cos2H = (1 - u) / (1 + (a2 - 1) * u);
    const cosH = Math.sqrt(Math.max(cos2H, 0));
    const sinH = Math.sqrt(Math.max(1 - cos2H, 0));
    for (let ip = 0; ip < nPhi; ip++) {
      const phi = (ip + 0.5) * dPhi;
      const hx = sinH * Math.cos(phi);
      const hy = cosH;
      const hz = sinH * Math.sin(phi);
      const hv = hx * V[0] + hy * V[1] + hz * V[2];
      if (hv <= 0) continue;
      // L = 2*(V.H)*H - V
      const ly = 2 * hv * hy - V[1];
      if (ly <= 0) continue;
      const vis = visibilitySmithGGX(nv, ly, roughness);
      const g2 = 4 * nv * ly * vis;
      const jacobian = (g2 * hv) / Math.max(nv * hy, 1e-12);
      for (let c = 0; c < 3; c++) {
        const alb = base[c] ?? 0;
        const f0 = 0.04 * (1 - metallic) + alb * metallic;
        sum[c] += fresnelSchlick(hv, f0) * jacobian * invCount;
      }
    }
  }
  return sum;
}

export function lambertHemisphericalIntegral(albedo: number, missingPi = false, nTheta = 256) {
  let sum = 0;
  const du = 1 / nTheta;
  for (let it = 0; it < nTheta; it++) {
    const f = missingPi ? albedo : albedo / PI;
    sum += f * Math.PI * du;
  }
  return sum;
}

// Each BRDF_CASES entry is evaluated twice (forward (V,L) and swapped (L,V)) × 3 RGB channels = 6 floats/case.
export const FLOATS_PER_CASE = 6;

export function gpuSamples() {
  const count = BRDF_CASES.length * FLOATS_PER_CASE;
  // Pass (caseIdx, slotIdx) in pairs so shader evaluates exact case/direction/channel cleanly.
  const pairs = new Float32Array(count * 2);
  for (let i = 0; i < BRDF_CASES.length; i++) {
    for (let s = 0; s < FLOATS_PER_CASE; s++) {
      const idx = i * FLOATS_PER_CASE + s;
      pairs[2 * idx] = i;
      pairs[2 * idx + 1] = s;
    }
  }
  return { pairs };
}

export function analyzeBrdfReadback(values: Float32Array, peer?: Float32Array) {
  const expectedCount = BRDF_CASES.length * FLOATS_PER_CASE;
  if (values.length !== expectedCount || (peer && peer.length !== expectedCount)) {
    throw Error('Wrong G004/G005 readback length');
  }
  let nonFinite = 0;
  let negative = 0;
  let maxRelStandard = 0;
  let maxRelLegacy = 0;
  let maxReciprocity = 0;
  let maxPeerRel = 0;

  const rows = BRDF_CASES.map((tc, i) => {
    const V = dirFromAngles(tc.thetaV, tc.phiV);
    const L = dirFromAngles(tc.thetaL, tc.phiL);
    const refFwd = evaluateBrdfF64(V, L, tc.base, tc.metallic, tc.roughness, 'gltf2');
    const refRev = evaluateBrdfF64(L, V, tc.base, tc.metallic, tc.roughness, 'gltf2');
    const legFwd = evaluateBrdfF64(V, L, tc.base, tc.metallic, tc.roughness, 'legacy');
    const legRev = evaluateBrdfF64(L, V, tc.base, tc.metallic, tc.roughness, 'legacy');
    const baseIdx = i * FLOATS_PER_CASE;
    const actFwd = [values[baseIdx] ?? 0, values[baseIdx + 1] ?? 0, values[baseIdx + 2] ?? 0];
    const actRev = [values[baseIdx + 3] ?? 0, values[baseIdx + 4] ?? 0, values[baseIdx + 5] ?? 0];

    let caseRecip = 0;
    let caseStdRel = 0;
    let caseLegRel = 0;
    for (let c = 0; c < 3; c++) {
      const af = actFwd[c] ?? 0;
      const ar = actRev[c] ?? 0;
      const rf = refFwd[c] ?? 0;
      const rr = refRev[c] ?? 0;
      const lf = legFwd[c] ?? 0;
      const lr = legRev[c] ?? 0;
      for (const [act, ref, leg] of [
        [af, rf, lf],
        [ar, rr, lr],
      ] as const) {
        if (!Number.isFinite(act)) nonFinite++;
        if (act < 0) negative++;
        const relS = Math.abs(act - ref) / Math.max(Math.abs(ref), 1e-7);
        const relL = Math.abs(act - leg) / Math.max(Math.abs(leg), 1e-7);
        if (relS > caseStdRel) caseStdRel = relS;
        if (relL > caseLegRel) caseLegRel = relL;
      }
      const recip = Math.abs(af - ar) / Math.max(Math.abs(af), Math.abs(ar), 1e-7);
      if (recip > caseRecip) caseRecip = recip;
      if (peer) {
        for (let k = 0; k < 6; k++) {
          const a = values[baseIdx + k] ?? 0;
          const b = peer[baseIdx + k] ?? 0;
          const r = Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-7);
          if (r > maxPeerRel) maxPeerRel = r;
        }
      }
    }
    if (caseStdRel > maxRelStandard) maxRelStandard = caseStdRel;
    if (caseLegRel > maxRelLegacy) maxRelLegacy = caseLegRel;
    if (caseRecip > maxReciprocity) maxReciprocity = caseRecip;

    return {
      id: tc.id,
      actualForward: actFwd,
      actualSwapped: actRev,
      expectedStandard: refFwd,
      expectedLegacy: legFwd,
      reciprocityRelErr: caseRecip,
      standardRelErr: caseStdRel,
      legacyRelErr: caseLegRel,
    };
  });

  const valid = nonFinite === 0 && negative === 0;
  const reciprocal = maxReciprocity < limits.reciprocity;
  const matchesStandard = valid && reciprocal && maxRelStandard < limits.relative;
  const matchesLegacy = valid && reciprocal && maxRelLegacy < limits.relative;

  return {
    count: values.length,
    nonFinite,
    negative,
    reciprocal,
    maxReciprocity,
    maxRelStandard,
    maxRelLegacy,
    maxPeerRel: peer ? maxPeerRel : null,
    matchesStandard,
    matchesLegacy,
    rows,
  };
}
