export const WGSL_WATER_DETAIL = /* wgsl */ `
fn blendNormalsWhiteout(nBase:vec3f, nDetail:vec3f)->vec3f {
  return normalize(vec3f(
    nBase.x * nDetail.y + nDetail.x * nBase.y,
    max(nBase.y * nDetail.y, 0.001),
    nBase.z * nDetail.y + nDetail.z * nBase.y
  ));
}

// Asymmetric trochoidal wave slope: sharper crests & flatter troughs eliminate sinusoidal jelly humps
fn trochoidSlope(phase:f32)->f32 {
  return cos(phase + 0.36 * sin(phase)) * (1.0 + 0.36 * cos(phase));
}

fn evaluateWaveLayerNormal(p:vec2f, t:f32, amp:f32)->vec3f {
  let a1 = dot(p, vec2f(1.38, 0.92)) + t * 1.52;
  let a2 = dot(p, vec2f(-1.14, 1.76)) - t * 1.24;
  let a3 = dot(p, vec2f(2.24, -1.58)) + t * 1.94;
  let a4 = dot(p, vec2f(-2.52, -1.32)) - t * 1.68;
  let a5 = dot(p, vec2f(0.68, 2.86)) + t * 2.25;
  let s1 = trochoidSlope(a1) * 0.28;
  let s2 = trochoidSlope(a2) * 0.24;
  let s3 = trochoidSlope(a3) * 0.20;
  let s4 = trochoidSlope(a4) * 0.16;
  let s5 = trochoidSlope(a5) * 0.12;
  let dhx = s1 * 1.38 + s2 * (-1.14) + s3 * 2.24 + s4 * (-2.52) + s5 * 0.68;
  let dhz = s1 * 0.92 + s2 * 1.76 + s3 * (-1.58) + s4 * (-1.32) + s5 * 2.86;
  return normalize(vec3f(-dhx * amp, 1.0, -dhz * amp));
}

fn evaluateDetailWaveNormal(xz:vec2f,
  time:f32,
  scaleA:f32,
  scaleB:f32,
  scrollA:vec2f,
  scrollB:vec2f,
  strength:f32,
  camDist:f32)->vec3f {
  // Large slow undulation -> medium ripples -> subtle capillary detail with distance AA.
  let fadeB = exp(-camDist * 0.016);
  let fadeC = exp(-camDist * 0.06);
  let nA = evaluateWaveLayerNormal(xz * scaleA + scrollA * time, time * 0.72, strength * 0.125);
  let nB = evaluateWaveLayerNormal(
    xz * scaleB + scrollB * time,
    time * 1.16,
    strength * 0.08 * (0.28 + 0.72 * fadeB)
  );
  let nC = evaluateWaveLayerNormal(
    xz * (scaleB * 2.45) + (scrollA * 1.4 - scrollB * 0.9) * time,
    time * 1.72,
    strength * 0.042 * fadeC
  );
  return blendNormalsWhiteout(blendNormalsWhiteout(nA, nB), nC);
}

// Vlachos dual-phase flow-map advection: bends capillary ripples smoothly around river obstacles.
fn evaluateDualPhaseFlowNormal(
  xz:vec2f, time:f32, flowVec:vec2f, cycle:f32,
  scaleA:f32, scaleB:f32, scrollA:vec2f, scrollB:vec2f, strength:f32, camDist:f32
)->vec3f {
  let jitter = latticeNoise(xz * 0.22) * 0.28;
  let invC = 1.0 / max(cycle, 0.5);
  let p0 = fract(time * invC + jitter);
  let p1 = fract(time * invC + 0.5 + jitter);
  let w0 = abs(1.0 - 2.0 * p0);
  let n0 = evaluateDetailWaveNormal(xz - flowVec * ((p0 - 0.5) * cycle), time, scaleA, scaleB, scrollA * 0.35, scrollB * 0.35, strength, camDist);
  let n1 = evaluateDetailWaveNormal(xz - flowVec * ((p1 - 0.5) * cycle) + vec2f(1.37, 2.61), time, scaleA, scaleB, scrollA * 0.35, scrollB * 0.35, strength, camDist);
  let invGain = inverseSqrt(max(w0 * w0 + (1.0 - w0) * (1.0 - w0), 0.5));
  let bxz = mix(n1.xz, n0.xz, w0) * invGain;
  return normalize(vec3f(bxz.x, max(mix(n1.y, n0.y, w0), 0.25), bxz.y));
}

// Physical isotropic GGX micro-facet solar sparkle (crisp liquid sun glints, zero broad jelly sheen)
fn evaluateWaterSpecularGGX(N:vec3f, V:vec3f, L:vec3f, roughness:f32)->f32 {
  let H = normalize(V + L);
  let NdotV = max(dot(N, V), 0.001);
  let NdotL = max(dot(N, L), 0.0);
  let NdotH = max(dot(N, H), 0.0);
  let a = max(roughness * roughness, 0.0005);
  let a2 = a * a;
  let denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * denom * denom + 1e-6);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let gv = NdotV / (NdotV * (1.0 - k) + k);
  let gl = NdotL / (NdotL * (1.0 - k) + k);
  return min((D * gv * gl) / max(4.0 * NdotV * NdotL + 1e-4, 1e-4), 32.0) * NdotL;
}

// Schlick Fresnel for dielectric water: F0 ≈ 0.02 normal incidence, approaching 1 at grazing.
fn waterFresnelSchlick(cosTheta:f32, f0:f32)->f32 {
  let c = clamp(1.0 - cosTheta, 0.0, 1.0);
  let c2 = c * c;
  return f0 + (1.0 - f0) * c2 * c2 * c;
}

// Energy-conserving water specular lobe: Cook-Torrance GGX weighted by Fresnel F(V·H).
fn evaluateWaterSpecularFresnelGGX(N:vec3f, V:vec3f, L:vec3f, roughness:f32, f0:f32)->f32 {
  let H = normalize(V + L);
  let voh = max(dot(V, H), 0.0);
  return evaluateWaterSpecularGGX(N, V, L, roughness) * waterFresnelSchlick(voh, f0);
}

// Porous, aerated cellular seafoam lace (breaks up solid white bands into organic bubbles)
fn evaluateSeafoamNoise(xz:vec2f, scale:f32, time:f32)->f32 {
  let p = xz * max(scale, 0.05);
  let n1 = latticeNoise(p * 2.1 + vec2f(time * 0.20, -time * 0.14));
  let n2 = latticeNoise(p * 5.2 + vec2f(-time * 0.28, time * 0.24));
  let n3 = latticeNoise(p * 11.4 + vec2f(time * 0.36, time * 0.30));
  let fbm = n1 * 0.44 + n2 * 0.34 + n3 * 0.22;
  let pores = smoothstep(0.28, 0.72, n3);
  return smoothstep(0.36, 0.84, fbm) * (0.45 + 0.55 * pores);
}

`;
