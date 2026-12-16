import { GLSL_KERR } from './glsl-kerr';
export const GLSL_SINGULARITY = /* glsl */ `
// Sample the sky at the deflected source position, before foreground compositing.
float starLayer(vec2 p,float scale){
  vec2 cell=floor(p*scale);
  float seed=skyHash(cell);
  vec2 delta=fract(p*scale)-0.2-0.6*vec2(skyHash(cell+3.0),skyHash(cell+8.0));
  float dist=dot(delta,delta);
  return smoothstep(0.54,1.0,seed)*(exp(-dist*820.0)+0.049*exp(-dist*66.0));
}
vec3 deepSpace(vec2 p){
  vec2 q=vec2(p.x,p.y-0.29*p.x);
  float fog=skyNoise(q*3.7)+0.52*skyNoise(q*9.3)+0.24*skyNoise(q*24.0)+0.11*skyNoise(q*76.0);
  float band=abs(q.y-0.15+0.17*(fog-1.0));
  float gas=exp(-band*8.8)*fog*fog;
  float stars=starLayer(p,17.0)+0.27*starLayer(p+0.38,38.0);
  vec3 tint=mix(vec3(0.015,0.061,0.23),vec3(0.13,0.026,0.16),skyNoise(q*4.0));
  return vec3(0.0013,0.003,0.014)+gas*tint+vec3(0.57,0.8,1.0)*stars;
}
float diskCell(int i,int j){
  int index=clamp(i,0,23)*64+(j&63);
  int word=index/3;
  uint bits=uint(u_disk[word/4][word%4]);
  return float((bits>>uint(8*(index%3)))&255u)/255.0;
}
float gasDensity(float radius,float az){
  if(u_hasDisk==0){return 0.45;}
  float fi=8.0*(radius-1.0)-0.5;
  float fj=az*10.18591636;
  int i=int(floor(fi));
  int j=int(floor(fj));
  return mix(mix(diskCell(i,j),diskCell(i,j+1),fract(fj)),
             mix(diskCell(i+1,j),diskCell(i+1,j+1),fract(fj)),fract(fi));
}
// Evaluate surface emission only at actual intersections with the equatorial sheet.
vec3 diskHit(float inv,float az,float time){
  float radius=1.0/max(6.0*inv,0.001);
  if(radius<=1.0 || radius>=4.0){return vec3(0.0);}
  float density=gasDensity(radius,az);
  float a=az-0.62*time+2.8*log(radius);
  vec2 xy=vec2(cos(a),sin(a))*radius;
  float grain=skyNoise(xy*4.3);
  float filament=skyNoise(vec2(25.0*radius+grain*1.8,xy.y*1.9));
  float mask=smoothstep(1.0,1.15,radius)*(1.0-smoothstep(2.35,4.0,radius));
  float hot=exp(-1.3*(radius-1.0));
  float beam=1.0-0.45*cos(az)/sqrt(radius);
  float emission=mask*beam*(0.245+hot)*density*(0.45+1.4*grain+3.9*filament*filament);
  return emission*mix(vec3(1.0,0.155,0.035),vec3(1.4,0.91,0.43),hot);
}
// Each annulus carries sparse, elongated grains at its own circular orbital speed.
// Lane centres are stable, so the velocity gradient cannot shear individual grains.
vec3 orbitalDust(vec2 p,float time){
  vec2 plane=vec2(p.x,p.y*2.9);
  float distanceToAxis=length(plane);
  if(distanceToAxis<1.42 || distanceToAxis>4.85 || (p.y>0.0 && length(p)<1.02)){
    return vec3(0.0);
  }
  float lane=floor(distanceToAxis*11.0);
  float seed=skyHash(vec2(lane,13.0));
  float orbit=(lane+0.5)/11.0;
  float angle=atan(plane.y,plane.x)-time*2.4/(orbit*sqrt(orbit));
  float phase=fract(angle*1.27323954+seed*31.0);
  float across=(distanceToAxis-orbit)*11.0;
  float along=(phase-0.5)*(11.0+31.0*seed);
  float grain=exp(-across*across*48.0-along*along*2.0);
  float fade=smoothstep(1.42,2.0,distanceToAxis)*(1.0-smoothstep(3.1,4.85,distanceToAxis));
  return vec3(1.4,0.65,0.19)*fade*grain*(0.28+seed);
}
${GLSL_KERR}
vec3 singularity(vec2 ndc,vec4 lens,vec4 flow){
  vec2 screen=ndc*vec2(lens.x,1.0)*0.5;
  vec2 origin=vec2((lens.y-0.5)*lens.x,0.5-lens.z);
  float rad=max(lens.w,0.0001);
  vec2 v=(screen-origin)/rad;
  float r=length(v);
  float c=cos(flow.x);
  float s=sin(flow.x);
  vec2 p=vec2(v.x*c+v.y*s,v.y*c-v.x*s);
  if(u_hasDisk==2){return kerrSky(p,screen,flow,u_spin);}
  // Schwarzschild null geodesic, G=M=c=1. At infinity u=1/R=0,
  // du/dphi=1/b. Critical impact parameter b=3 sqrt(3).
  vec2 dir=p/max(r,0.00001);
  float stepAngle=0.075;
  float inv=0.0;
  float slope=1.0/(5.196152423*max(0.0001,r));
  float phi=0.0;
  float crossing=atan(0.18,-0.9836666*dir.y);
  vec3 disk=vec3(0.0);
  float transmission=1.0;
  float escaped=0.0;
  for(int k=0;k<168;k++){
    // Classical fourth-order Runge-Kutta for u''=3u^2-u.
    float b1=inv*(3.0*inv-1.0);
    float u2=inv+0.5*stepAngle*slope;
    float v2=slope+0.5*stepAngle*b1;
    float b2=u2*(3.0*u2-1.0);
    float u3=inv+0.5*stepAngle*v2;
    float v3=slope+0.5*stepAngle*b2;
    float b3=u3*(3.0*u3-1.0);
    float u4=inv+stepAngle*v3;
    float v4=slope+stepAngle*b3;
    float b4=u4*(3.0*u4-1.0);
    float nextInv=inv+(stepAngle/6.0)*(slope+2.0*v2+2.0*v3+v4);
    slope+=(stepAngle/6.0)*(b1+2.0*b2+2.0*b3+b4);
    if(phi+stepAngle>=crossing){
      float hit=mix(inv,nextInv,(crossing-phi)/stepAngle);
      if(hit>0.04166666 && hit<0.16666667){
        float az=atan(0.18*dir.y*sin(crossing)-0.9836666*cos(crossing),dir.x*sin(crossing));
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
  float deflection=(phi-3.14159265)*clamp(flow.w,0.0,1.0);
  vec2 src=screen-v*(0.38*sin(deflection)/max(r,0.001))+vec2(flow.z,0.21*(1.0-cos(deflection)));
  vec3 night=deepSpace(src);
  vec3 halo=vec3(0.17,0.045,0.014)*exp(-abs(r-1.04)*3.1);
  vec3 ring=vec3(1.9,1.25,0.68)*(exp(-abs(r-1.0)*94.0)+0.32*exp(-abs(r-1.04)*34.0));
  vec3 background=mix(vec3(0.00032,0.0004,0.0014),night+halo,escaped)+ring;
  return background+disk+orbitalDust(p,flow.y)*0.67;
}
`;
