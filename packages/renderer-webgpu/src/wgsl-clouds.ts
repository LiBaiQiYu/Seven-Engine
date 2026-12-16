export const WGSL_CLOUDS = /* wgsl */ `
fn fbm(start:vec2f)->f32{
  var p=start;
  var sum=0.0;
  var a=0.52;
  let rot=mat2x2f(0.8,0.6,-0.6,0.8);
  for(var i=0;i<4;i++){
    sum+=a*latticeNoise(p);
    p=rot*p*2.07+vec2f(3.7,-2.3);
    a*=0.5;
  }
  return sum;
}
fn clouds(dir:vec3f,l:vec3f,c:f32)->vec4f{
  if(u.cloud.w==0.0 || dir.y<=0.025){return vec4f(0);}
  let wind=u.cloud.z*vec2f(0.085,0.032);
  let silver=pow(c,6.0)*0.85+pow(c,32.0)*1.4;
  let threshold=mix(0.74,0.28,saturate(u.cloud.x));
  let sunOff=l.xz/max(l.y,0.25)*0.14;
  let dark=mix(u.zenith.rgb*0.48,vec3f(0.22,0.30,0.46),0.55);
  let bright=mix(vec3f(1,0.98,0.95),u.light.rgb*1.38,0.46);
  var acc=vec3f(0);
  var trans=1.0;
  for(var i=0;i<6;i++){
    let h=(f32(i)+0.5)/6.0;
    let uv=dir.xz/max(dir.y,0.055)*(1.05+h*0.65)*0.28+wind*(1.0+h*0.18);
    let raw=fbm(uv+f32(i)*vec2f(0.42,-0.27));
    let density=smoothstep(threshold,threshold+0.26,raw)*sin(h*3.14159265)*u.cloud.y*0.85;
    if(density>0.002){
      let occ=smoothstep(threshold,threshold+0.30,fbm(uv+sunOff));
      let lit=clamp(exp(-occ*2.35)*(0.42+0.58*h),0.08,1.0);
      let scatter=mix(dark,bright,lit)+u.light.rgb*(silver*(1.0-occ*0.72)*0.75);
      let alpha=1.0-exp(-density);
      acc+=trans*scatter*alpha;
      trans*=1.0-alpha;
      if(trans<0.025){break;}
    }
  }
  return vec4f(acc,1.0-trans)*smoothstep(0.015,0.14,dir.y);
}
`;
