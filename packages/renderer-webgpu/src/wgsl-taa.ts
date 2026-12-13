export const WGSL_TAA = /* wgsl */ `
struct Params { inverse:mat4x4f, previous:mat4x4f, settings:vec4f }
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var src:texture_2d<f32>;
@group(0) @binding(3) var history:texture_2d<f32>;
@group(0) @binding(4) var depth:texture_depth_2d;
const LUMA=vec3f(0.2126,0.7152,0.0722);
@vertex fn vs_taa(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1);
}
fn bounded(p:vec2f)->vec2f{return clamp(p,vec2f(0.001),vec2f(0.999));}
fn encode(c:vec3f)->vec3f{
 let rgb=c/(1.0+dot(c,LUMA));
 return vec3f(dot(rgb,vec3f(0.25,0.5,0.25)),(rgb.r-rgb.b)*0.5,dot(rgb,vec3f(-0.25,0.5,-0.25)));
}
fn decode(c:vec3f)->vec3f{
 let t=c.x-c.z;
 let rgb=max(vec3f(t+c.y,c.x+c.z,t-c.y),vec3f(0));
 return rgb/max(1.0-dot(rgb,LUMA),0.005);
}
fn oldColor(p:vec2f)->vec3f{return textureSampleLevel(history,linearSampler,p,0).rgb;}
// Five bilinear taps approximate the Catmull-Rom kernel without the four corners.
fn reconstruct(p:vec2f,size:vec2f)->vec3f{
 let base=floor(p*size-0.5)+0.5;
 let f=p*size-base;
 let w0=f*(-0.5+f*(1.0-0.5*f));
 let w1=1.0+f*f*(-2.5+1.5*f);
 let w2=f*(0.5+f*(2.0-1.5*f));
 let w3=f*f*(-0.5+0.5*f);
 let w=w1+w2;
 let a=bounded((base-1.0)/size);
 let b=bounded((base+w2/w)/size);
 let c=bounded((base+2.0)/size);
 let row=oldColor(vec2f(a.x,b.y))*w0.x+oldColor(b)*w.x+oldColor(vec2f(c.x,b.y))*w3.x;
 let col=oldColor(vec2f(b.x,a.y))*w0.y+oldColor(vec2f(b.x,c.y))*w3.y;
 return max((row*w.y+col*w.x)/((w0.x+w.x+w3.x)*w.y+(w0.y+w3.y)*w.x),vec3f(0));
}
@fragment fn fs_taa(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let size=vec2f(textureDimensions(src));
 let uv=pos.xy/size;
 let sampleNow=textureLoad(src,vec2i(pos.xy),0);
 let rgb=max(sampleNow.rgb,vec3f(0));
 var nearest=textureLoad(depth,vec2i(pos.xy),0);
 var best=uv;
 for(var y=-1;y<=1;y++){
  for(var x=-1;x<=1;x++){
   if(x==0 && y==0){continue;}
   let p=bounded(uv+vec2f(f32(x),-f32(y))/size);
   let d=textureLoad(depth,vec2i(p*size),0);
   if(d<nearest){nearest=d;best=p;}
  }
 }
 let world=u.inverse*vec4f(best*vec2f(2,-2)+vec2f(-1,1),nearest,1);
 let prev=u.previous*vec4f(world.xyz/max(abs(world.w),1e-5),1);
 let velocity=best-(prev.xy/max(abs(prev.w),1e-5)*vec2f(0.5,-0.5)+0.5);
 let speed=length(velocity*size);
 if(u.settings.w>0.5){
  let vis=min(vec3f(abs(velocity)*48.0,speed*0.055),vec3f(1.8,1.8,1.2));
  return vec4f(vis+dot(rgb,LUMA)*0.22,1);
 }
 let p=uv-velocity;
 if(u.settings.z<0.5 || prev.w<=0.001 || any(p!=bounded(p))){return vec4f(rgb,sampleNow.a);}
 var m=vec3f(0);
 var m2=vec3f(0);
 for(var y=-1;y<=1;y++){
  for(var x=-1;x<=1;x++){
   let q=bounded(uv+vec2f(f32(x),-f32(y))/size);
   let c=encode(max(textureSampleLevel(src,linearSampler,q,0).rgb,vec3f(0)));
   m+=c;
   m2+=c*c;
  }
 }
 m/=9.0;
 let sigma=sqrt(max(m2/9.0-m*m,vec3f(0)));
 let delta=encode(reconstruct(p,size))-m;
 let n=abs(delta)/max(sigma*u.settings.y,vec3f(1e-4));
 let clipped=m+delta/max(1.0,max(n.x,max(n.y,n.z)));
 let weight=clamp(u.settings.x*clamp(1.0-speed*0.028,0.45,1.0),0.0,0.96);
 return vec4f(decode(mix(encode(rgb),clipped,weight)),sampleNow.a);
}
`;
