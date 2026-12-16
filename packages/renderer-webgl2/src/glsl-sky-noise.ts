export const GLSL_SKY_NOISE = /* glsl */ `
// Integer lattice hashing keeps wave crests stable across graphics APIs.
float skyHash(vec2 p){
  uvec2 cell=uvec2(ivec2(p));
  uint n=cell.x*1597334677u+cell.y*3812015801u;
  uint m=(n^(n>>16u))*2246822519u;
  return float((m^(m>>13u))&65535u)/65535.0;
}
float skyNoise(vec2 p){
  vec2 i=floor(p);
  vec2 f=fract(p);
  vec2 a=f*f*(3.0-2.0*f);
  return mix(mix(skyHash(i),skyHash(i+vec2(1,0)),a.x),
             mix(skyHash(i+vec2(0,1)),skyHash(i+vec2(1,1)),a.x),a.y);
}
`;
