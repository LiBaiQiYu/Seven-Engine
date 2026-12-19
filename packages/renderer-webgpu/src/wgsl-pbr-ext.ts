/**
 * WGSL PBR Material Extensions & Analytical RectAreaLight kernel (ADR-0103 parity with `pbr-ext-chunk.ts`).
 * Kept as a standalone tree-shakeable WGSL chunk so existing WebGPU `Uniforms` byte layouts stay untouched.
 */
export const WGSL_PBR_EXT_CHUNK = /* wgsl */ `
fn charlieD(roughness: f32, ndoth: f32) -> f32 {
  let invR = 1.0 / max(roughness, 0.045);
  let cos2h = ndoth * ndoth;
  let sin2h = max(1.0 - cos2h, 0.0078125);
  return (2.0 + invR) * pow(sin2h, invR * 0.5) / (2.0 * 3.14159265);
}

fn evalIridescenceTint(cosTheta: f32, ior: f32) -> vec3f {
  let f = saturate(1.0 - cosTheta);
  let phase = (ior * 1.45) * (1.0 - f * 0.55) * 6.2831853;
  return 0.5 + 0.5 * cos(phase + vec3f(0.0, 2.0943951, 4.1887902));
}

fn evaluateRectAreaLight(
  worldPos: vec3f,
  N: vec3f,
  V: vec3f,
  lPos: vec3f,
  halfW: f32,
  lDir: vec3f,
  halfH: f32,
  lRight: vec3f,
  colorRad: vec3f,
  intensity: f32,
  albedo: vec3f,
  roughness: f32,
  metallic: f32,
) -> vec3f {
  let R = reflect(-V, N);
  let lUp = normalize(cross(lDir, lRight));
  let toLight = lPos - worldPos;
  let denom = dot(R, lDir);
  var proj = toLight;
  if (abs(denom) > 1e-4) {
    let t = dot(toLight, lDir) / denom;
    if (t > 0.0) { proj = R * t - toLight; }
  }
  let uC = clamp(dot(proj, lRight), -halfW, halfW);
  let vC = clamp(dot(proj, lUp), -halfH, halfH);
  let closest = lPos + lRight * uC + lUp * vC;
  let Lvec = closest - worldPos;
  let distSq = max(dot(Lvec, Lvec), 0.05);
  let L = Lvec * inverseSqrt(distSq);
  let NdotL = max(dot(N, L), 0.0);
  let face = max(dot(-L, lDir), 0.0);
  let area = max(halfW * halfH * 4.0, 0.05);
  let rad = colorRad * (intensity * face * area / (distSq + area * 0.5));
  let H = normalize(V + L);
  let specPow = mix(96.0, 4.0, roughness * roughness);
  let spec = pow(max(dot(N, H), 0.0), specPow) * (specPow + 2.0) / 8.0;
  let F0 = mix(vec3f(0.04), albedo, metallic);
  return ((1.0 - metallic) * albedo * (1.0 / 3.14159265) + F0 * spec * 0.25) * rad * NdotL;
}
`;
