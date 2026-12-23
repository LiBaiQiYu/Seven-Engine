/**
 * Shared WGSL world-space clipping-plane helpers (ADR-0113).
 * Keep up to 4 planes where `dot(normal, p) + constant >= 0`; discard when `< 0`.
 * Call only after uniform-control-flow texture samples and derivative builtins.
 */
export const WGSL_CLIPPING = /* wgsl */ `
fn isClipped(p:vec3f)->bool{
  let cnt=u32(u.clipMeta.x+0.5);
  for(var i=0u;i<4u;i++){
    if(i>=cnt){break;}
    let pl=u.clipPlanes[i];
    if(dot(pl.xyz,p)+pl.w<0.0){return true;}
  }
  return false;
}
`;

export const WGSL_SHADOW_CLIPPING = /* wgsl */ `
fn isShadowClipped(p:vec3f)->bool{
  let cnt=u32(shadowU.clipMeta.x+0.5);
  for(var i=0u;i<4u;i++){
    if(i>=cnt){break;}
    let pl=shadowU.clipPlanes[i];
    if(dot(pl.xyz,p)+pl.w<0.0){return true;}
  }
  return false;
}
`;
