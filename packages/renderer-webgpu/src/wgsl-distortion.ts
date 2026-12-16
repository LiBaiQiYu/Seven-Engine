import { WGSL_BLACK_HOLE } from './wgsl-black-hole';
import { surfaceEntries } from './wgsl-surface';
/** RG displacement, B capture, A ring. The second attachment accumulates plasma RGBA. */
export const WGSL_DISTORTION = /* wgsl */ `
@group(0) @binding(13) var depthSampler:sampler;
${WGSL_BLACK_HOLE}
${surfaceEntries('distortion')}
fn shade_distortion(input:VertexOut,front:bool)->SurfaceOut{
  if(u.splits.x>0.5){
    let uv=input.clip.xy/u.transition.zw;
    if(textureSampleLevel(atlas,depthSampler,uv,0)<input.clip.z-0.0005){discard;}
  }
  let n=normalize(select(-input.normal,input.normal,front));
  let v=normalize(u.camera.xyz-input.world);
  let nv=saturate(dot(n,v));
  let r=sqrt(max(0.0,1.0-nv*nv));
  let fade=1.0-smoothstep(0.22,1.0,r);
  if(fade<=0.001){discard;}
  if(u.shadow.x==0.0 && u.splits.z>0.001){return blackHole(input.world);}
  let strength=u.shadow.y;
  var offset=vec2f(0);
  var ring=0.0;
  if(u.shadow.x==2.0){
    let scale=max(u.shadow.w,0.1);
    let t=u.shadow.z;
    let p=input.world;
    let flow=p.y*(3.2*scale)-t*6.5;
    let a=sin(flow+(p.x+p.z)*(2.35*scale)*1.15);
    let b=cos(flow*1.73-(p.x-p.z)*(3.1*scale)+t*2.4);
    let c=sin(flow*2.6+(p.x*1.7+p.z*2.3)*scale);
    let edge=pow(nv,1.35)*(1.0-smoothstep(0.24,1.0,r));
    offset=vec2f(a*0.65+c*0.35,0.55*b+0.45*a)*(strength*0.024*edge);
    ring=(0.3+0.7*max(0.0,a*0.5+0.5))*edge*0.35;
  }else{
    let view=normalize((u.lightVP[0]*vec4f(n,0)).xyz);
    let radial=normalize(view.xy+vec2f(1e-5,0));
    if(u.shadow.x==1.0){
      let x=(r-0.76)*8.5;
      let crest=exp(-x*x);
      offset=radial*(crest*strength*0.055*fade);
      ring=crest*0.95*fade;
    }else{
      let tangent=vec2f(-radial.y,radial.x);
      offset=(-radial*strength*0.08+tangent*u.splits.y*0.03)*(fade*fade/(r*2.4+0.24));
      let x=(r-0.62)*8.5;
      ring=exp(-x*x)*0.85*fade;
    }
  }
  return SurfaceOut(vec4f(offset*vec2f(1,-1),0,ring),vec4f(0));
}
`;

export const WGSL_WARP = /* wgsl */ `
fn warpedUV(uv:vec2f)->vec2f{return clamp(uv,vec2f(0.001),vec2f(0.999));}
@fragment fn fs_warp(input:Out)->@location(0) vec4f{
  let field=textureSampleLevel(glow,linearSampler,input.uv,0);
  let offset=field.rg;
  var color=readColor(warpedUV(input.uv+offset));
  if(length(offset)>0.0002 && u.ring.w>0.001){
    color.r=readColor(warpedUV(input.uv+offset*(1.0+u.ring.w*0.26))).r;
    color.b=readColor(warpedUV(input.uv+offset*(1.0-u.ring.w*0.26))).b;
  }
  // Binding 4 carries the plasma attachment only in this pass.
  let plasma=textureSampleLevel(lutA,linearSampler,input.uv,0);
  color*=(1.0-saturate(field.b)*0.995)*(1.0-clamp(plasma.a,0.0,0.94)*0.82);
  return vec4f(color+max(plasma.rgb,vec3f(0))+u.ring.rgb*max(field.a,0.0),1);
}
`;
