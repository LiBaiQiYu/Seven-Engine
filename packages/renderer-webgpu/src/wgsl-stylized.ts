// Standard PBR reuses the terrain fields. See packMeshUniforms and ADR-0050.
export const WGSL_STYLIZED = /* wgsl */ `
fn projectionWeights(n:vec3f)->vec3f{
 let w=n*n*n*n;
 return w/max(dot(w,vec3f(1)),0.0001);
}
fn linearBase(t:vec4f)->vec4f{
 let rgb=select(srgbToLinear(t.rgb),t.rgb,(u32(u.transition.w)&32u)!=0u);
 return vec4f(rgb,t.a);
}
fn projectedBase(p:vec3f,w:vec3f)->vec4f{
 return linearBase(textureSample(baseMap,baseSampler,p.zy))*w.x+
        linearBase(textureSample(baseMap,baseSampler,p.xz))*w.y+
        linearBase(textureSample(baseMap,baseSampler,p.xy))*w.z;
}
fn projectedData(tex:texture_2d<f32>,s:sampler,p:vec3f,w:vec3f)->vec4f{
 return textureSample(tex,s,p.zy)*w.x+textureSample(tex,s,p.xz)*w.y+textureSample(tex,s,p.xy)*w.z;
}
fn projectedNormal(p:vec3f,n:vec3f)->vec3f{
 let w=projectionWeights(n);
 let x=(textureSample(normalMap,normalSampler,p.zy).xy*2.0-1.0)*u.transition.y;
 let y=(textureSample(normalMap,normalSampler,p.xz).xy*2.0-1.0)*u.transition.y;
 let z=(textureSample(normalMap,normalSampler,p.xy).xy*2.0-1.0)*u.transition.y;
 return normalize(n+vec3f(0,x.y,x.x)*w.x+vec3f(y.x,0,y.y)*w.y+vec3f(z,0)*w.z);
}
fn gradientTint(y:f32)->vec3f{
 let t=saturate((y-u.relief.w)/max(u.normalScale.w-u.relief.w,0.01));
 let tint=mix(u.relief.rgb,u.normalScale.rgb,t*t*(3.0-2.0*t));
 return mix(vec3f(1),tint,u.tiles.w);
}
fn styleLight(n:vec3f,v:vec3f,l:vec3f,sun:vec3f,ao:f32,alphaFloor:f32)->vec3f{
 let edge=1.0-saturate(dot(n,v));
 var sum=vec3f(0);
 if(u.blend.w>0.001){
  let bias=mix(1.0,clamp(n.y*0.5+0.58,0.12,1.0),u.pom.y);
  sum+=u.blend.rgb*(pow(edge,max(u.pom.x,1.0))*bias*u.blend.w);
 }
 if(u.slope.w>0.001){
  sum+=u.slope.rgb*((pow(edge,2.2)*0.85+0.15)*u.slope.w);
 }
 if(u.pom.z>0.001){
  let r=clamp(u.pom.w,0.04,1.0);
  // Specular-only GGX lobe for the directional light.
  sum+=brdf(n,v,l,vec3f(0),1.0,filterDirectRoughness(r, alphaFloor),sun,vec3f(0.04))*u.pom.z;
  let hemi=smoothstep(-0.25,0.55,reflect(-v,n).y);
  let env=mix(u.ground.rgb*0.7,u.sky.rgb*1.35,hemi);
  let f=fresnelSchlickRoughness(max(dot(n,v),0.001),vec3f(0.04),r).r;
  sum+=env*(f*u.pom.z*u.ground.w*(1.0-r*0.65)*ao);
 }
 return sum;
}
`;
