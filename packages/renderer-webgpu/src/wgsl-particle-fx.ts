/** ADR-0024 procedural particles. Alpha and additive weight remain separate until depth fade. */
export const WGSL_PARTICLE_FX = /* wgsl */ `
fn pHash21(point:vec2f)->f32{
  var p=fract(point*vec2f(123.34,456.21));
  p+=vec2f(dot(p,p+45.32));
  return fract(p.x*p.y);
}
fn pNoise2(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let w=f*f*(3.0-2.0*f);
  return mix(mix(pHash21(i),pHash21(i+vec2f(1,0)),w.x),
    mix(pHash21(i+vec2f(0,1)),pHash21(i+vec2f(1,1)),w.x),w.y);
}
fn pFbm2(p:vec2f)->f32{
  return pNoise2(p)*0.56+pNoise2(p*2.17+vec2f(4.1,-2.3))*0.29+pNoise2(p*4.43-vec2f(1.7,5.1))*0.15;
}
fn computeSmokeLitColor(centered:vec2f,r2:f32,tint:vec3f)->vec3f{
  let n=normalize(u.right.xyz*centered.x*1.45+u.up.xyz*centered.y*1.45+u.forward.xyz*sqrt(max(0.06,1.0-r2)));
  let wrap=saturate((dot(n,normalize(u.sun.xyz))+0.45)/1.45);
  let hemi=mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5);
  return tint*(hemi*0.52+u.light.rgb*(wrap*0.92+0.12));
}
@fragment fn fs_billboard(input:Out)->@location(0) vec4f{
  let centered=input.local.xy*2.0-1.0;
  let r2=dot(centered,centered);
  let r=sqrt(r2);
  let lifeT=input.local.z;
  let seed=input.local.w;
  var rgb=input.color.rgb;
  var alpha=input.color.a;
  var addWeight=0.0;
  if(u.fx.x==0.0){
    let tex=textureSample(sprite,spriteSampler,input.uv);
    rgb*=tex.rgb;
    alpha*=tex.a;
  } else if (u.fx.x == 1) {
    // Mode 1: Dual-Blend Inferno Fire -> Sun-Lit Charcoal Smoke with pointed FBM flame tongues
    let flowUv = vec2f(input.local.xy.x * 3.1 + seed * 3.1, input.local.xy.y * 2.6 - u.fx.y * 3.2);
    let n1 = pFbm2(flowUv);
    let n2 = pFbm2(flowUv * 2.1 + vec2f((n1 - 0.5) * 1.35, -u.fx.y * 2.1));
    let warped = centered + vec2f((n1 - 0.5) * 0.48, (n2 - 0.5) * 0.28);
    let taperX = 1.0 + input.local.xy.y * 1.15;
    let teardrop = clamp(1.0 - length(vec2f(warped.x * taperX, warped.y * 0.78 + 0.14)), 0.0, 1.0);
    let erode = 0.1 + lifeT * 0.56;
    let shape = smoothstep(erode, erode + 0.24, teardrop * (0.45 + 0.95 * n2));
    let core = pow(clamp(shape * (1.0 - r * 0.62) * (1.0 - lifeT * 0.62), 0.0, 1.0), 1.35);
    let blackbody = mix(
      mix(vec3f(0.75, 0.09, 0.01), input.color.rgb * 1.55, smoothstep(0.06, 0.45, core)),
      vec3f(4.6, 3.25, 1.45),
      smoothstep(0.42, 0.88, core)
    ) * (1.25 + 1.75 * core);
    let smokePhase = smoothstep(0.46, 0.88, lifeT);
    let smokeCol = computeSmokeLitColor(centered, min(r2, 0.99), vec3f(0.14, 0.13, 0.14));
    rgb = mix(blackbody, smokeCol, smokePhase);
    alpha *= shape * (1.0 - smoothstep(0.78, 1.0, lifeT));
    addWeight = (1.0 - smokePhase * 0.94);
  } else if (u.fx.x == 2) {
    // Mode 2: Volumetric Sun-Lit Billowing Smoke / Fog Puff with FBM erosion
    let puffUv = input.local.xy * 3.1 + vec2f(seed * 2.3, -u.fx.y * 0.42);
    let n = pFbm2(puffUv);
    let disk = clamp(1.0 - r, 0.0, 1.0);
    let erode = 0.14 + lifeT * 0.55;
    let mask = smoothstep(erode, erode + 0.34, disk * (0.55 + 0.85 * n));
    rgb = computeSmokeLitColor(centered, min(r2, 0.99), input.color.rgb);
    alpha *= mask * (1.0 - smoothstep(0.72, 1.0, lifeT));
    addWeight = 0.0;
  } else if (u.fx.x == 3) {
    // Mode 3: Velocity-Stretched Razor HDR Spark / Ember / Ice Needle
    let needle = exp(-centered.x * centered.x * 16.0 - centered.y * centered.y * 2.8);
    let core = exp(-centered.x * centered.x * 42.0 - centered.y * centered.y * 8.0);
    let flicker = 0.82 + 0.18 * sin(u.fx.y * 34.0 + seed * 19.0);
    rgb = (input.color.rgb * 1.45 + vec3f(2.8, 2.5, 2.2) * core) * flicker;
    alpha *= clamp(needle * 1.35, 0.0, 1.0);
    addWeight = 0.96;
  } else if (u.fx.x == 4) {
    // Mode 4: Crystalline Hexagonal Frost Mist & Shimmering Ice Facets
    let ang = atan2(centered.y, select(centered.x,1.0,r2==0.0)) + seed;
    let hex = abs(fract((ang + 3.14159)/1.0472)*1.0472 - 0.5236);
    let crystal = clamp(1.0 - r / max(0.45, 0.92 - hex * 0.52), 0.0, 1.0);
    let mistN = pFbm2(input.local.xy * 3.4 + vec2f(seed * 4.1, u.fx.y * 0.35));
    let erode = 0.15 + lifeT * 0.52;
    let mask = smoothstep(erode, erode + 0.32, mix(clamp(1.0 - r, 0.0, 1.0), crystal, 0.52) * (0.52 + 0.85 * mistN));
    let glint = pow(clamp(crystal * mistN * 1.5, 0.0, 1.0), 4.0) * (0.65 + 0.35 * sin(u.fx.y * 11.0 + seed * 13.0));
    let litFrost = computeSmokeLitColor(centered, min(r2, 0.99), input.color.rgb);
    rgb = litFrost + vec3f(1.6, 2.2, 2.8) * glint;
    alpha *= mask * (1.0 - smoothstep(0.72, 1.0, lifeT));
    addWeight = 0.25 + glint * 0.65;
  } else {
    // Mode 5: Crackling Stepped-Flicker Electric Plasma Star & Ion Sparks
    let stepTick = floor(u.fx.y * 22.0 + seed * 11.0);
    let ang = atan2(centered.y, select(centered.x,1.0,r2==0.0));
    let rays = 0.55 + 0.45 * abs(sin(ang * 3.0 + stepTick * 1.7));
    let arc = exp(-r * r * (6.5 / max(rays, 0.25)));
    let hotCore = exp(-r2 * 22.0);
    let pulse = 0.72 + 0.28 * pHash21(vec2f(stepTick, seed));
    rgb = (input.color.rgb * 1.65 * arc + vec3f(3.6, 4.1, 5.0) * hotCore) * pulse;
    alpha *= clamp(arc * 1.25, 0.0, 1.0);
    addWeight = 0.98;
  }
  if(u.camera.w>0.001){
    let z=textureLoad(background,vec2i(input.clip.xy),0);
    let gap=linearDepth(z,u.camera.xyz)-linearDepth(input.clip.z,u.camera.xyz);
    alpha*=smoothstep(0.0,u.camera.w,gap);
  }
  if(alpha<max(0.004,u.dofScale.y)){discard;}
  rgb=encode(rgb);
  if(u.fx.z>0.5){return vec4f(rgb*alpha,alpha*saturate(1.0-addWeight*0.94));}
  return vec4f(rgb,alpha);
}
`;
