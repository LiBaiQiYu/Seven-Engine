export const WGSL_SSR_RESOLVE = /* wgsl */ `
fn blur(uv:vec2f,axis:vec2f)->vec4f{
 let c=read(uv);
 let s=readSurface(uv);
 let radius=pow(saturate((s.b-0.06)/0.46),0.75)*u.resolve.x;
 if(radius<=0.15||s.a<=0.005){return c;}
 let dir=axis/vec2f(textureDimensions(src));
 let weights=array<f32,5>(0.24,0.21,0.14,0.075,0.03);
 let n=normal(s.rg);
 let z=linear(sceneDepth(uv));
 var sum=vec4f(c.rgb,1)*c.a*weights[0];
 var total=weights[0];
 for(var k=1;k<=4;k++){
   for(var sign=-1;sign<=1;sign+=2){
     let q=clamp(uv+dir*(f32(sign*k)*radius*0.42),vec2f(0.001),vec2f(0.999));
     let tap=read(q);
     let attr=readSurface(q);
     let w=weights[k]*pow(max(dot(n,normal(attr.rg)),0.0),10.0)*exp(-abs(z-linear(sceneDepth(q)))*2.2-abs(s.b-attr.b)*6.0);
     sum+=vec4f(tap.rgb,1)*tap.a*w;
     total+=w;
   }
 }
 return vec4f(select(vec3f(0),sum.rgb/max(sum.a,1e-4),sum.a>1e-4),sum.a/total);
}
@fragment fn fs_blur_x(i:Out)->@location(0) vec4f{return blur(i.uv,vec2f(1,0));}
@fragment fn fs_blur_y(i:Out)->@location(0) vec4f{return blur(i.uv,vec2f(0,1));}
@fragment fn fs_temporal(i:Out)->@location(0) vec4f{
 let curr=read(i.uv);
 if(u.resolve.y<=0.001){return curr;}
 let d=sceneDepth(i.uv);
 if(d>=0.9997){return vec4f(0);}
 let clip=u.previous*vec4f(world(i.uv,d),1);
 if(clip.w<=1e-4){return curr;}
 let uv=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
 if(any(uv<vec2f(0.002))||any(uv>vec2f(0.998))){return curr;}
 var lo=curr;var hi=curr;
 var a=vec4f(0);var b=vec4f(0);
 for(var y=-1;y<=1;y++){
   for(var x=-1;x<=1;x++){
     let p=i.uv+vec2f(vec2i(x,y))/vec2f(textureDimensions(src));
     let tap=read(clamp(p,vec2f(0.001),vec2f(0.999)));
     lo=min(lo,tap);hi=max(hi,tap);a+=tap;b+=tap*tap;
   }
 }
 let mean=a/9.0;
 let spread=sqrt(max(b/9.0-mean*mean,vec4f(0)))*1.05;
 let raw=textureSampleLevel(history,linearSampler,uv,0);
 let hist=clamp(raw,max(lo,mean-spread),min(hi,mean+spread));
 let luma=vec3f(0.3,0.59,0.11);
 let l=dot(curr.rgb,luma);let h=dot(raw.rgb,luma);
 let reject=saturate(abs(curr.a-raw.a)*1.65+abs(l-h)/max(max(l,h),0.22)*0.6);
 let motion=length((i.uv-uv)*vec2f(16,9));
 return mix(curr,hist,u.resolve.y*clamp(1.0-motion*0.65,0.2,1.0)*(1.0-reject*0.85));
}
@fragment fn fs_resolve(i:Out)->@location(0) vec4f{
 let ssr=textureSampleLevel(history,linearSampler,i.uv,0);
 if(u.resolve.w>0.5){return vec4f(ssr.rgb*ssr.a,1);}
 let color=read(i.uv).rgb;
 let s=readSurface(i.uv);
 let d=sceneDepth(i.uv);
 if(d>=0.9997||s.a<=0.005||ssr.a<=0.001){return vec4f(color,1);}
 let v=normalize(u.eye.xyz-world(i.uv,d));
 let t=1.0-saturate(dot(normal(s.rg),v));
 let f0=clamp(s.a,0.03,1.0);
 let f=f0+(max(1.0-s.b,f0)-f0)*t*t*t*t*t;
 let w=clamp(f*ssr.a*u.resolve.z,0.0,0.95);
 return vec4f(color*(1.0-w*mix(0.45,0.78,s.a))+ssr.rgb*w,1);
}
`;
