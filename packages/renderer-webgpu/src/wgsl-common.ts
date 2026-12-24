export const WGSL_DEPTH = /* wgsl */ `
fn linearDepth(z:f32,camera:vec3f)->f32{
  let n=max(camera.x,0.001);
  let f=max(camera.y,n+0.01);
  if(camera.z>0.5){return mix(n,f,z);}
  return (n*f)/max(f*(1.0-z)+n*z,1e-6);
}
`;
export const WGSL_TONEMAP = /* wgsl */ `
fn toneMapReinhard(x:vec3f)->vec3f{
  let c=max(x,vec3f(0.0));
  return c/(c+1.0);
}
fn toneMapAces(x:vec3f)->vec3f{
  let v=min(max(x,vec3f(0.0)),vec3f(65504.0));
  return saturate(v*(2.51*v+0.03)/(v*(2.43*v+0.59)+0.14));
}
fn agxDefaultContrastApprox(x:vec3f)->vec3f{
  let x2=x*x;
  let x4=x2*x2;
  return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+0.4298*x2+0.1191*x-0.00232;
}
fn toneMapAgx(color:vec3f)->vec3f{
  let agxInset=mat3x3f(
    vec3f(0.842479062253094,0.0423282422610123,0.0423756549057051),
    vec3f(0.0784335999999992,0.878468636469772,0.0784336),
    vec3f(0.0792237451477643,0.0791661274605434,0.879142973793104)
  );
  let agxOutset=mat3x3f(
    vec3f(1.19687900512017,-0.0528968517574562,-0.0529716355144438),
    vec3f(-0.0980208811401368,1.15190312990417,-0.0980434501171241),
    vec3f(-0.0990297440797205,-0.0989611768448433,1.15107367264116)
  );
  var val=agxInset*min(max(color,vec3f(0.0)),vec3f(65504.0));
  val=saturate((log2(max(val,vec3f(1e-10)))+12.47393)/16.499999);
  val=agxDefaultContrastApprox(val);
  val=agxOutset*val;
  return pow(saturate(val),vec3f(2.2));
}
fn toneMapNeutral(color:vec3f)->vec3f{
  let startCompression=0.8-0.04;
  let desaturation=0.15;
  var c=max(color,vec3f(0.0));
  let x=min(c.r,min(c.g,c.b));
  let offset=select(0.04,x-6.25*x*x,x<0.08);
  c-=vec3f(offset);
  let peak=max(c.r,max(c.g,c.b));
  if(peak<startCompression){return c;}
  let d=1.0-startCompression;
  let newPeak=1.0-d*d/(peak+d-startCompression);
  c*=newPeak/peak;
  let g=1.0-1.0/(desaturation*(peak-newPeak)+1.0);
  return mix(c,vec3f(newPeak),g);
}
`;
export const WGSL_ENCODING = /* wgsl */ `
${WGSL_TONEMAP}
fn linearToSrgb(c:vec3f)->vec3f{
  let x=saturate(c);
  let lo=x*12.92;
  let hi=1.055*pow(max(x,vec3f(0.0031308)),vec3f(1.0/2.4))-0.055;
  return select(lo,hi,x>vec3f(0.0031308));
}
fn srgbToLinear(s:vec3f)->vec3f{
  let x=saturate(s);
  let lo=x/12.92;
  let hi=pow(max((x+0.055)/1.055,vec3f(0.0)),vec3f(2.4));
  return select(lo,hi,x>vec3f(0.04045));
}
fn encode(color:vec3f)->vec3f{
  if(u.encoding.x<0.0){return color;}
  var x=max(color*u.encoding.y,vec3f(0));
  if(u.encoding.x==1.0){x=toneMapReinhard(x);}
  if(u.encoding.x==2.0){x=toneMapAces(x);}
  if(u.encoding.x==3.0){x=toneMapAgx(x);}
  if(u.encoding.x==4.0){x=toneMapNeutral(x);}
  if(abs(u.encoding.z-2.2)<0.01){return linearToSrgb(x);}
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
export const WGSL_PBR_HELPERS = /* wgsl */ `
// URE-0020: use geometric derivatives before discard, independent of normal maps.
fn specularAlphaFloor(normal:vec3f)->f32{
  let dx=dpdx(normal);
  let dy=dpdy(normal);
  return sqrt(min((dot(dx,dx)+dot(dy,dy))/6.0,0.01));
}
// Smoothly join the footprint floor to unfiltered alpha at alpha = 2*floor.
fn filterDirectRoughness(r:f32,alphaFloor:f32)->f32{
  let a=r*r;
  let delta=max(2.0*alphaFloor-a,0.0);
  return sqrt(a+delta*delta/max(4.0*alphaFloor,a));
}
fn rotateEnvY(v:vec3f,a:f32)->vec3f{
  let c=cos(a); let s=sin(a);
  return vec3f(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);
}
fn specularDominantDir(n:vec3f,r:vec3f,rough:f32)->vec3f{
  let s=clamp(1.0-rough,0.0,1.0);
  return normalize(mix(n,r,s*(sqrt(s)+rough)));
}
fn evalEnvIrradianceSh(n:vec3f)->vec3f{
  let c=lights.irradianceSh[0].xyz*0.28209479
    +lights.irradianceSh[1].xyz*(0.48860251*n.y)
    +lights.irradianceSh[2].xyz*(0.48860251*n.z)
    +lights.irradianceSh[3].xyz*(0.48860251*n.x)
    +lights.irradianceSh[4].xyz*(1.09254843*n.x*n.y)
    +lights.irradianceSh[5].xyz*(1.09254843*n.y*n.z)
    +lights.irradianceSh[6].xyz*(0.31539157*(3.0*n.z*n.z-1.0))
    +lights.irradianceSh[7].xyz*(1.09254843*n.x*n.z)
    +lights.irradianceSh[8].xyz*(0.54627422*(n.x*n.x-n.y*n.y));
  return max(c,vec3f(0.0));
}
`;
