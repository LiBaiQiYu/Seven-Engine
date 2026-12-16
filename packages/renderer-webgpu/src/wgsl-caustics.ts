import { WGSL_NOISE } from './wgsl-common';
import { WGSL_LATTICE_NOISE } from './wgsl-lattice-noise';

export const WGSL_CAUSTICS = /* wgsl */ `
${WGSL_NOISE}
${WGSL_LATTICE_NOISE}
// Crisp dual-interference sunlit caustic network (luminous ribbons with open clear troughs)
fn organicCausticLayer(p:vec2f, time:f32)->f32 {
  let warp = vec2f(
    sin(p.y * 1.38 + time * 0.86) * 0.45 + cos((p.x - p.y) * 0.92 - time * 0.56) * 0.25,
    cos(p.x * 1.28 - time * 0.78) * 0.45 + sin((p.x + p.y) * 0.96 + time * 0.64) * 0.25
  );
  let q = p + warp;
  let w1 = abs(sin(q.x * 1.42 + sin(q.y * 1.22 + time * 0.72) * 0.86 + time * 0.48));
  let w2 = abs(sin(q.y * 1.48 - cos(q.x * 1.18 - time * 0.62) * 0.86 - time * 0.44));
  let f1 = pow(clamp(1.0 - w1, 0.0, 1.0), 3.2);
  let f2 = pow(clamp(1.0 - w2, 0.0, 1.0), 3.2);
  let filaments = f1 * f2 * 2.4 + (f1 + f2) * 0.36;
  let breathe = smoothstep(0.18, 0.82, latticeNoise(p * 0.46 + vec2f(time * 0.06, -time * 0.05)));
  return clamp(filaments * (0.42 + 0.58 * breathe), 0.0, 1.25);
}

fn evaluateChromaticCaustics(xz:vec2f, time:f32, scale:f32)->vec3f {
  let p = xz * max(scale, 0.05);
  let pFlow = p + vec2f(time * 0.11, time * 0.075);
  let split = vec2f(0.004, -0.003);
  let cR = organicCausticLayer(pFlow + split, time);
  let cG = organicCausticLayer(pFlow, time);
  let cB = organicCausticLayer(pFlow - split, time);
  return vec3f(cR, cG, cB) * vec3f(1.03, 1.0, 0.95);
}


fn reconstruct(uv:vec2f,z:f32)->vec3f{
 let p=u.inverseVP*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),z,1);
 return p.xyz/select(p.w,1e-5,abs(p.w)<1e-5);
}
`;
export const WGSL_DEPTH_LOAD = /* wgsl */ `
fn depthAt(uv:vec2f)->f32{
 let size=textureDimensions(sceneDepth);
 return textureLoad(sceneDepth,vec2i(min(vec2u(uv*vec2f(size)),size-1u)),0);
}
`;
