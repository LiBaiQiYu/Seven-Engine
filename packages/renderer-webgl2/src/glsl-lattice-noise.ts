export const GLSL_LATTICE_NOISE = /* glsl */ `
// Lowbias32 finalizer on signed grid coordinates. Use the high 24 bits
// so conversion to highp float is exact on both backends.
float latticeHash(vec2 cell) {
  highp uvec2 p = uvec2(ivec2(cell));
  highp uint h = p.x * 0x9e3779b9u + p.y * 0x85ebca77u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return float((h ^ (h >> 16u)) >> 8u) * (1.0 / 16777216.0);
}
float latticeNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 k = smoothstep(vec2(0.0), vec2(1.0), fract(p));
  return mix(
    mix(latticeHash(i), latticeHash(i + vec2(1, 0)), k.x),
    mix(latticeHash(i + vec2(0, 1)), latticeHash(i + vec2(1, 1)), k.x),
    k.y
  );
}
`;
