/**
 * Modular GLSL ES 3.00 procedural optical surface chunks for Planar Water Refraction
 * (dual-layer scrolling ripple normals + caustics) and 3D Energy Shield Bubbles
 * (triplanar hexagonal honeycomb + animated scanwave) (ADR-0016).
 */

export const OPTICAL_SURFACE_CHUNK = `
vec3 evaluateWaterWaveNormal(vec3 worldPos, float scale, float phase, float strength, out float caustic) {
  float s = max(scale, 0.05);
  vec2 p = worldPos.xz * s;

  float p1 = dot(p, vec2(1.45, 0.92)) + phase * 1.9;
  float p2 = dot(p, vec2(-1.05, 1.88)) - phase * 1.45;
  float p3 = dot(p, vec2(2.35, -1.75)) + phase * 2.65;

  float dhx = cos(p1) * 1.45 * 0.46 + cos(p2) * (-1.05) * 0.34 + cos(p3) * 2.35 * 0.2;
  float dhz = cos(p1) * 0.92 * 0.46 + cos(p2) * 1.88 * 0.34 + cos(p3) * (-1.75) * 0.2;

  float amp = strength * 0.24;
  float cWave = sin(p1 * 1.35) * cos(p2 * 1.15) + 0.5 * sin(p3 * 1.25);
  caustic = pow(clamp(cWave * 0.5 + 0.5, 0.0, 1.0), 4.0);
  return normalize(vec3(-dhx * amp, 1.0, -dhz * amp));
}

float hexCellBorder(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s * 0.5;
  vec2 b = mod(p - s * 0.5, s) - s * 0.5;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 ap = abs(gv);
  float edgeDist = 0.5 - max(dot(ap, vec2(0.5, 0.8660254)), ap.x);
  return smoothstep(0.11, 0.018, edgeDist);
}

void evaluateShieldPattern(
  vec3 worldPos,
  vec3 N,
  float scale,
  float phase,
  out float hexLine,
  out float scanWave
) {
  float s = max(scale, 0.1) * 2.4;
  vec3 w = pow(abs(N), vec3(4.0));
  w /= max(w.x + w.y + w.z, 0.0001);
  float hx = hexCellBorder(worldPos.yz * s);
  float hy = hexCellBorder(worldPos.xz * s);
  float hz = hexCellBorder(worldPos.xy * s);
  hexLine = hx * w.x + hy * w.y + hz * w.z;
  scanWave = pow(sin(worldPos.y * 4.2 - phase * 3.6) * 0.5 + 0.5, 6.0);
}
`;
