/** ADR-0022. Mesh UVs stay unchanged. Snapshot coordinates have a top-left origin. */
export const WGSL_PORTAL = /* wgsl */ `
fn portalSurface(uv:vec2f,screen:vec2f)->SurfaceOut{
  let p=uv*2.0-1.0;
  let radius=length(p);
  let phase=u.pom.y;
  let angle=atan2(p.y,select(p.x,1.0,radius==0.0));
  let spiral=angle+(1.0-radius)*4.6-phase*1.9;
  let a=0.5+0.5*sin(spiral*3.0+radius*7.0);
  let b=0.5+0.5*cos(spiral*5.0-radius*11.0-phase*1.2);
  let offset=vec2f(cos(spiral),-sin(spiral))*((1.0-radius)*0.055*u.tiles.z);
  // Sample before clipping to keep implicit mip derivatives uniform.
  let vortex=textureSample(mrMap,mrSampler,safeUV(screen+offset)).rgb;
  let raw=textureSample(mrMap,mrSampler,screen).rgb;
  if(radius>1.0){discard;}
  let tint=u.normalScale.rgb;
  let rim=u.relief;
  let nebula=mix(tint*0.35,rim.rgb*0.95,a*0.65+b*0.35);
  let outer=(radius-0.87)*14.0;
  let inner=(radius-0.76)*18.0;
  let ring=exp(-outer*outer)+exp(-inner*inner)*0.45;
  let grid=(p+vec2f(cos(phase*0.15),sin(phase*0.12))*0.1)*34.0;
  let local=fract(grid)-0.5;
  let spark=pow(fract(sin(dot(floor(grid),vec2f(12.9898,78.233)))*43758.5453),14.0);
  let stars=spark*exp(-dot(local,local)*26.0)*(1.0-radius);
  var rgb=mix(nebula*(0.45+0.9*a)+vec3f(stars*3.5),vortex*tint*1.15,smoothstep(0.62,0.94,radius)*0.55);
  rgb+=rim.rgb*(ring*rim.w*(0.85+0.25*b))+tint*(smoothstep(0.08,0.78,radius)*0.4);
  rgb=mix(raw,rgb,1.0-smoothstep(0.86,1.0,radius));
  return SurfaceOut(vec4f(encode(rgb),1),vec4f(0.5,0.5,0.12,0));
}
`;
