import { WGSL_LATTICE_NOISE } from './wgsl-lattice-noise';

/** Mirror the three world-space noise octaves in WebGL2 WET_PUDDLE_CHUNK. */
export const WGSL_WETNESS = /* wgsl */ `
${WGSL_LATTICE_NOISE}

fn puddleMask(world:vec3f,up:f32,wet:f32,scale:f32)->f32{
  if(wet<=0.001){return 0.0;}
  if(scale<=0.001){return wet;}
  let p=world.xz*scale;
  let noise=latticeNoise(p)*0.62+latticeNoise(p*2.35+vec2f(4.1,-2.7))*0.28+latticeNoise(p*5.2)*0.1;
  let threshold=mix(0.86,0.34,wet);
  let puddle=smoothstep(threshold-0.09,threshold+0.09,noise)*smoothstep(0.55,0.92,up);
  return saturate(wet*max(0.28,puddle));
}
`;
