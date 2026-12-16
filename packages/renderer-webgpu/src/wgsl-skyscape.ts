export const WGSL_SKYSCAPE = /* wgsl */ `
// Spherical cloud lobes integrated analytically along the view ray.
// The z chord controls optical depth and the entry normal controls lighting.
fn airHash(lattice:vec2f)->f32{
  let v=fract(lattice*vec2f(0.103515625,0.134765625));
  let n=dot(v,vec2f(27.5,13.25));
  return fract(n*(n+0.125));
}
fn airNoise(p:vec2f)->f32{
  let q=floor(p);
  let f=fract(p);
  let w=f*f*(3.0-2.0*f);
  return mix(mix(airHash(q),airHash(q+vec2f(1.0,0.0)),w.x),
             mix(airHash(q+vec2f(0.0,1.0)),airHash(q+vec2f(1.0,1.0)),w.x),w.y);
}
fn airBank(behind:vec3f,p:vec2f,sun:vec2f,travel:f32,time:f32,scale:f32,seed:f32,cover:f32,veil:f32)->vec3f{
  let q=p/scale+vec2f(travel+seed,-0.123);
  let cell=floor(q.x+0.5);
  let base=airHash(vec2f(cell,seed));
  let loft=airHash(vec2f(cell,seed+4.0));
  let size=smoothstep(0.28,0.91,base+cover-0.44);
  let local=vec2f(q.x-cell,q.y-0.072*loft);
  if(size<0.005 || local.y>0.45 || local.y< -0.16){return behind;}
  let field=q*19.0+vec2f(0.0,-time*0.067);
  let rough=(airNoise(field)-0.5)*0.055+(airNoise(field*2.47)-0.5)*0.025+(airNoise(field*6.3)-0.5)*0.012;
  var depth=0.0;
  var shade=0.0;
  var rim=0.0;
  let lightDir=normalize(vec3f(clamp((sun.x-p.x)*2.0,-1.0,1.0),0.85,0.28));
  for(var i=0;i<7;i++){
    let k=f32(i);
    let r=airHash(vec2f(cell+12.0,k+seed));
    let x=(k-3.0)*0.107;
    let crown=1.0-abs(x)*2.3;
    let radius=(0.062+0.117*r*crown)*size;
    let y=(0.024+0.14*r*crown)*size+0.007*sin(time*0.58+k);
    let d=local-vec2f(x,y);
    let h=radius+rough;
    let chord=h*h-dot(d,d);
    if(chord>0.0 && h>0.0){
      let z=sqrt(chord);
      let lit=dot(vec3f(d,z),lightDir)/h;
      let weight=smoothstep(0.0,0.074,z);
      shade=mix(shade,0.32+0.29*lit+0.36*smoothstep(-0.05,0.18,local.y)+rough*2.1,weight);
      rim=max(rim,lit);
      depth+=z;
    }
  }
  let opacity=(1.0-exp(-depth*27.0))*veil*smoothstep(-0.054,0.026,local.y+rough*0.55);
  let cold=vec3f(0.26,0.46,0.7);
  let warm=vec3f(1.14,1.07,0.96);
  let scatter=mix(cold,warm,smoothstep(0.06,0.84,shade));
  let cloud=scatter+vec3f(0.24,0.19,0.12)*smoothstep(0.72,1.0,rim);
  return mix(behind,cloud,opacity);
}
fn skyscape(p:vec2f,sun:vec2f,time:f32,drift:f32,haze:vec3f,sky:vec3f,coverage:f32)->vec3f{
  let distanceSun=length(p-sun);
  let elevation=max(0.0,p.y);
  let falloff=1.0-exp(-elevation*6.8);
  let glow=vec3f(1.0,0.81,0.49);
  let background=mix(haze,sky,falloff)+glow*(0.36*exp(-distanceSun*6.0));
  let cover=clamp(coverage,0.0,1.0);
  let travel=drift*0.38+time*0.009;
  var result=background;
  if(cover>0.0){
    let fade=smoothstep(0.0,0.23,cover)*smoothstep(0.0,0.043,elevation);
    let streak=vec2f((p.x+travel*0.29)*4.6,p.y*49.0+p.x*1.5);
    let wisp=smoothstep(0.47,0.92,airNoise(streak)*0.7+airNoise(streak*2.4)*0.3);
    let high=mix(background,vec3f(0.96,0.98,1.0),0.31*wisp*fade*cover);
    let farBank=airBank(high,p,sun,travel*0.74,time,0.39,17.0,cover+0.16,fade*0.56);
    let midBank=airBank(farBank,p,sun,travel*0.91,time,0.79,9.0,cover+0.04,fade*0.83);
    result=airBank(midBank,p,sun,travel,time,1.22,4.0,cover,fade*0.96);
  }
  let disc=1.0-smoothstep(0.033,0.036,distanceSun);
  return mix(background,result,0.16+0.84*smoothstep(0.036,0.21,distanceSun))+glow*(0.74*exp(-distanceSun*18.0)+1.75*disc);
}
`;
