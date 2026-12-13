/** Mirror the three world-space noise octaves in WebGL2 WET_PUDDLE_CHUNK. */
export const WGSL_WETNESS = /* wgsl */ `
fn wetHash(p:vec2f)->f32{
  return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453);
}
fn wetNoise(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let w=f*f*(3.0-2.0*f);
  return mix(mix(wetHash(i),wetHash(i+vec2f(1,0)),w.x),
             mix(wetHash(i+vec2f(0,1)),wetHash(i+vec2f(1)),w.x),w.y);
}
fn puddleMask(world:vec3f,up:f32,wet:f32,scale:f32)->f32{
  if(wet<=0.001){return 0.0;}
  if(scale<=0.001){return wet;}
  let p=world.xz*scale;
  let noise=wetNoise(p)*0.62+wetNoise(p*2.35+vec2f(4.1,-2.7))*0.28+wetNoise(p*5.2)*0.1;
  let threshold=mix(0.86,0.34,wet);
  let puddle=smoothstep(threshold-0.09,threshold+0.09,noise)*smoothstep(0.55,0.92,up);
  return saturate(wet*max(0.28,puddle));
}
`;
