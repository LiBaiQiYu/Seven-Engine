export const WGSL_FOG_MARCH = /* wgsl */ `
fn visibility(p:vec3f)->f32{
 let count=i32(u.shadow.x);
 if(count==0){return 1.0;}
 let multi=count>1;
 var index=0;
 if(multi){
   let z= -dot(vec4f(p,1),u.row);
   for(var j=0;j<count-1;j++){if(z>u.splits[j]){index++;}}
 }
 let clip=u.lightVP[index]*vec4f(p,1);
 let q=clip.xyz/max(clip.w,0.0001)*0.5+0.5;
 let edge=select(0.003,0.004,multi);
 if(any(q.xy<=vec2f(edge))||any(q.xy>=vec2f(1.0-edge))||q.z<=0.0||q.z>=1.0){return 1.0;}
 let side=i32(textureDimensions(atlas).x)/select(1,2,multi);
 var uv=q.xy*f32(side);
 if(multi){uv=clamp(uv,vec2f(1),vec2f(f32(side)-1.0));}
 let pixel=vec2i(uv);
 let origin=vec2i(index%2,index/2)*side;
 let depth=textureLoad(atlas,origin+vec2i(pixel.x,side-1-pixel.y),0);
 let bias=max(u.shadow.y*1.6,0.0012)*(1.0+f32(index)*0.35);
 return select(0.0,1.0,q.z-bias<=depth);
}
fn phaseLobe(c:f32,g:f32)->f32{
 return (1.0-g*g)/(4.0*pow(max(1.0+g*g-2.0*g*c,0.001),1.5));
}
fn density(y:f32)->f32{
 let h=max(y-u.height.y,0.0);
 return u.height.x*mix(u.height.w,1.0,exp(-h/max(u.height.z,0.25)));
}
@fragment fn fs_march(i:Out)->@location(0) vec4f{
 let raw=textureLoad(halfDepth,vec2i(i.pos.xy),0).g;
 let eye=u.eye.xyz;
 let dir=normalize(world(i.uv,1.0)-eye);
 var hit=u.planes.y;
 if(raw<0.9998){hit=length(world(i.uv,raw)-eye);}
 let c=dot(dir,normalize(u.sun.xyz));
 let phase=min(mix(phaseLobe(c,u.phase.x),phaseLobe(c,u.phase.y),0.35),u.phase.z);
 let steps=clamp(i32(u.eye.w),0,48);
 let limit=min(hit,u.distance.x);
 let pixel=vec2f(i.pos.x,f32(textureDimensions(halfDepth).y)-i.pos.y);
 let jitter=fract(52.9829189*fract(dot(pixel,vec2f(0.06711056,0.00583715))));
 var start=0.0;
 var sum=vec3f(0);
 var trans=1.0;
 for(var j=0;j<steps;j++){
   let f=f32(j+1)/f32(steps);
   let end=limit*f*(0.35+0.65*f);
   let dt=max(end-start,0.0);
   let t=start+dt*(0.25+0.5*jitter);
   let p=eye+dir*t;
   var mult=1.0;
   var ambient=1.0;
   var tint=vec3f(1);
   for(var k=0;k<i32(u.shadow.z);k++){
     let v=u.volumes[k];
     let q=abs(p-v.center.xyz)/max(v.extent.xyz,vec3f(0.05));
     let r=select(max(q.x,max(q.y,q.z)),length(q),v.center.w>0.5);
     let inside=1.0-smoothstep(1.0-max(v.extent.w,0.05),1.0,r);
     if(inside>0.001){
       mult=max(mult,mix(1.0,v.scale.x,inside));
       ambient=min(ambient,mix(1.0,v.scale.y,inside));
       tint=mix(tint,v.tint.rgb,inside*0.72);
     }
   }
   let boost=mix(u.phase.w,1.0,smoothstep(5.0,max(u.distance.x*0.62,12.0),t));
   let direct=u.light.rgb*(u.light.w*u.distance.z*phase*boost*visibility(p));
   let scatter=(direct+u.fog.rgb*(u.distance.w*ambient))*tint;
   let passThrough=exp(-density(p.y)*mult*dt);
   sum+=trans*scatter*(1.0-passThrough);
   trans*=passThrough;
   start=end;
   if(trans<0.02){break;}
 }
 let farStart=select(0.0,limit,steps>0);
 let span=clamp(hit-farStart,0.0,130.0);
 if(span>0.01&&(u.distance.y>0.001||steps==0)){
   let y=eye.y+dir.y*(farStart+span*0.5);
   let through=exp(-density(y)*select(u.distance.y,1.0,steps==0)*span);
   let haze=u.fog.rgb*(0.52+u.distance.w)+u.light.rgb*(u.light.w*0.14*phase);
   sum+=trans*haze*(1.0-through);
   trans*=through;
 }
 return vec4f(max(sum,vec3f(0)),saturate(trans));
}
`;
