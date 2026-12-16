export const GLSL_SKYSCAPE = /* glsl */ `
// Spherical cloud lobes integrated analytically along the view ray.
// The z chord controls optical depth and the entry normal controls lighting.
float airHash(vec2 lattice){
  vec2 v=fract(lattice*vec2(0.103515625,0.134765625));
  float n=dot(v,vec2(27.5,13.25));
  return fract(n*(n+0.125));
}
float airNoise(vec2 p){
  vec2 q=floor(p);
  vec2 f=fract(p);
  vec2 w=f*f*(3.0-2.0*f);
  return mix(mix(airHash(q),airHash(q+vec2(1.0,0.0)),w.x),
             mix(airHash(q+vec2(0.0,1.0)),airHash(q+vec2(1.0,1.0)),w.x),w.y);
}
vec3 airBank(vec3 behind, vec2 p, vec2 sun, float travel, float time, float scale, float seed, float cover, float veil){
  vec2 q=p/scale+vec2(travel+seed,-0.123);
  float cell=floor(q.x+0.5);
  float base=airHash(vec2(cell,seed));
  float loft=airHash(vec2(cell,seed+4.0));
  float size=smoothstep(0.28,0.91,base+cover-0.44);
  vec2 local=vec2(q.x-cell,q.y-0.072*loft);
  if(size<0.005 || local.y>0.45 || local.y< -0.16){return behind;}
  vec2 field=q*19.0+vec2(0.0,-time*0.067);
  float rough=(airNoise(field)-0.5)*0.055+(airNoise(field*2.47)-0.5)*0.025+(airNoise(field*6.3)-0.5)*0.012;
  float depth=0.0;
  float shade=0.0;
  float rim=0.0;
  vec3 lightDir=normalize(vec3(clamp((sun.x-p.x)*2.0,-1.0,1.0),0.85,0.28));
  for(int i=0;i<7;i++){
    float k=float(i);
    float r=airHash(vec2(cell+12.0,k+seed));
    float x=(k-3.0)*0.107;
    float crown=1.0-abs(x)*2.3;
    float radius=(0.062+0.117*r*crown)*size;
    float y=(0.024+0.14*r*crown)*size+0.007*sin(time*0.58+k);
    vec2 d=local-vec2(x,y);
    float h=radius+rough;
    float chord=h*h-dot(d,d);
    if(chord>0.0 && h>0.0){
      float z=sqrt(chord);
      float lit=dot(vec3(d,z),lightDir)/h;
      float weight=smoothstep(0.0,0.074,z);
      shade=mix(shade,0.32+0.29*lit+0.36*smoothstep(-0.05,0.18,local.y)+rough*2.1,weight);
      rim=max(rim,lit);
      depth+=z;
    }
  }
  float opacity=(1.0-exp(-depth*27.0))*veil*smoothstep(-0.054,0.026,local.y+rough*0.55);
  vec3 cold=vec3(0.26,0.46,0.7);
  vec3 warm=vec3(1.14,1.07,0.96);
  vec3 scatter=mix(cold,warm,smoothstep(0.06,0.84,shade));
  vec3 cloud=scatter+vec3(0.24,0.19,0.12)*smoothstep(0.72,1.0,rim);
  return mix(behind,cloud,opacity);
}
vec3 skyscape(vec2 p,vec2 sun,float time,float drift,vec3 haze,vec3 sky,float coverage){
  float distanceSun=length(p-sun);
  float elevation=max(0.0,p.y);
  float falloff=1.0-exp(-elevation*6.8);
  vec3 glow=vec3(1.0,0.81,0.49);
  vec3 background=mix(haze,sky,falloff)+glow*(0.36*exp(-distanceSun*6.0));
  float cover=clamp(coverage,0.0,1.0);
  float travel=drift*0.38+time*0.009;
  vec3 result=background;
  if(cover>0.0){
    float fade=smoothstep(0.0,0.23,cover)*smoothstep(0.0,0.043,elevation);
    vec2 streak=vec2((p.x+travel*0.29)*4.6,p.y*49.0+p.x*1.5);
    float wisp=smoothstep(0.47,0.92,airNoise(streak)*0.7+airNoise(streak*2.4)*0.3);
    vec3 high=mix(background,vec3(0.96,0.98,1.0),0.31*wisp*fade*cover);
    vec3 farBank=airBank(high,p,sun,travel*0.74,time,0.39,17.0,cover+0.16,fade*0.56);
    vec3 midBank=airBank(farBank,p,sun,travel*0.91,time,0.79,9.0,cover+0.04,fade*0.83);
    result=airBank(midBank,p,sun,travel,time,1.22,4.0,cover,fade*0.96);
  }
  float disc=1.0-smoothstep(0.033,0.036,distanceSun);
  return mix(background,result,0.16+0.84*smoothstep(0.036,0.21,distanceSun))+glow*(0.74*exp(-distanceSun*18.0)+1.75*disc);
}
`;
