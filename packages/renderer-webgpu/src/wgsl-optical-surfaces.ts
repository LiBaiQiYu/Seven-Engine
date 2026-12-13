/** ADR-0016. Wave parameters are scale, phase, strength and absorption. */
export const WGSL_OPTICAL_SURFACES = /* wgsl */ `
fn waterRipple(world:vec3f,wave:vec4f)->vec4f{
  let p=world.xz*max(wave.x,0.05);
  let a=dot(p,vec2f(1.45,0.92))+wave.y*1.9;
  let b=dot(p,vec2f(-1.05,1.88))-wave.y*1.45;
  let c=dot(p,vec2f(2.35,-1.75))+wave.y*2.65;
  let slope=cos(a)*vec2f(1.45,0.92)*0.46+cos(b)*vec2f(-1.05,1.88)*0.34+cos(c)*vec2f(2.35,-1.75)*0.2;
  let gradient=-slope*(wave.z*0.24);
  let pattern=sin(a*1.35)*cos(b*1.15)+0.5*sin(c*1.25);
  return vec4f(normalize(vec3f(gradient.x,1,gradient.y))-vec3f(0,1,0),pow(saturate(pattern*0.5+0.5),4.0));
}
fn hexBorder(p:vec2f)->f32{
  let span=vec2f(1.0,1.7320508);
  let a=p-span*floor(p/span)-span*0.5;
  let q=p-span*0.5;
  let b=q-span*floor(q/span)-span*0.5;
  let cell=abs(select(b,a,dot(a,a)<dot(b,b)));
  let dist=0.5-max(dot(cell,vec2f(0.5,0.8660254)),cell.x);
  return 1.0-smoothstep(0.018,0.11,dist);
}
fn shieldPattern(world:vec3f,n:vec3f,wave:vec4f)->vec2f{
  let s=max(wave.x,0.1)*2.4;
  let w=pow(abs(n),vec3f(4));
  let lines=vec3f(hexBorder(world.yz*s),hexBorder(world.xz*s),hexBorder(world.xy*s));
  let scan=pow(sin(world.y*4.2-wave.y*3.6)*0.5+0.5,6.0);
  return vec2f(dot(lines,w/max(w.x+w.y+w.z,0.0001)),scan);
}
`;
