import { WGSL_SURFACE, surfaceEntries } from './wgsl-surface';
import { OVERLAY_FIELDS, wgslOverlay } from './world-overlay';
import { WGSL_WATERFALL } from './wgsl-waterfall';
import { WGSL_CLOUDS } from './wgsl-clouds';
import { WGSL_CAUSTICS } from './wgsl-caustics';
import { WGSL_WATER_DETAIL } from './wgsl-water-detail';
import { WGSL_WATER_LIGHTING } from './wgsl-water-lighting';
import { WGSL_DEPTH, WGSL_ENCODING, WGSL_FRAME } from './wgsl-common';
export const WGSL_WATER = /* wgsl */ `
struct Water{
 vp:mat4x4f,model:mat4x4f,view:mat4x4f,inverseVP:mat4x4f,
 waves:array<vec4f,4>,params:array<vec4f,4>,
 eye:vec4f,sun:vec4f,light:vec4f,ambient:vec4f,zenith:vec4f,horizon:vec4f,cloud:vec4f,
 encoding:vec4f,camera:vec4f,flags:vec4f,shallow:vec4f,deep:vec4f,foam:vec4f,absorption:vec4f,
 detail:vec4f,scroll:vec4f,caustic:vec4f,surf:vec4f,bounds:vec4f,viewport:vec4f,
  ${OVERLAY_FIELDS}
  lightVP:array<mat4x4f,4>,shadow:vec4f,splits:vec4f,viewRow:vec4f,riverA:vec4f,reflectionTint:vec4f,riverB:vec4f,canopy:vec4f,riverC:vec4f,
}
@group(0) @binding(0) var<uniform> u:Water;
@group(0) @binding(1) var scene:texture_2d<f32>;
@group(0) @binding(2) var sceneSampler:sampler;
@group(0) @binding(3) var sceneDepth:texture_depth_2d;
@group(0) @binding(4) var normalMap:texture_2d<f32>;
@group(0) @binding(5) var normalSampler:sampler;
@group(0) @binding(6) var field:texture_2d<f32>;
@group(0) @binding(7) var fieldSampler:sampler;
@group(0) @binding(11) var flowMap:texture_2d<f32>;
@group(0) @binding(12) var flowSampler:sampler;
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
${WGSL_WATER_LIGHTING}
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
fn sampleSkyReflection(dir:vec3f,l:vec3f,sunHaloScale:f32)->vec3f{
 let r=normalize(vec3f(dir.x,max(dir.y,0.02),dir.z));
 let c=max(dot(r,l),0.0);
 let sky=mix(u.horizon.rgb,u.zenith.rgb,pow(saturate(r.y),0.58))
     +u.light.rgb*(pow(c,96.0)*0.42+pow(c,720.0)*2.2)*u.sun.w*0.3*sunHaloScale;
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
  // Macro waves, capillary ripples, obstacle-deflected flow & wake field.
  let macroN = normalize(i.normal);
  let flowUv = (i.world.xz - u.bounds.xy) * u.bounds.zw;
  let inFlow = u.riverA.w > 0.5 && all(flowUv >= vec2f(0.005)) && all(flowUv <= vec2f(0.995));
  let flowSample = select(vec4f(0.5, 0.5, 1.0, 0.5), textureSampleLevel(flowMap, flowSampler, flowUv, 0), inFlow);
  let flowVec = (flowSample.rg * 2.0 - 1.0) * (u.riverB.x * (0.25 + 0.75 * flowSample.b));
  let flowRelief = flowSample.a;
  let useFlow = u.riverA.w > 0.5 && u.riverB.x > 0.001;
  let flowCycle = max(u.riverB.y, 0.5);
  let camDistM = camDist / max(u.params[2].w, 1e-4);
  let detailN = select(
    evaluateDetailWaveNormal(i.world.xz, u.eye.w, u.detail.x, u.detail.y, u.scroll.xy, u.scroll.zw, u.detail.z, camDistM),
    evaluateDualPhaseFlowNormal(i.world.xz, u.eye.w, flowVec, flowCycle, u.detail.x, u.detail.y, u.scroll.xy, u.scroll.zw, u.detail.z, camDistM),
    useFlow
  );
  var N = blendNormalsWhiteout(macroN, detailN);

  if (u.flags.z == 1) {
    let baseUvA = i.world.xz * (u.detail.x * 0.35);
    let rot = mat2x2f(0.883, 0.469, -0.469, 0.883);
    let baseUvB = (rot * i.world.xz) * (u.detail.x * 0.54) + vec2f(0.37, 0.61);
    var blendedMap = vec3f(0.0, 0.0, 1.0);
    if (useFlow) {
      let jitter = latticeNoise(i.world.xz * 0.2) * 0.26;
      let p0 = fract(u.eye.w / flowCycle + jitter);
      let p1 = fract(u.eye.w / flowCycle + 0.5 + jitter);
      let w0 = abs(1.0 - 2.0 * p0);
      let adv0 = flowVec * (u.detail.x * 0.35) * ((p0 - 0.5) * flowCycle);
      let adv1 = flowVec * (u.detail.x * 0.35) * ((p1 - 0.5) * flowCycle);
      let n0 = textureSample(normalMap, normalSampler, baseUvA - adv0).xyz * 2.0 - 1.0;
      let n1 = textureSample(normalMap, normalSampler, baseUvA - adv1 + vec2f(0.41, 0.63)).xyz * 2.0 - 1.0;
      let nB0 = textureSample(normalMap, normalSampler, baseUvB - (rot * adv0) * 1.15).xyz * 2.0 - 1.0;
      let nB1 = textureSample(normalMap, normalSampler, baseUvB - (rot * adv1) * 1.15 + vec2f(0.29, 0.71)).xyz * 2.0 - 1.0;
      let mapNA = mix(n1, n0, w0);
      let mapNB = mix(nB1, nB0, w0);
      let invGain = inverseSqrt(max(w0 * w0 + (1.0 - w0) * (1.0 - w0), 0.5));
      blendedMap = normalize(vec3f(
        (mapNA.xy * 0.64 + mapNB.xy * 0.36) * invGain,
        max(mapNA.z * mapNB.z, 0.05)
      ));
    } else {
      let uvA = baseUvA + u.scroll.xy * u.eye.w * 0.25;
      let uvB = baseUvB + u.scroll.zw * u.eye.w * 0.32;
      let mapNA = textureSample(normalMap, normalSampler, uvA).xyz * 2.0 - 1.0;
      let mapNB = textureSample(normalMap, normalSampler, uvB).xyz * 2.0 - 1.0;
      blendedMap = normalize(vec3f(mapNA.xy * 0.64 + mapNB.xy * 0.36, max(mapNA.z * mapNB.z, 0.05)));
    }
    let slopeLen = max(length(blendedMap.xy), 1e-4);
    blendedMap = normalize(vec3f(
      blendedMap.xy * min(1.0, 0.82 / slopeLen),
      blendedMap.z
    ));
    let mapFade = 1.0 - smoothstep(20.0, 64.0, camDistM) * 0.45;
    let frame = cotangentFrame(N, dpdx(i.world), -dpdy(i.world), dpdx(baseUvA), -dpdy(baseUvA));
    N = normalize(frame * vec3f(blendedMap.xy * u.light.w * 0.78 * mapFade, blendedMap.z));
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
    var windowSky = sampleSkyReflection(vec3f(refractedAirDir.x, abs(refractedAirDir.y), refractedAirDir.z), L, 1.0);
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

  // Sky + volumetric cloud reflection occluded by overhanging forest canopy near banks
  let sunShadow = waterShadowVisibility(i.world, i.normal, NdotL);
  let bankMask = (1.0 - smoothstep(0.06, 0.86, i.shore)) * saturate(u.riverB.z);
  let skyReflRaw = sampleSkyReflection(reflect(-V, N), L, u.riverC.x);
  let canopyTint = mix(u.ambient.rgb * u.ambient.w, skyReflRaw, saturate(dot(u.reflectionTint.rgb, vec3f(0.333))));
  var reflectCol = mix(canopyTint, skyReflRaw * u.reflectionTint.rgb, 0.72) * u.riverA.y;
  reflectCol = mix(reflectCol, u.canopy.rgb * (0.45 + 0.55 * u.ambient.w), bankMask);
  let waveTilt = saturate(length(N.xz - macroN.xz) * 1.65);
  let effFresnel = clamp(fresnel * (1.0 - bankMask * 0.58) + waveTilt * 0.06 * (1.0 - bankMask * 0.45), 0.0, 1.0);
  // Microfacet roughness varies with local wave slope, distance footprint and grazing angle.
  let waveRough = clamp(length(N.xz - macroN.xz) * 0.9, 0.0, 0.35);
  let specRough = clamp(
    u.canopy.w + waveRough * 0.22 + smoothstep(6.0, 48.0, camDistM) * 0.04 + (1.0 - NdotV) * 0.015,
    0.025, 0.36
  );
  // Dielectric GGX weighted by Schlick Fresnel F(V·H): F0≈0.02 rather than metal-like reflectance.
  let ggxTight = evaluateWaterSpecularFresnelGGX(N, V, L, specRough, effF0);
  let ggxGlint = evaluateWaterSpecularFresnelGGX(N, V, L, clamp(specRough * 2.2, 0.1, 0.3), effF0) * 0.25;
  let sunGlitter = u.light.rgb * ((ggxTight + ggxGlint) * u.sun.w * sunShadow * u.riverC.x);

  // Backlit crests.
  let thinCrest = pow(clamp(i.crest, 0.0, 1.0), 1.5) * smoothstep(0.12, 0.68, i.shore);
  let backScatter = pow(clamp(dot(V, normalize(-L + N * 0.38)), 0.0, 1.0), 3.6);
  let sssGlow = u.shallow.rgb * u.light.rgb * (backScatter * thinCrest * u.sun.w * sunShadow * 0.56);

  // Volume irradiance. Low-light readability: moonlit sky ambient still scatters through the
  // water volume when the night LUT crushes deep shadows; bounded so daylight stays unchanged.
  let ambientIrr = u.ambient.rgb * (u.ambient.w * 0.92);
  let ambientLum = dot(ambientIrr, vec3f(0.2126, 0.7152, 0.0722));
  let nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2);
  let waterIrradiance = ambientIrr * nightScatterLift + u.light.rgb * ((0.24 + 0.76 * max(L.y, 0.0)) * u.sun.w * (0.26 + 0.74 * sunShadow) * 0.35);

  var underwaterCol:vec3f;
  var rawBg = vec3f(0.0);
  var bgTransWeight = vec3f(0.0);
  var refractedScene = vec3f(0.0);
  var opticalDepth = 2.8;
  var shoreDepth = 2.8;
  var debugVertDepth = 0.0;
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
      N.x * 0.88 + detailN.x * 0.32 + rippleSlope.x * 0.48,
      max(N.y, 0.25),
      N.z * 0.88 + detailN.z * 0.32 + rippleSlope.y * 0.48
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
    debugVertDepth = select(shoreDepth, vertDepth, hasSeabed);

    // SceneColorPyramid depth-dependent turbidity blur (ADR-0019 / ADR-0136)
    let turb = u.riverC.y;
    let turbidityLod = clamp(
      (smoothstep(max(0.06, 0.65 - turb * 0.5), max(1.2, 5.2 - turb * 2.2), opticalDepth)
        + turb * 0.36 * smoothstep(0.05, 0.35, shoreDepth)) * min(u.camera.w, 1.85),
      0.0,
      1.85
    );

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
      refractedScene += caustics * u.light.rgb * (u.caustic.y * shallowIn * deepOut * sunFade * sunShadow * 0.98);
    }

    // Wavelength-dependent RGB Beer-Lambert absorption modulated by boulder-vs-channel relief & turbidity
    let effOptDepth = max(0.03, opticalDepth + (0.5 - flowRelief) * u.riverB.w * smoothstep(0.05, 0.45, shoreDepth));
    let transmittance = exp(-effOptDepth * (u.absorption.rgb + vec3f(turb * 0.75)));
    let volumeColor = mix(u.deep.rgb, u.shallow.rgb, exp(-effOptDepth * 0.46)) * waterIrradiance;
    var edgeDark = 1.0;
    if (u.riverA.z > 0.001) {
      edgeDark = 1.0 - (1.0 - smoothstep(0.0, max(u.reflectionTint.w, 0.05), shoreDepth)) * clamp(u.riverA.z, 0.0, 0.85);
    }
    let bgUnderwater = refractedScene * transmittance * edgeDark;
    let volUnderwater = volumeColor * (1.0 - transmittance) * edgeDark;
    underwaterCol = bgUnderwater + volUnderwater;
    bgTransWeight = transmittance * edgeDark;
  } else {
    underwaterCol = mix(u.deep.rgb, u.shallow.rgb, 0.45) * waterIrradiance;
    debugVertDepth = 2.8;
  }

  let dynResult = evaluateWaterDynamicLights(i.world, N, V, specRough, effF0, u.shallow.rgb, effFresnel, u.eye.w, u.params[3].w);
  let dynSpecular = dynResult.specular;
  let dynScatter = max(dynResult.total - dynSpecular, vec3f(0.0)) * select(1.0, clamp(smoothstep(0.04, 0.55, opticalDepth), 0.15, 1.0), u.flags.x == 1);
  let dynLights = dynSpecular + dynScatter;
  let waterRgb = mix(underwaterCol + sssGlow, reflectCol, effFresnel) + sunGlitter + dynLights;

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

  let foamLit = u.foam.rgb * (u.ambient.rgb * u.ambient.w + u.light.rgb * (0.35 + 0.65 * NdotL) * u.sun.w * sunShadow * 0.48);
  var shadedFinal: vec3f;
  if (u.flags.x == 1) {
    let shoreBlend = smoothstep(0.0, 0.11, shoreDepth);
    let kWater = (1.0 - effFresnel) * (1.0 - totalFoam);
    let bgPart = mix(rawBg, refractedScene * bgTransWeight * kWater, shoreBlend);
    let bgWeight = mix(vec3f(1.0), bgTransWeight * kWater, shoreBlend);
    let ownWater = ((underwaterCol - refractedScene * bgTransWeight) + sssGlow) * (1.0 - effFresnel) + reflectCol * effFresnel + sunGlitter + dynLights;
    let ownPart = mix(vec3f(0.0), mix(ownWater, foamLit, totalFoam), shoreBlend);
    shadedFinal = bgPart + applyWorldOverlay(ownPart, i.world) - applyWorldOverlay(vec3f(0.0), i.world) * bgWeight;
    if (u.params[1].w > 0.0) {
      shadedFinal = mix(applyWorldOverlay(u.horizon.rgb, i.world), shadedFinal, smoothstep(0.0, u.params[1].w, 1.0 - i.uv.y));
    }
  } else {
    var fb = mix(waterRgb, foamLit, totalFoam);
    if (u.params[1].w > 0.0) { fb = mix(u.horizon.rgb, fb, smoothstep(0.0, u.params[1].w, 1.0 - i.uv.y)); }
    shadedFinal = applyWorldOverlay(fb, i.world);
  }
  let alpha=select(saturate(0.68+fresnel*0.3+totalFoam*0.3),1.0,u.flags.x==1);
  let rough=clamp(0.062+u.detail.z*0.13+totalFoam*0.34,0.062,0.38);
  let strength=u.params[0].w;
  let mask=select(clamp(0.24*min(strength,1.5)*(1.0-totalFoam*0.92)*smoothstep(0.02,0.24,shoreDepth),0.0,0.82),0.0,strength<=0.001);
  let debugView = i32(u.riverC.z + 0.5);
  if (debugView > 0) {
    // Debug payloads stay linear HDR like normal water shading; the scene post chain applies
    // tone mapping + gamma once, so no extra sRGB encoding here (otherwise contrast washes out).
    var dbgCol = shadedFinal;
    if (debugView == 1) {
      let baseTint = select(
        mix(u.deep.rgb, u.shallow.rgb, 0.45),
        mix(u.deep.rgb, u.shallow.rgb, exp(-max(0.03, opticalDepth) * 0.46)),
        u.flags.x == 1
      );
      dbgCol = clamp(baseTint * 1.8, vec3f(0.0), vec3f(1.0));
    } else if (debugView == 2) {
      let nEnc = clamp(vec3f(0.5 + N.x * 1.8, 0.5 + N.z * 1.8, 0.5 + (N.y - 0.5) * 0.5), vec3f(0.0), vec3f(1.0));
      dbgCol = nEnc * nEnc;
    } else if (debugView == 3) {
      let t = clamp((specRough - 0.12) / 0.18, 0.0, 1.0);
      dbgCol = mix(vec3f(0.015, 0.05, 0.22), vec3f(0.85, 0.38, 0.05), t);
    } else if (debugView == 4) {
      dbgCol = vec3f(0.0);
    } else if (debugView == 5) {
      let t = sqrt(clamp(effFresnel, 0.0, 1.0));
      dbgCol = mix(vec3f(0.015, 0.025, 0.10), vec3f(0.85, 0.72, 0.45), t);
    } else if (debugView == 6) {
      dbgCol = clamp(reflectCol, vec3f(0.0), vec3f(1.0));
    } else if (debugView == 7) {
      let directSpec = sunGlitter + dynSpecular;
      dbgCol = (directSpec / (vec3f(1.0) + directSpec)) * 0.85;
    } else if (debugView == 8) {
      let t = clamp(debugVertDepth / 2.2, 0.0, 1.0);
      dbgCol = mix(vec3f(0.01, 0.04, 0.14), vec3f(0.35, 0.85, 1.0), t);
    }
    return SurfaceOut(vec4f(encode(dbgCol), 1.0), packSurface(N, specRough, 0.0));
  }
  return SurfaceOut(vec4f(encode(shadedFinal),alpha),packSurface(N,rough,mask));
}
`;
