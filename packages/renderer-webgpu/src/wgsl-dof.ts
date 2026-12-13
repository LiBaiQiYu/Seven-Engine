export const WGSL_DOF = /* wgsl */ `
fn lensDepth(p:vec2f)->f32{
  let d=depthAt(p);
  let n=max(u.dofCamera.x,0.001);
  let f=max(u.dofCamera.y,n+0.01);
  return select(2.0*n*f/max(f+n-(2.0*d-1.0)*(f-n),0.0001),mix(n,f,d),u.dofCamera.z>0.5);
}
fn circleOfConfusion(z:f32)->f32{
  let delta=abs(z-u.dof.x)-0.5*u.dof.y;
  return saturate(delta/max(1.15*u.dof.y,0.4));
}
@fragment fn fs_dof(i:Out)->@location(0) vec4f{
  let center=textureSampleLevel(src,linearSampler,i.uv,0);
  let z=lensDepth(i.uv);
  let coc=circleOfConfusion(z);
  if(coc<=0.015 || u.dof.z<=0.25){return center;}
  var rgb=center.rgb;
  var total=1.0;
  let radius=coc*u.dof.z/vec2f(textureDimensions(src));
  // Vogel disk in screen pixels, with the vertical axis inverted for top-left UVs.
  for(var k=0;k<12;k++){
    let angle=f32(k)*2.39996323;
    let r=sqrt((f32(k)+0.5)/12.0);
    let p=clamp(i.uv+vec2f(cos(angle),-sin(angle))*r*radius,vec2f(0.001),vec2f(0.999));
    let sampleZ=lensDepth(p);
    let blur=circleOfConfusion(sampleZ);
    let weight=select(blur,max(blur,0.25),sampleZ>=z-0.18);
    rgb+=readColor(p)*weight;
    total+=weight;
  }
  return vec4f(rgb/total,center.a);
}
`;
