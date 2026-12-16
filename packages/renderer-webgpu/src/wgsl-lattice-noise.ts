export const WGSL_LATTICE_NOISE = /* wgsl */ `
// Same signed grid, lowbias32 finalizer and exact 24-bit mapping as GLSL.
fn latticeHash(cell:vec2f)->f32 {
  let p = bitcast<vec2u>(vec2i(cell));
  var h = p.x * 0x9e3779b9u + p.y * 0x85ebca77u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return f32((h ^ (h >> 16u)) >> 8u) * (1.0 / 16777216.0);
}
fn latticeNoise(p:vec2f)->f32 {
  let i = floor(p);
  let k = smoothstep(vec2f(0),vec2f(1),fract(p));
  return mix(
    mix(latticeHash(i), latticeHash(i + vec2f(1,0)), k.x),
    mix(latticeHash(i + vec2f(0,1)), latticeHash(i + vec2f(1,1)), k.x),
    k.y
  );
}
`;
