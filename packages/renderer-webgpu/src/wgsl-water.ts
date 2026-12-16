import { WGSL_SURFACE, surfaceEntries } from './wgsl-surface';
import { OVERLAY_FIELDS, wgslOverlay } from './world-overlay';
import { WGSL_WATERFALL } from './wgsl-waterfall';
import { WGSL_CLOUDS } from './wgsl-clouds';
import { WGSL_CAUSTICS } from './wgsl-caustics';
import { WGSL_WATER_DETAIL } from './wgsl-water-detail';
import { WGSL_DEPTH, WGSL_ENCODING, WGSL_FRAME } from './wgsl-common';
export const WGSL_WATER = /* wgsl */ `
struct Water{
 vp:mat4x4f,model:mat4x4f,view:mat4x4f,inverseVP:mat4x4f,
 waves:array<vec4f,4>,params:array<vec4f,4>,
 eye:vec4f,sun:vec4f,light:vec4f,ambient:vec4f,zenith:vec4f,horizon:vec4f,cloud:vec4f,
 encoding:vec4f,camera:vec4f,flags:vec4f,shallow:vec4f,deep:vec4f,foam:vec4f,absorption:vec4f,
 detail:vec4f,scroll:vec4f,caustic:vec4f,surf:vec4f,bounds:vec4f,viewport:vec4f,
  ${OVERLAY_FIELDS}
}
@group(0) @binding(0) var<uniform> u:Water;
@group(0) @binding(1) var scene:texture_2d<f32>;
@group(0) @binding(2) var sceneSampler:sampler;
@group(0) @binding(3) var sceneDepth:texture_depth_2d;
@group(0) @binding(4) var normalMap:texture_2d<f32>;
@group(0) @binding(5) var normalSampler:sampler;
@group(0) @binding(6) var field:texture_2d<f32>;
@group(0) @binding(7) var fieldSampler:sampler;
// Resolve subpixel boundary ties towards the same world ray on both backends.
fn depthAt(uv:vec2f)->f32{
 let size=vec2f(textureDimensions(sceneDepth));
 let pixel=floor(uv*size*256.0+0.5)/256.0;
 return textureLoad(sceneDepth,vec2i(clamp(pixel,vec2f(0),size-1.0)),0);
}
${WGSL_CAUSTICS}
${WGSL_DEPTH}
${WGSL_FRAME}
${WGSL_ENCODING}
${WGSL_CLOUDS}
${WGSL_WATER_DETAIL}
${wgslOverlay('u.unseen.w')}
${WGSL_SURFACE}
${surfaceEntries('main', 'Out')}
${WGSL_WATERFALL}
struct Out {
 @builtin(position) clip:vec4f,@location(0) world:vec3f,@location(1) normal:vec3f,
 @location(2) crest:f32,@location(3) shore:f32,@location(4) uv:vec2f,
}
@vertex fn vs_main(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) tex:vec2f)->Out{
 let pos=(u.model*vec4f(position,1)).xyz;
 if(u.detail.w>0.5){return waterfallVertex(pos,normal,tex);}
 let uv=(pos.xz-u.bounds.xy)*u.bounds.zw;
 var shore=1.0;
 if(u.flags.w>0.5 && all(uv>=vec2f(0)) && all(uv<=vec2f(1))){
   shore=textureSampleLevel(field,fieldSampler,uv,0).a;
 }
 var damping=1.0-u.zenith.w*(1.0-shore);
 if(u.params[1].w>0.0){damping*=smoothstep(0.0,u.params[1].w,1.0-tex.y);}
 var disp=vec3f(0);
 var t=vec3f(1,0,0);
 var b=vec3f(0,0,1);
 var crest=0.0;
 for(var i=0;i<4;i++){
   let w=u.waves[i];
   let p=u.params[i];
   if(w.w<0.25 || w.z<=0.0001 || p.x<=0.0001){continue;}
   let dir=normalize(w.xy+vec2f(1e-6,0));
   let k=6.28318530718/w.w;
   let speed=sqrt(9.81/k)*p.y;
   let steep=min(w.z,0.45)*p.x*damping;
   let phase=k*(dot(dir,pos.xz)-speed*u.eye.w)+p.z;
   let s=sin(phase);
   let c=cos(phase);
   let a=steep/k;
   disp+=vec3f(dir.x*a*c,a*s,dir.y*a*c);
   t+=vec3f(-dir.x*dir.x*steep*s,dir.x*steep*c,-dir.x*dir.y*steep*s);
   b+=vec3f(-dir.x*dir.y*steep*s,dir.y*steep*c,-dir.y*dir.y*steep*s);
   crest+=steep*s;
 }
 let world=pos+disp;
 return Out(u.vp*vec4f(world,1),world,normalize(cross(b,t)),saturate(crest*1.85),shore,tex);
}
fn sampleSkyReflection(dir:vec3f,l:vec3f)->vec3f{
 let r=normalize(vec3f(dir.x,max(dir.y,0.02),dir.z));
 let c=max(dot(r,l),0.0);
 let sky=mix(u.horizon.rgb,u.zenith.rgb,pow(saturate(r.y),0.58))
     +u.light.rgb*(pow(c,96.0)*0.42+pow(c,720.0)*2.2)*u.sun.w*0.3;
 let cloud=clouds(r,l,c);
 return sky*(1.0-cloud.a)+cloud.rgb;
}
fn background(uv:vec2f,lod:f32)->vec3f{
 return textureSampleLevel(scene,sceneSampler,uv,lod).rgb;
}
fn shade_main(i:Out,front:bool)->SurfaceOut{
  let L=normalize(u.sun.xyz);
  let toCam=u.eye.xyz-i.world;
  let camDist=length(toCam);
  let V=toCam/max(camDist,1e-4);
  if(u.detail.w>0.5){return waterfall(i,V,L);}
  // Macro waves, capillary ripples and wake field.
  let macroN = normalize(i.normal);
  let detailN = evaluateDetailWaveNormal(i.world.xz, u.eye.w, u.detail.x, u.detail.y, u.scroll.xy, u.scroll.zw, u.detail.z, camDist/u.params[2].w);
  var N = blendNormalsWhiteout(macroN, detailN);

  if (u.flags.z == 1) {
    let uvA = i.world.xz * (u.detail.x * 0.35) + u.scroll.xy * u.eye.w * 0.25;
    let mapN=textureSample(normalMap,normalSampler,uvA).xyz*2.0-1.0;
    let frame=cotangentFrame(N,dpdx(i.world),-dpdy(i.world),dpdx(uvA),-dpdy(uvA));
    N=normalize(frame*vec3f(mapN.xy*u.light.w*0.5,mapN.z));
  }

  var splashFoam = 0.0;
  var rippleSlope = vec2f(0.0);
  if (u.flags.w == 1) {
    let iUv = (i.world.xz - u.bounds.xy) * u.bounds.zw;
    if (iUv.x > 0.005 && iUv.x < 0.995 && iUv.y > 0.005 && iUv.y < 0.995) {
      let inter = textureSampleLevel(field,fieldSampler,iUv,0);
      rippleSlope = (inter.rg * 2.0 - 1.0) * 1.1;
      let rippleN = normalize(vec3f(rippleSlope.x, 1.0, rippleSlope.y));
      N = blendNormalsWhiteout(N, rippleN);
      splashFoam = inter.b;
    }
  }

  // 2. Underwater Underside View (!front): Physical Snell's Window (theta_c = asin(1/IOR)) + TIR
  let waterIor = max(u.shallow.w, 1.001);
  if (!front) {
    let Nu = -N;
    let cosTheta = clamp(dot(Nu, V), 0.0, 1.0);
    let sinCritSq = 1.0 / (waterIor * waterIor);
    let cosCrit = sqrt(max(1.0 - sinCritSq, 0.0));
    let snellMask = smoothstep(max(cosCrit - 0.10, 0.0), min(cosCrit + 0.09, 0.999), cosTheta);
    let air = refract(-V, Nu, waterIor);
    let refractedAirDir=normalize(select(air,vec3f(V.x*0.3,1,V.z*0.3),length(air)<0.01));
    var windowSky = sampleSkyReflection(vec3f(refractedAirDir.x, abs(refractedAirDir.y), refractedAirDir.z), L);
    windowSky *= vec3f(0.76, 0.96, 1.05);

    let Runder = reflect(-V, Nu);
    let tirRipple = 0.65 + 0.35 * clamp(dot(Nu, vec3f(0.0, -1.0, 0.0)), 0.0, 1.0);
    let tirColor = mix(u.deep.rgb * 0.85, u.shallow.rgb * 0.5, tirRipple * clamp(1.0 - abs(Runder.y), 0.0, 1.0));
    var underCol = mix(tirColor, windowSky, snellMask);
    let ringEdge = exp(-pow(abs(cosTheta - cosCrit) * 14.0, 2.0)) * 0.38;
    underCol += u.shallow.rgb * ringEdge;

    return SurfaceOut(vec4f(encode(underCol),1),neutralSurface);
  }

  // 3. Above-Water Physical Liquid Shading (IOR-coupled Schlick Fresnel)
  let NdotV = clamp(dot(N, V), 0.0, 1.0);
  let NdotL = max(dot(N, L), 0.0);
  let iorF0 = pow((waterIor - 1.0) / (waterIor + 1.0), 2.0);
  let effF0 = mix(u.deep.w, iorF0, 0.85);
  let fresnel = clamp(effF0 + (1.0 - effF0) * pow(1.0 - NdotV, max(u.foam.w, 1.0)), 0.0, 1.0);

  // Sky + volumetric cloud reflection & crisp GGX micro-facet diamond sun glitter
  let reflectCol = sampleSkyReflection(reflect(-V, N), L);
  let specRough = clamp(0.022 + smoothstep(6.0, 48.0, camDist) * 0.055 + (1.0 - NdotV) * 0.012, 0.022, 0.13);
  let ggxTight = evaluateWaterSpecularGGX(N, V, L, specRough);
  let ggxGlint = evaluateWaterSpecularGGX(N, V, L, clamp(specRough * 2.6, 0.055, 0.22)) * 0.18;
  let sunGlitter = u.light.rgb * ((ggxTight + ggxGlint) * u.sun.w * (0.28 + 0.72 * fresnel));

  // Backlit crests.
  let thinCrest = pow(clamp(i.crest, 0.0, 1.0), 1.5) * smoothstep(0.12, 0.68, i.shore);
  let backScatter = pow(clamp(dot(V, normalize(-L + N * 0.38)), 0.0, 1.0), 3.6);
  let sssGlow = u.shallow.rgb * u.light.rgb * (backScatter * thinCrest * u.sun.w * 0.56);

  // Volume irradiance.
  let waterIrradiance = u.ambient.rgb * (u.ambient.w * 0.78) + u.light.rgb * ((0.24 + 0.76 * max(L.y, 0.0)) * u.sun.w * 0.35);

  var underwaterCol:vec3f;
  var rawBg = vec3f(0.0);
  var opticalDepth = 2.8;
  var shoreDepth = 2.8;
  if (u.flags.x == 1) {
    let screenUV = i.clip.xy / max(u.viewport.xy, vec2f(1.0));
    rawBg = background(screenUV,0);
    let rawDepth = select(1.0,depthAt(screenUV),u.flags.y==1);
    let bgLinear = select(10.0,linearDepth(rawDepth, u.camera.xyz),u.flags.y==1);
    let fragLinear = linearDepth(i.clip.z, u.camera.xyz);
    let rawDeltaDepth = max(bgLinear - fragLinear, 0.0);
    var rawVertDepth = rawDeltaDepth;
    if (u.flags.y == 1 && rawDepth < 0.9994) {
      let rawSeabed = reconstruct(screenUV, rawDepth);
      rawVertDepth = max(i.world.y - rawSeabed.y, 0.0);
    }

    // Snell refraction in view space, attenuated at shallow intersections.
    let depthScale = smoothstep(0.02, 0.28, rawVertDepth) * clamp(rawVertDepth / 1.15, 0.0, 1.35);
    let distAtten = clamp(10.5 / max(fragLinear, 3.0), 0.28, 1.25);
    let refractN = normalize(vec3f(
      macroN.x * 0.45 + detailN.x * 0.78 + rippleSlope.x * 0.48,
      1.0,
      macroN.z * 0.45 + detailN.z * 0.78 + rippleSlope.y * 0.48
    ));
    let snellRay = refract(-V, refractN, 1.0 / waterIor);
    let rayDeflection = snellRay + V;
    let deltaView = (u.view * vec4f(rayDeflection, 0.0)).xyz;
    var refractOffset = deltaView.xy * vec2f(1,-1) * (0.115 * u.absorption.w) * depthScale * distAtten;
    var uvG = clamp(screenUV + refractOffset, vec2f(0.002), vec2f(0.998));

    // Reduce deflection before rejecting samples in front of the water.
    var sampleDepth = rawDepth;
    if (u.flags.y == 1) {
      var refrDepth = depthAt(uvG);
      if (refrDepth < i.clip.z - 0.0004) {
        refractOffset *= 0.35;
        uvG = clamp(screenUV + refractOffset, vec2f(0.002), vec2f(0.998));
        refrDepth = depthAt(uvG);
        if (refrDepth < i.clip.z - 0.0004) {
          uvG = screenUV;
          refractOffset = vec2f(0.0);
          sampleDepth = rawDepth;
        } else {
          sampleDepth = refrDepth;
        }
      } else {
        sampleDepth = refrDepth;
      }
    }

    let refrLinear = select(bgLinear,linearDepth(sampleDepth, u.camera.xyz),u.flags.y==1);
    let viewDelta = max(refrLinear - fragLinear, 0.0);
    opticalDepth = viewDelta;
    shoreDepth = min(rawDeltaDepth, rawVertDepth);

    var seabedPos = i.world;
    var vertDepth = rawVertDepth;
    let hasSeabed = u.flags.y == 1 && sampleDepth < 0.9994;
    if (hasSeabed) {
      seabedPos = reconstruct(uvG, sampleDepth);
      vertDepth = max(i.world.y - seabedPos.y, 0.0);
      opticalDepth = max(viewDelta * 0.72, vertDepth);
      shoreDepth = min(shoreDepth, vertDepth);
    }

    // SceneColorPyramid depth-dependent turbidity blur (ADR-0019): crystal clear shallows, soft depths
    let turbidityLod = clamp(smoothstep(0.65, 5.2, opticalDepth) * min(u.camera.w, 1.85), 0.0, 1.85);

    var refractedScene:vec3f;
    if (u.encoding.w > 0.001) {
      let disp = refractOffset * (u.encoding.w * 0.36);
      var uvR = clamp(uvG + disp, vec2f(0.002), vec2f(0.998));
      var uvB = clamp(uvG - disp, vec2f(0.002), vec2f(0.998));
      if (u.flags.y == 1) {
        if (depthAt(uvR) < i.clip.z - 0.0004) {uvR = uvG;}
        if (depthAt(uvB) < i.clip.z - 0.0004) {uvB = uvG;}
      }
      refractedScene = vec3f(
        background(uvR, turbidityLod).r,
        background(uvG, turbidityLod).g,
        background(uvB, turbidityLod).b
      );
    } else {
      refractedScene = background(uvG, turbidityLod).rgb;
    }

    // 3D World-Space Seabed Caustics projected strictly along sunlit refracted rays
    if (hasSeabed && u.caustic.y > 0.001) {
      let causticXZ = seabedPos.xz - (L.xz / max(L.y, 0.25)) * vertDepth * 0.62;
      let caustics = evaluateChromaticCaustics(causticXZ, u.eye.w * u.caustic.z, u.caustic.x);
      let shallowIn = smoothstep(0.03, 0.28, vertDepth);
      let deepOut = exp(-vertDepth * u.caustic.w);
      let sunFade = smoothstep(0.06, 0.30, L.y);
      refractedScene += caustics * u.light.rgb * (u.caustic.y * shallowIn * deepOut * sunFade * 0.98);
    }

    // Wavelength-dependent RGB Beer-Lambert absorption + physically lit water scatter
    let transmittance = exp(-opticalDepth * u.absorption.rgb);
    let volumeColor = mix(u.deep.rgb, u.shallow.rgb, exp(-opticalDepth * 0.46)) * waterIrradiance;
    underwaterCol = refractedScene * transmittance + volumeColor * (1.0 - transmittance);
  } else {
    underwaterCol = mix(u.deep.rgb, u.shallow.rgb, 0.45) * waterIrradiance;
  }

  let waterRgb = mix(underwaterCol + sssGlow, reflectCol, fresnel) + sunGlitter;

  // 4. Porous Lacy Seafoam: Crest Whitecaps + Breaking Surf Lace + Interactive Ripples
  let foamNoise = evaluateSeafoamNoise(i.world.xz, u.horizon.w, u.eye.w);
  let crestFoam = smoothstep(u.surf.x, u.surf.x + 0.30, i.crest * (0.58 + 0.62 * foamNoise)) * u.surf.y;
  let shoreProx = clamp(1.0 - shoreDepth / max(u.surf.z, 0.05), 0.0, 1.0);
  let surfWave = sin(shoreDepth * 13.0 - u.eye.w * 2.6 + foamNoise * 2.2) * 0.5 + 0.5;
  let shoreLip = smoothstep(0.006, 0.032, shoreDepth) * (1.0-smoothstep(0.025, 0.11, shoreDepth)) * smoothstep(0.24, 0.72, foamNoise) * 0.58;
  let shoreSurf = smoothstep(0.015, 0.06, shoreDepth) * smoothstep(0.56, 0.94, shoreProx * (0.48 + 0.52 * surfWave) * (0.38 + 0.85 * foamNoise)) * 0.72;
  let shoreFoam = max(shoreLip, shoreSurf) * u.surf.w;
  let interactFoam = clamp(splashFoam * smoothstep(0.18, 0.76, foamNoise) * 0.55, 0.0, 0.68);
  let totalFoam = clamp(crestFoam + shoreFoam + interactFoam, 0.0, 0.92);

  let foamLit = u.foam.rgb * (u.ambient.rgb * u.ambient.w + u.light.rgb * (0.35 + 0.65 * NdotL) * u.sun.w * 0.48);
  var finalRgb = mix(waterRgb, foamLit, totalFoam);
  if (u.flags.x == 1) {
    finalRgb = mix(rawBg, finalRgb, smoothstep(0.0, 0.11, shoreDepth));
  }
  if(u.params[1].w>0.0){finalRgb=mix(u.horizon.rgb,finalRgb,smoothstep(0.0,u.params[1].w,1.0-i.uv.y));}
  let alpha=select(saturate(0.68+fresnel*0.3+totalFoam*0.3),1.0,u.flags.x==1);
  let rough=clamp(0.062+u.detail.z*0.13+totalFoam*0.34,0.062,0.38);
  let strength=u.params[0].w;
  let mask=select(clamp(0.24*min(strength,1.5)*(1.0-totalFoam*0.92)*smoothstep(0.02,0.24,shoreDepth),0.0,0.82),0.0,strength<=0.001);
  return SurfaceOut(vec4f(encode(applyWorldOverlay(finalRgb,i.world)),alpha),packSurface(N,rough,mask));
}
`;
