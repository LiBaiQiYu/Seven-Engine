export const WGSL_SKY_NOISE = /* wgsl */ `
// Integer lattice hashing keeps wave crests stable across graphics APIs.
fn skyHash(p:vec2f)->f32{
  let cell=vec2u(vec2i(p));
  let n=cell.x*1597334677u+cell.y*3812015801u;
  let m=(n^(n>>16u))*2246822519u;
  return f32((m^(m>>13u))&65535u)/65535.0;
}
fn skyNoise(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let a=f*f*(3.0-2.0*f);
  return mix(mix(skyHash(i),skyHash(i+vec2f(1,0)),a.x),
             mix(skyHash(i+vec2f(0,1)),skyHash(i+vec2f(1,1)),a.x),a.y);
}
`;
