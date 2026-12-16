import { WGSL_KERR } from './wgsl-kerr';
export const WGSL_SINGULARITY = /* wgsl */ `
// Sample the sky at the deflected source position, before foreground compositing.
fn starLayer(p:vec2f,scale:f32)->f32{
  let cell=floor(p*scale);
  let seed=skyHash(cell);
  let delta=fract(p*scale)-0.2-0.6*vec2f(skyHash(cell+3.0),skyHash(cell+8.0));
  let dist=dot(delta,delta);
  return smoothstep(0.54,1.0,seed)*(exp(-dist*820.0)+0.049*exp(-dist*66.0));
}
fn deepSpace(p:vec2f)->vec3f{
  let q=vec2f(p.x,p.y-0.29*p.x);
  let fog=skyNoise(q*3.7)+0.52*skyNoise(q*9.3)+0.24*skyNoise(q*24.0)+0.11*skyNoise(q*76.0);
  let band=abs(q.y-0.15+0.17*(fog-1.0));
  let gas=exp(-band*8.8)*fog*fog;
  let stars=starLayer(p,17.0)+0.27*starLayer(p+0.38,38.0);
  let tint=mix(vec3f(0.015,0.061,0.23),vec3f(0.13,0.026,0.16),skyNoise(q*4.0));
  return vec3f(0.0013,0.003,0.014)+gas*tint+vec3f(0.57,0.8,1.0)*stars;
}
fn diskCell(i:i32,j:i32)->f32{
  let index=clamp(i,0,23)*64+(j&63);
  let word=index/3;
  let bits=u32(u.disk[word/4][word%4]);
  return f32((bits>>u32(8*(index%3)))&255u)/255.0;
}
fn gasDensity(radius:f32,az:f32)->f32{
  if(u.travel.z<0.5){return 0.45;}
  let fi=8.0*(radius-1.0)-0.5;
  let fj=az*10.18591636;
  let i=i32(floor(fi));
  let j=i32(floor(fj));
  return mix(mix(diskCell(i,j),diskCell(i,j+1),fract(fj)),
             mix(diskCell(i+1,j),diskCell(i+1,j+1),fract(fj)),fract(fi));
}
// Evaluate surface emission only at actual intersections with the equatorial sheet.
fn diskHit(inv:f32,az:f32,time:f32)->vec3f{
  let radius=1.0/max(6.0*inv,0.001);
  if(radius<=1.0 || radius>=4.0){return vec3f(0.0);}
  let density=gasDensity(radius,az);
  let a=az-0.62*time+2.8*log(radius);
  let xy=vec2f(cos(a),sin(a))*radius;
  let grain=skyNoise(xy*4.3);
  let filament=skyNoise(vec2f(25.0*radius+grain*1.8,xy.y*1.9));
  let mask=smoothstep(1.0,1.15,radius)*(1.0-smoothstep(2.35,4.0,radius));
  let hot=exp(-1.3*(radius-1.0));
  let beam=1.0-0.45*cos(az)/sqrt(radius);
  let emission=mask*beam*(0.245+hot)*density*(0.45+1.4*grain+3.9*filament*filament);
  return emission*mix(vec3f(1.0,0.155,0.035),vec3f(1.4,0.91,0.43),hot);
}
// Each annulus carries sparse, elongated grains at its own circular orbital speed.
// Lane centres are stable, so the velocity gradient cannot shear individual grains.
fn orbitalDust(p:vec2f,time:f32)->vec3f{
  let plane=vec2f(p.x,p.y*2.9);
  let distanceToAxis=length(plane);
  if(distanceToAxis<1.42 || distanceToAxis>4.85 || (p.y>0.0 && length(p)<1.02)){
    return vec3f(0.0);
  }
  let lane=floor(distanceToAxis*11.0);
  let seed=skyHash(vec2f(lane,13.0));
  let orbit=(lane+0.5)/11.0;
  let angle=atan2(plane.y,plane.x)-time*2.4/(orbit*sqrt(orbit));
  let phase=fract(angle*1.27323954+seed*31.0);
  let across=(distanceToAxis-orbit)*11.0;
  let along=(phase-0.5)*(11.0+31.0*seed);
  let grain=exp(-across*across*48.0-along*along*2.0);
  let fade=smoothstep(1.42,2.0,distanceToAxis)*(1.0-smoothstep(3.1,4.85,distanceToAxis));
  return vec3f(1.4,0.65,0.19)*fade*grain*(0.28+seed);
}
${WGSL_KERR}
fn singularity(ndc:vec2f,lens:vec4f,flow:vec4f)->vec3f{
  let screen=ndc*vec2f(lens.x,1.0)*0.5;
  let origin=vec2f((lens.y-0.5)*lens.x,0.5-lens.z);
  let rad=max(lens.w,0.0001);
  let v=(screen-origin)/rad;
  let r=length(v);
  let c=cos(flow.x);
  let s=sin(flow.x);
  let p=vec2f(v.x*c+v.y*s,v.y*c-v.x*s);
  if(u.travel.z>1.5){return kerrSky(p,screen,flow,u.travel.w);}
  // Schwarzschild null geodesic, G=M=c=1. At infinity u=1/R=0,
  // du/dphi=1/b. Critical impact parameter b=3 sqrt(3).
  let dir=p/max(r,0.00001);
  let stepAngle=0.075;
  var inv=0.0;
  var slope=1.0/(5.196152423*max(0.0001,r));
  var phi=0.0;
  var crossing=atan2(0.18,-0.9836666*dir.y);
  var disk=vec3f(0.0);
  var transmission=1.0;
  var escaped=0.0;
  for(var k=0;k<168;k++){
    // Classical fourth-order Runge-Kutta for u''=3u^2-u.
    let b1=inv*(3.0*inv-1.0);
    let u2=inv+0.5*stepAngle*slope;
    let v2=slope+0.5*stepAngle*b1;
    let b2=u2*(3.0*u2-1.0);
    let u3=inv+0.5*stepAngle*v2;
    let v3=slope+0.5*stepAngle*b2;
    let b3=u3*(3.0*u3-1.0);
    let u4=inv+stepAngle*v3;
    let v4=slope+stepAngle*b3;
    let b4=u4*(3.0*u4-1.0);
    let nextInv=inv+(stepAngle/6.0)*(slope+2.0*v2+2.0*v3+v4);
    slope+=(stepAngle/6.0)*(b1+2.0*b2+2.0*b3+b4);
    if(phi+stepAngle>=crossing){
      let hit=mix(inv,nextInv,(crossing-phi)/stepAngle);
      if(hit>0.04166666 && hit<0.16666667){
        let az=atan2(0.18*dir.y*sin(crossing)-0.9836666*cos(crossing),dir.x*sin(crossing));
        disk+=transmission*diskHit(hit,az,flow.y);
        transmission*=1.0-0.65*smoothstep(1.0,1.15,1.0/(6.0*hit))*(1.0-smoothstep(2.35,4.0,1.0/(6.0*hit)));
      }
      crossing+=3.14159265;
    }
    if(nextInv<=0.0){
      phi+=stepAngle*inv/(inv-nextInv);
      escaped=1.0;
      break;
    }
    if(nextInv>=0.5){break;}
    inv=nextInv;
    phi+=stepAngle;
  }
  let deflection=(phi-3.14159265)*clamp(flow.w,0.0,1.0);
  let src=screen-v*(0.38*sin(deflection)/max(r,0.001))+vec2f(flow.z,0.21*(1.0-cos(deflection)));
  let night=deepSpace(src);
  let halo=vec3f(0.17,0.045,0.014)*exp(-abs(r-1.04)*3.1);
  let ring=vec3f(1.9,1.25,0.68)*(exp(-abs(r-1.0)*94.0)+0.32*exp(-abs(r-1.04)*34.0));
  let background=mix(vec3f(0.00032,0.0004,0.0014),night+halo,escaped)+ring;
  return background+disk+orbitalDust(p,flow.y)*0.67;
}
`;
