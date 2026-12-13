// Identical world-space field for the material and all shadow cascades.
export const WGSL_DISSOLVE = /* wgsl */ `
fn dissolveHash(cell:vec3f)->f32{
  let p=fract(cell*0.1031);
  let q=p+dot(p,p.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn dissolveNoise(p:vec3f)->f32{
  let i=floor(p);
  let f=fract(p);
  let w=f*f*(3.0-2.0*f);
  let a=mix(dissolveHash(i),dissolveHash(i+vec3f(1,0,0)),w.x);
  let b=mix(dissolveHash(i+vec3f(0,1,0)),dissolveHash(i+vec3f(1,1,0)),w.x);
  let c=mix(dissolveHash(i+vec3f(0,0,1)),dissolveHash(i+vec3f(1,0,1)),w.x);
  let d=mix(dissolveHash(i+vec3f(0,1,1)),dissolveHash(i+vec3f(1)),w.x);
  return mix(mix(a,b,w.y),mix(c,d,w.y),w.z);
}
fn dissolveDistance(world:vec3f,params:vec2f)->f32{
  let p=world*params.y;
  let field=dissolveNoise(p)*0.56+dissolveNoise(p*2.13+vec3f(2.7,-1.3,4.1))*0.29+
    dissolveNoise(p*4.37-vec3f(1.9,3.1,2.2))*0.15;
  return field-params.x;
}
`;
