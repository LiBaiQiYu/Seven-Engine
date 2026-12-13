/** ADR-0018. RG octahedral world normal, B perceptual roughness, A reflectivity. */
export const WGSL_SURFACE = /* wgsl */ `
struct SurfaceOut{
  @location(0) color:vec4f,
  @location(1) data:vec4f,
}
const neutralSurface=vec4f(0.5,0.5,1,0);
fn packSurface(n:vec3f,rough:f32,reflection:f32)->vec4f{
  var p=n.xy/max(dot(abs(n),vec3f(1)),1e-5);
  if(n.z<0.0){p=(1.0-abs(p.yx))*select(vec2f(-1),vec2f(1),p>=vec2f(0));}
  return vec4f(p*0.5+0.5,rough,reflection);
}
`;

// Keep single-target entry points so the compiler can eliminate unused surface math.
export function surfaceEntries(name: string, input = 'VertexOut') {
  return /* wgsl */ `
@fragment fn fs_${name}(i:${input},@builtin(front_facing) front:bool)->@location(0) vec4f{
  return shade_${name}(i,front).color;
}
@fragment fn fs_${name}_mrt(i:${input},@builtin(front_facing) front:bool)->SurfaceOut{
  return shade_${name}(i,front);
}
`;
}

export const WGSL_SURFACE_DEBUG = /* wgsl */ `
@fragment fn fs_surface(input:Out)->@location(0) vec4f{
  let s=textureSampleLevel(src,linearSampler,input.uv,0);
  let p=s.xy*2.0-1.0;
  let z=1.0-abs(p.x)-abs(p.y);
  let t=saturate(-z);
  let n=normalize(vec3f(p+select(vec2f(t),vec2f(-t),p>=vec2f(0)),z));
  return vec4f(select(vec3f(s.a,1.0-s.b,s.a),n*0.5+0.5,input.uv.x<0.5),1);
}
`;
