export const WGSL_PROBES = /* wgsl */ `
@group(0) @binding(16) var probes:texture_2d<f32>;

// Evaluate each corner before interpolation. Clamp only the final irradiance.
fn probeCorner(cell:vec3i,n:vec3f)->vec4f{
 let p=vec2i(cell.x*4,cell.y+cell.z*i32(lights.grid.y));
 let a=textureLoad(probes,p,0);
 let b=textureLoad(probes,p+vec2i(1,0),0);
 let c=textureLoad(probes,p+vec2i(2,0),0);
 let d=textureLoad(probes,p+vec2i(3,0),0);
 let l0=a.rgb*a.rgb*6.0;
 let x=(vec3f(a.a,b.rg)-0.5)*12.0;
 let y=(vec3f(b.ba,c.r)-0.5)*12.0;
 let z=(c.gba-0.5)*12.0;
 let l2=(d.rgb-0.5)*12.0;
 return vec4f(l0+x*n.x+y*n.y+z*n.z+l2*(3.0*n.y*n.y-1.0),d.a);
}
fn probeGi(pos:vec3f,n:vec3f)->vec4f{
 let last=lights.grid.xyz-1.0;
 let p=saturate((pos-lights.giMin.xyz)*lights.giScale.xyz)*last;
 let lo=vec3i(floor(p));
 let f=fract(p);
 var sum=vec4f(0);
 for(var i=0;i<8;i++){
  let offset=vec3i(i&1,(i>>1u)&1,(i>>2u)&1);
  let w=select(1.0-f,f,offset==vec3i(1));
  sum+=probeCorner(min(lo+offset,vec3i(last)),n)*(w.x*w.y*w.z);
 }
 return vec4f(max(sum.rgb,vec3f(0))*lights.giMin.w,mix(1.0,saturate(sum.a),lights.giScale.w));
}
`;
