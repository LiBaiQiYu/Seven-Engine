export const WGSL_DEPTH = /* wgsl */ `
fn linearDepth(z:f32,camera:vec3f)->f32{
  let n=max(camera.x,0.001);
  let f=max(camera.y,n+0.01);
  if(camera.z>0.5){return mix(n,f,z);}
  return (2.0*n*f)/max(f+n-(z*2.0-1.0)*(f-n),0.0001);
}
`;
export const WGSL_ENCODING = /* wgsl */ `
fn encode(color:vec3f)->vec3f{
  if(u.encoding.x<0.0){return color;}
  var x=max(color*u.encoding.y,vec3f(0));
  if(u.encoding.x==1.0){x=x/(x+1.0);}
  if(u.encoding.x==2.0){x=x*(2.51*x+0.03)/(x*(2.43*x+0.59)+0.14);}
  return pow(saturate(x),vec3f(1.0/max(u.encoding.z,0.1)));
}

`;
export const WGSL_NOISE = /* wgsl */ `
fn noiseHash(p:vec2f)->f32{
  return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453);
}
fn noise2(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let k=f*f*(3.0-2.0*f);
  return mix(mix(noiseHash(i),noiseHash(i+vec2f(1,0)),k.x),
    mix(noiseHash(i+vec2f(0,1)),noiseHash(i+vec2f(1,1)),k.x),k.y);
}
`;
export const WGSL_FRAME = /* wgsl */ `
fn cotangentFrame(n:vec3f,x:vec3f,y:vec3f,dx:vec2f,dy:vec2f)->mat3x3f{
  let p=max(abs(x),abs(y));
  let q=max(abs(dx),abs(dy));
  let sp=max(p.x,max(p.y,p.z));
  let sq=max(q.x,q.y);
  if(sp>1e-18 && sq>1e-18){
    let a=cross(y/sp,n);
    let b=cross(n,x/sp);
    let t=a*(dx.x/sq)+b*(dy.x/sq);
    let bit=a*(dx.y/sq)+b*(dy.y/sq);
    let len=max(dot(t,t),dot(bit,bit));
    if(len>1e-6){
      let inv=inverseSqrt(len);
      return mat3x3f(t*inv,bit*inv,n);
    }
  }
  return mat3x3f(vec3f(0),vec3f(0),n);
}
`;
