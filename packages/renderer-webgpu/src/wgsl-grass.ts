/** ADR-0061. Shares camera, lighting, shadow, probe and overlay bindings with PBR. */
export const WGSL_GRASS = /* wgsl */ `
struct GrassMotion {
 direction:vec4f, gust:vec4f, impulses:array<vec4f,2>, pulse:vec4f,
 controls:vec4f, spheres:array<vec4f,8>,
}
@group(0) @binding(19) var<uniform> grass:GrassMotion;
struct BladeOut {
 @builtin(position) clip:vec4f,
 @location(0) world:vec3f,
 @location(1) normal:vec3f,
 @location(2) traits:vec3f,
}
fn yawRotate(p:vec3f,c:f32,s:f32)->vec3f{
 return vec3f(p.x*c-p.z*s,p.y,p.x*s+p.z*c);
}
@vertex fn vs_grass(@location(0) pos:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,
 @location(3) placement:vec4f,@location(4) shape:vec4f)->BladeOut{
 let h=saturate(uv.y);
 let height=shape.x;
 let base=placement.xyz;
 let c=cos(placement.w);
 let s=sin(placement.w);
 let local=vec3f(pos.x*shape.y,pos.y*height,(pos.z+h*h*shape.w*0.28)*height);
 let n=normalize(yawRotate(normal,c,s));
 let dir=normalize(grass.direction.xyz+vec3f(0.0001,0,0)).xz;
 let side=vec2f(-dir.y,dir.x);
 let speed=grass.gust.x;
 let t=grass.gust.w;
 let along=dot(base.xz,dir);
 let across=dot(base.xz,side);
 let a=sin(along*0.32-t*(2.1+speed*0.34)*grass.gust.z+cos(across*0.24-t*0.9));
 let b=sin(along*0.85+across*0.62-t*(3.6+speed*0.42));
 let gust=(0.48+0.52*a)*(1.0+grass.gust.y*0.55)+0.16*b;
 let amp=min(height*0.82,speed*0.075*grass.direction.w*height);
 var bend=dir*(amp*gust)+side*(amp*0.22*b);
 for(var i=0;i<2;i++){
   let p=grass.impulses[i];
   let strength=grass.pulse[2*i];
   if(p.w<=0.05||strength<=0.001){continue;}
   let d=base.xz-p.xz;
   let dist=length(d);
   if(dist>=p.w||dist<=0.0001){continue;}
   let progress=grass.pulse[2*i+1];
   let x=(dist-progress*p.w)/max(p.w*0.26,0.25);
   bend+=d/dist*(strength*exp(-x*x)*(1.0-progress)*height*0.16);
 }
 var trampled=0.0;
 for(var i=0;i<i32(grass.controls.x);i++){
   let p=grass.spheres[i];
   if(p.w<=0.02){continue;}
   let d=base-p.xyz;
   let dist=length(d.xz);
   let mask=1.0-smoothstep(p.w*0.65,p.w*1.9,abs(d.y));
   if(dist>=p.w||mask<=0.001){continue;}
   let push=pow(1.0-dist/p.w,1.45)*mask;
   var radial=vec2f(c,s);
   if(dist>0.0001){radial=d.xz/dist;}
   bend+=radial*(push*height*1.05);
   trampled=max(trampled,push);
 }
 let distanceXZ=length(bend);
 let extent=min(distanceXZ,height*0.92);
 var shift=vec2f(0);
 if(distanceXZ>0.0001){shift=bend*(extent/distanceXZ);}
 let drop=height-sqrt(max(0.04,height*height-extent*extent*0.85));
 let world=base+yawRotate(local,c,s)+vec3f(shift.x,-drop,shift.y)*pow(h,1.85);
 let tilted=normalize(n+vec3f(shift.x*0.45,0.55+(1.0-h)*0.35,shift.y*0.45));
 return BladeOut(u.vp*vec4f(world,1),world,tilted,vec3f(h,shape.z,trampled));
}

fn shade_grass(i:BladeOut,front:bool)->SurfaceOut{
 let n=normalize(select(-i.normal,i.normal,front));
 let v=normalize(u.camera.xyz-i.world);
 let l=normalize(u.sun.xyz);
 let h=saturate(i.traits.x);
 let tint=mix(vec3f(0.86,0.96,0.84),vec3f(1.16,1.04,0.78),i.traits.y);
 let albedo=mix(u.base.rgb,u.params.rgb*tint,pow(h,0.78));
 let ao=mix(0.32,1.0,pow(h,0.65))*mix(1.0,0.82,i.traits.z*(1.0-h));
 let nl=dot(n,l);
 let shadow=visibility(i.world,vec3f(0,1,0),max(nl,0.25))*worldCloudShadow(i.world,l);
 let rough=u.base.w;
 let spec=pow(max(dot(n,normalize(l+v)),0.0),mix(18.0,56.0,1.0-rough))*0.14*h;
 let direct=(albedo*saturate((nl+0.42)/1.42)+spec)*u.light.rgb*(u.sun.w*shadow);
 let back=pow(saturate(dot(v,-normalize(l+n*0.32))),3.0);
 let sss=u.emission.rgb*u.light.rgb*(back*u.params.w*u.sun.w*h*(0.28+0.72*shadow));
 var ambient=mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5)*u.sky.w;
 if(lights.grid.w>0.5){ambient=probeGi(i.world,n).rgb;}
 let rgb=applyWorldOverlay(ambient*albedo*ao+direct+sss,i.world);
 return SurfaceOut(vec4f(encode(rgb),1),packSurface(n,rough,0.05));
}
`;
