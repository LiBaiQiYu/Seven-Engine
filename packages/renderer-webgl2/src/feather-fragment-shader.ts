import { LIGHTS_UBO_CHUNK } from './gl-lights-ubo';
import {
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  PBR_BRDF_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { SURFACE_FX_CHUNK } from './surface-fx-chunk';
import { CLIPPING_PLANES_CHUNK } from './gl-clipping';

/**
 * GLSL ES 3.00 procedural feather fragment shader (ADR-0107): procedural barbs, shaft,
 * scallop rims, alpha-to-coverage comb edges, fwidth LOD and platelet structural colour.
 */

export const FEATHER_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec3 v_iriNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;
in vec4 v_base;
in vec4 v_tip;
in vec4 v_iri;
in vec4 v_iri2;
in vec4 v_fdata;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform float u_iblIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform float u_shadowNormalBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;
uniform int u_csmCascadeCount;
uniform mat4 u_csmMatrices[4];
uniform vec4 u_csmSplits;
uniform float u_csmBlendFraction;
uniform vec4 u_viewRow2;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform int u_debugViewMode;
uniform float u_cameraFar;

uniform int u_hasEnvMap;
uniform samplerCube u_envMap;
uniform sampler2D u_brdfLut;
uniform float u_envMaxMip;
uniform float u_envRotation;
uniform int u_envMultiScatter;
uniform int u_hasIrradianceSh;
uniform vec3 u_irradianceSh[9];

uniform float u_featherFlash;
uniform float u_featherGlint;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;

${OCT_NORMAL_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${PBR_BRDF_CHUNK}
${SURFACE_FX_CHUNK}
${LIGHTS_UBO_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}
${CLIPPING_PLANES_CHUNK}

vec3 featherRotateEnvY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
vec3 featherEnvShIrradiance(vec3 n) {
  vec3 c = u_irradianceSh[0] * 0.28209479
    + u_irradianceSh[1] * (0.48860251 * n.y)
    + u_irradianceSh[2] * (0.48860251 * n.z)
    + u_irradianceSh[3] * (0.48860251 * n.x)
    + u_irradianceSh[4] * (1.09254843 * n.x * n.y)
    + u_irradianceSh[5] * (1.09254843 * n.y * n.z)
    + u_irradianceSh[6] * (0.31539157 * (3.0 * n.z * n.z - 1.0))
    + u_irradianceSh[7] * (1.09254843 * n.x * n.z)
    + u_irradianceSh[8] * (0.54627422 * (n.x * n.x - n.y * n.y));
  return max(c, vec3(0.0));
}

void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  vec3 geomN = normalize(v_worldNormal);
  if (!gl_FrontFacing) geomN = -geomN;
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 sunL = normalize(u_sunDir);
  vec3 iriN = normalize(v_iriNormal);
  if (!gl_FrontFacing) iriN = -iriN;

  float u = v_uv.x;
  float v = v_uv.y;
  float au = abs(u);
  float rnd = v_fdata.x;
  float channel = v_fdata.y;
  float liftAngle = v_fdata.z;
  float looseData = v_fdata.w;
  float fFuzz = channel > 3.5 ? 1.0 : 0.0;
  bool flight = channel > 2.5 && !(channel > 3.5);
  bool scale = channel > 0.5 && !flight && !(channel > 3.5);
  bool scallop = scale && channel < 1.5;
  float loose = flight ? 0.0 : v_tip.a;
  float plush = scale ? 0.0 : smoothstep(0.62, 0.85, loose);
  float fIriMask = 0.0;
  float fBarb = 0.0;
  float fEdge = 0.0;
  float fBarbRand = 0.5;
  float fBarbHue = 0.5;
  float fSoft = 0.0;
  float fTilt = 0.0;
  float fCover = v_iri2.a;
  vec3 pig = v_tip.rgb;

  if (fFuzz > 0.5) {
    // Downy shell: procedural short hairs arranged in two offset comb layers, with fwidth LOD.
    float layer = v_iri2.a;
    float density = v_tip.a * mix(1.0, 0.55, layer);
    float sway = sin(v * 11.0 + floor(u * 0.07) * 2.1) * 1.3 + sin(v * 4.3 + u * 0.021) * 2.2;
    float alpha = 0.0;
    float tone = 0.5;
    float dash = 0.0;
    float pick = 0.5;
    float plushF = smoothstep(0.82, 1.0, v_tip.a);
    for (int o = 0; o < 2; o++) {
      float fo = float(o);
      float cx = (u + sway) * (1.0 + 0.63 * fo) + fo * 17.3 + layer * 5.7;
      float colId = floor(cx);
      float hc = fract(sin(colId * 12.9898 + fo * 4.1 + layer * 9.7) * 43758.5453);
      float len = mix(0.018, 0.045, hc);
      float sy = v / len + hc * 13.0;
      float seg = floor(sy);
      float fy = fract(sy);
      float hs = fract(sin((colId + seg * 57.0) * 78.233 + fo * 1.7) * 24634.6345);
      float fx = fract(cx) - 0.5 + (hs - 0.5) * 0.5 * fy + sin(v * 70.0 + hc * 40.0) * 0.12;
      float w = 1.0 - smoothstep(0.14, 0.36, abs(fx));
      float taper = smoothstep(0.0, 0.12, fy) * (1.0 - smoothstep(0.5, 1.0, fy));
      float a = step(1.0 - density, hs) * w * taper;
      if (a > alpha) {
        alpha = a;
        tone = fract(hs * 7.31);
        dash = smoothstep(0.25, 0.5, fy) * (1.0 - smoothstep(0.5, 0.8, fy)) * w;
        pick = fract(hs * 3.17 + hc);
      }
    }
    float lodF = clamp(fwidth(u) * 1.3, 0.0, 1.0);
    alpha = mix(alpha, density * 0.45, lodF);
    alpha *= smoothstep(0.34, 0.74, abs(dot(geomN, V)));
    pig = mix(v_base.rgb, v_tip.rgb, 0.75) *
      mix(mix(0.55, 0.75, plushF) + mix(0.9, 0.4, plushF) * tone, mix(1.0, 0.95, plushF), lodF);
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float outAlphaFuzz = clamp(alpha + (ign - 0.5) * 0.3 * min(alpha * 3.0, 1.0), 0.0, 1.0);
    fBarb = 0.0;
    fEdge = 0.0;
    fSoft = 1.0;
    fTilt = 0.35;
    fBarbRand = mix(pick, 0.5, lodF);
    fBarbHue = mix(tone, 0.5, lodF);
    fIriMask = mix(step(0.62, pick) * dash * 2.6, 0.4, lodF);
    float roughF = clamp(0.95 + 0.06 * fBarb, 0.08, 1.0);
    vec3 baseF = pig;
    // Feather down is nearly pure diffuse with a faint grazing rim.
    float shadowF = 1.0;
    if (u_shadowEnabled == 1) {
      if (u_csmCascadeCount > 1) {
        float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
        shadowF = sampleCsmShadow(u_shadowMap, v_worldPos, geomN, u_shadowNormalBias, viewZ,
          u_csmMatrices, u_csmSplits, u_csmCascadeCount, u_csmBlendFraction, u_shadowBias, max(dot(geomN, sunL), 0.0), u_shadowPcf);
      } else {
        shadowF = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, max(dot(geomN, sunL), 0.0), u_shadowPcf);
      }
    }
    vec3 sunRadF = u_sunColor * (u_sunIntensity * shadowF);
    vec3 LoF = evaluateDirectPbr(geomN, V, sunL, sunRadF, baseF, 0.0, roughF, vec3(0.04));
    LoF += evaluateDynamicLights(v_worldPos, geomN, V, baseF, 0.0, roughF, vec3(0.04), true);
    vec3 ambientIrrF = mix(u_ambientGround, u_ambientSky, geomN.y * 0.5 + 0.5) * u_ambientIntensity;
    if (u_hasEnvMap == 1 && u_hasIrradianceSh == 1) {
      ambientIrrF = featherEnvShIrradiance(featherRotateEnvY(geomN, u_envRotation)) * u_ambientIntensity;
    } else if (u_hasEnvMap == 1) {
      ambientIrrF = mix(u_ambientGround, u_ambientSky, geomN.y * 0.5 + 0.5) * u_ambientIntensity;
    }
    vec3 colorF = LoF + baseF * ambientIrrF / PI + ambientIrrF / PI * 0.12;
    float NdotVF = max(dot(geomN, V), 0.001);
    vec3 flashF = v_base.rgb * pow(clamp(dot(iriN, V) + (fBarbRand - 0.5) * fTilt, 0.0, 1.0), max(v_iri.a * 32.0, 1.0)) * (ambientIrrF / PI * 2.2 + 0.05) * u_featherFlash;
    flashF += v_base.rgb * pow(max(dot(geomN, V), 0.0), 3.0) * 0.0;
    colorF += flashF * fIriMask;
    float fresF = pow(clamp(1.0 - dot(geomN, V), 0.0, 1.0), 3.0);
    colorF += baseF * ambientIrrF / PI * fresF * 1.6;
    float outAlpha = outAlphaFuzz;
    if (u_debugViewMode == 1) {
      outColor = vec4(geomN * 0.5 + 0.5, outAlpha);
      outSurface = vec4(0.5, 0.5, 1.0, 0.0);
      return;
    }
    if (outAlpha < 0.03) discard;
    vec3 finalF = applyWorldOverlay(colorF, v_worldPos);
    if (u_applyOutputEncoding == 1) finalF = applyToneMappingAndGamma(finalF, u_toneMappingMode, u_exposure, u_gamma);
    outColor = vec4(min(finalF, vec3(65504.0)), outAlpha);
    outSurface = vec4(encodeOctNormal(geomN), roughF, 0.0);
    return;
  }

  // ---- vane shading (contour feathers, gorget/crown scales, flight blades) ----
  // barb fan coordinates
  float outline = mix(0.5, 1.0, smoothstep(0.0, 0.5, v)) * pow(max(1.0 - pow(clamp((v - 0.5) / 0.5, 0.0, 1.0), 1.9), 0.0001), 0.53);
  float fanX = u * outline / (v + 0.4) * 1.4;
  float sFan = u / (0.5 + 0.6 * v);
  sFan += (fract(rnd * 23.7) - 0.5) * 0.5 * v * v;
  sFan += 0.035 * sin(sFan * 9.0 + rnd * 40.0 + v * 2.5) + 0.018 * sin(sFan * 23.0 + rnd * 91.0 - v * 4.0);
  float arg = scallop
    ? sFan * mix(8.0, 12.5, fract(rnd * 57.3)) * 6.2832 + rnd * 6.28
    : flight ? v * 520.0 - au * 38.0 + rnd * 6.28
    : fanX * (scale ? 7.0 : mix(8.5, 6.5, loose)) * 6.2832 + rnd * 6.28;
  float argW = fwidth(arg);
  float lod = smoothstep(1.2, 3.0, argW);
  float id = floor(arg / 6.2832 + 0.5);
  float h = fract(sin(id * 12.9898 + rnd * 78.233) * 43758.5453);
  float h2 = fract(sin(id * 39.3468 + rnd * 11.135) * 24634.6345);
  float strand = scallop
    ? smoothstep(0.03 + 0.14 * h, 0.3 + 0.3 * h, 0.5 + 0.5 * cos(arg))
    : smoothstep(0.3, 0.78, 0.5 + 0.5 * cos(arg));
  float ridge = 0.5 + 0.5 * cos(arg);
  fBarb = (ridge * 2.0 - 1.0) * (1.0 - lod);
  fBarbRand = mix(h2, 0.5, lod);
  float shaft = 1.0 - smoothstep(0.0, flight ? 0.07 : 0.09, au);
  pig = mix(v_base.rgb, v_tip.rgb, flight ? 0.5 : mix(smoothstep(0.3, 1.0, v), 0.62 + 0.3 * v, plush));
  float coverShadow = fCover * (1.0 - clamp(liftAngle * 1.6, 0.0, 0.8));
  float bare = smoothstep(coverShadow - 0.3, coverShadow + 0.12, v + 0.1 * (1.0 - au));
  float occ = flight ? mix(0.5, 1.0, smoothstep(0.0, 0.25, v)) : mix(scale ? 0.42 : mix(0.74, 0.96, plush), 1.0, bare);
  float edge = scallop
    ? (v > 0.5 ? length(vec2(u, (v - 0.5) * 2.0)) : au * 0.85)
    : max(au, (v - 0.55) / 0.45);
  float rim = scale ? -smoothstep(0.8, 1.0, edge) * 0.45 : 0.0;
  pig *= occ * (1.0 + (flight ? 0.26 : scale ? 0.35 : 0.0) * fBarb) * (1.0 + rim);
  if (!flight && !scale) {
    pig *= mix(mix(mix(0.3, 0.74, plush), mix(1.3, 1.08, plush), strand), 0.86, lod) * (0.88 + 0.24 * mix(h, 0.5, lod));
  }
  fBarbHue = flight || scale ? 0.5 : mix(0.55 * fract(rnd * 5.31) + 0.45 * fract(h2 * 3.7 + h), 0.5, lod * 0.6);
  if (!flight && !scale) {
    float r1 = fract(rnd * 17.13);
    float r2 = fract(rnd * 41.71);
    pig *= mix(vec3(1.05, 0.98, 0.93), vec3(0.95, 0.98, 1.06), r1);
    pig *= mix(0.87 + 0.26 * r2, 0.76 + 0.08 * r2, plush);
    pig *= 1.0 + 0.2 * step(0.95, fract(rnd * 7.73)) * smoothstep(0.6, 1.0, v);
  }
  if (flight) {
    float lead = u * sign(v_iri2.a - 0.5) * (gl_FrontFacing ? 1.0 : -1.0);
    float strip = smoothstep(-0.5, 1.0, lead);
    pig *= mix(vec3(1.12, 0.96, 0.9), vec3(0.9, 0.96, 1.12), rnd);
    pig *= mix(0.42, 1.25, strip * strip);
    float quill = 1.0 - smoothstep(0.012, 0.05, au);
    float groove = smoothstep(0.03, 0.07, au) * (1.0 - smoothstep(0.07, 0.16, au));
    pig *= 1.0 - 0.3 * groove;
    pig = mix(pig, v_base.rgb * 2.6 + 0.004, quill * (1.0 - smoothstep(0.55, 0.95, v)) * 0.85);
    pig += v_base.rgb * 1.2 * smoothstep(0.8, 0.98, lead) + v_base.rgb * 0.5 * smoothstep(0.88, 1.0, au);
    if (!gl_FrontFacing) pig = pig * 2.0 + vec3(0.006, 0.006, 0.008) * (0.4 + strip);
    fEdge = (smoothstep(0.8, 0.97, lead) + 0.35 * smoothstep(0.9, 1.0, au)) * (gl_FrontFacing ? 0.3 : 1.0);
  } else {
    pig *= mix(1.0, 0.72, shaft * (scallop ? 0.0 : 0.7 - 0.5 * plush));
  }

  // Alpha-to-coverage comb outline with mip/fwinth LOD fallback.
  float alphaAC = 1.0;
  float aa = max(fwidth(edge), 1e-4);
  if (!flight) {
    float cut = mix(scale ? 0.7 : mix(0.62, 0.45, loose), 1.03, h * h) - (h2 < 0.05 + 0.1 * loose ? 0.45 : 0.0);
    if (scallop) cut = 1.0 - 0.13 * h2 * h2 - (h < 0.07 ? 0.12 : 0.0);
    float alive = 1.0 - smoothstep(cut - aa, cut + aa, edge);
    if (scallop) alive *= 1.0 - (1.0 - strand) * smoothstep(0.78, 0.93, edge);
    float open = scale ? 0.0 : smoothstep(mix(0.55, 0.1, loose), mix(0.95, 0.7, loose), max(edge, v * 0.9)) * mix(0.75, 1.0, loose);
    float gap = (1.0 - strand) * open;
    float fine = alive * (1.0 - gap);
    float farA = 1.0 - smoothstep(mix(0.82, 0.5, loose), 1.06, edge) * mix(0.35, 0.8, loose);
    alphaAC = mix(fine, farA, lod);
  } else {
    float notch = step(h2, 0.035) * smoothstep(0.55, 0.75, au) * (1.0 - lod);
    alphaAC = 1.0 - notch * smoothstep(0.2, 0.5, 1.0 - ridge);
  }

  // Structural colour: platelet normal lobe feeding a hue slide between iri and iri2.
  float streak = mix(strand * (0.25 + 2.3 * h * h), 0.55 * (1.0 + 1.6 * step(0.9, fract(rnd * 3.77))), lod);
  float scaleEdge = 1.0 - 0.6 * smoothstep(0.8, 1.0, edge);
  fIriMask = flight
    ? 1.0
    : scale
      ? (scallop ? mix(0.3, 1.0, bare) : bare) *
        mix((0.3 + 0.95 * strand) * (scallop ? 0.62 + 0.85 * h * h : 1.0), 0.62 + 0.18 * ridge, lod) *
        (1.0 - (scallop ? 0.0 : 0.3) * shaft) * scaleEdge
      : bare * streak;
  fSoft = (flight || scale) ? 0.0 : 1.0;
  fTilt = scallop ? 0.16 : fSoft * 0.35;
  float roughV = clamp(
    (channel > 3.5 ? 0.95 : flight ? 0.8 : scale ? 0.55 : 0.92) + 0.06 * fBarb,
    0.08,
    1.0
  );
  vec3 base = pig;

  // Lighting (Matte plumage: direct/indirect specular strongly attenuated, diffuse + flash dominate).
  vec3 F0 = vec3(0.04);
  float metallic = 0.0;
  float shadow = 1.0;
  if (u_shadowEnabled == 1) {
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      shadow = sampleCsmShadow(u_shadowMap, v_worldPos, geomN, u_shadowNormalBias, viewZ,
        u_csmMatrices, u_csmSplits, u_csmCascadeCount, u_csmBlendFraction, u_shadowBias, max(dot(geomN, sunL), 0.0), u_shadowPcf);
    } else {
      shadow = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, max(dot(geomN, sunL), 0.0), u_shadowPcf);
    }
  }
  vec3 sunRadiance = u_sunColor * (u_sunIntensity * shadow);
  float NdotL = max(dot(geomN, sunL), 0.0);
  float NdotV = max(dot(geomN, V), 0.001);
  float directSpecScale = flight ? 0.18 : fSoft > 0.5 ? 0.06 : 0.22;
  float indirectSpecScale = flight ? 0.12 : fSoft > 0.5 ? 0.06 : 0.3;
  vec3 Lo = vec3(0.0);
  if (NdotL > 0.0) {
    vec3 H = normalize(V + sunL);
    float NdotH = max(dot(geomN, H), 0.0);
    float HdotV = max(dot(H, V), 0.0);
    float D = distributionGGX(NdotH, roughV);
    float vis = visibilitySmithGGX(NdotV, NdotL, roughV);
    vec3 F = fresnelSchlick(HdotV, F0);
    float fDiel = fresnelSchlick(HdotV, vec3(0.04)).r;
    vec3 diffuseTerm = ((1.0 - fDiel) * base) / PI;
    vec3 specTerm = (D * vis) * F * directSpecScale;
    Lo += (diffuseTerm + specTerm) * sunRadiance * NdotL;
  }
  Lo += evaluateSubsurfaceBounce(geomN, V, sunL, sunRadiance, base);
  Lo += evaluateDynamicLights(v_worldPos, geomN, V, base, metallic, roughV, F0, true);

  vec3 ambientIrr = mix(u_ambientGround, u_ambientSky, geomN.y * 0.5 + 0.5) * u_ambientIntensity;
  vec3 ambient = vec3(0.0);
  if (u_hasEnvMap == 1) {
    vec3 Nrot = featherRotateEnvY(geomN, u_envRotation);
    vec3 Rrot = featherRotateEnvY(reflect(-V, geomN), u_envRotation);
    vec2 brdfUv = vec2(clamp(NdotV, 0.001, 0.999), clamp(roughV, 0.001, 0.999));
    vec2 brdfSample = texture(u_brdfLut, brdfUv).rg;
    vec3 Fss = F0 * brdfSample.x + brdfSample.y;
    float Ess = brdfSample.x + brdfSample.y;
    float Ems = max(1.0 - Ess, 0.0);
    vec3 Favg = F0 + (vec3(1.0) - F0) / 21.0;
    vec3 Fms = (Ess * Favg) / max(vec3(1.0) - Favg * Ems, vec3(1e-4));
    vec3 specWeight = u_envMultiScatter == 1 ? (Fss + Fms * Ems) : Fss;
    vec3 prefiltered = textureLod(u_envMap, Rrot, roughV * u_envMaxMip).rgb;
    vec3 specIbl = prefiltered * specWeight * u_iblIntensity * indirectSpecScale;
    vec3 irr = u_hasIrradianceSh == 1
      ? featherEnvShIrradiance(Nrot) * u_ambientIntensity
      : ambientIrr;
    ambientIrr = irr;
    vec3 kS = clamp(specWeight, vec3(0.0), vec3(1.0));
    vec3 diffIbl = (vec3(1.0) - kS) * base * irr;
    ambient = diffIbl + specIbl;
  } else {
    ambient = evaluateAnalyticIbl(geomN, V, sunL, u_sunColor, u_ambientSky, u_ambientGround,
      u_ambientIntensity, u_iblIntensity, base, metallic, roughV, F0, 1.0);
  }
  vec3 ambientRadiance = ambientIrr / PI;

  // Structural colour lobe + directional glint.
  float c = clamp(dot(iriN, V) + (fBarbRand - 0.5) * fTilt, 0.0, 1.0);
  float power = max(v_iri.a * 32.0, 1.0);
  float strength = v_base.a * 4.0;
  vec3 colV = mix(v_iri2.rgb, v_iri.rgb, smoothstep(0.3, 0.8, c));
  float fGold = fSoft * clamp((0.4 - fBarbHue) / 0.4, 0.0, 1.0) * 0.85;
  float fTeal = fSoft * clamp((fBarbHue - 0.68) / 0.32, 0.0, 1.0) * 0.6;
  colV = mix(colV, vec3(colV.g * 1.15, colV.g * 1.05, colV.b * 0.25), fGold);
  colV = mix(colV, vec3(colV.r * 0.5, colV.g * 0.95, colV.g * 0.95), fTeal);
  float lobeV = pow(c, power);
  vec3 flash = colV * lobeV * (ambientRadiance * 2.2 + 0.05) * u_featherFlash;
  vec3 Hsun = normalize(sunL + V);
  float nh = max(dot(iriN, Hsun), 0.0);
  float cl = max(dot(iriN, sunL), 0.0);
  vec3 colL = mix(v_iri2.rgb, v_iri.rgb, smoothstep(0.3, 0.8, nh));
  colL = mix(colL, vec3(colL.g * 1.15, colL.g * 1.05, colL.b * 0.25), fGold);
  colL = mix(colL, vec3(colL.r * 0.5, colL.g * 0.95, colL.g * 0.95), fTeal);
  flash += colL * pow(nh, power * 8.0) * cl * (u_sunColor * u_sunIntensity) * 0.35 * u_featherGlint;
  vec3 fl = max(flash * strength, vec3(0.0));
  float fm = max(max(fl.r, fl.g), fl.b);
  fl *= 1.0 / (1.0 + fm / 0.55);
  vec3 structural = fl * fIriMask;
  // Free edge of a thin blade picks up sky; soft downy edges scatter at grazing angles.
  structural += vec3(0.55, 0.6, 0.75) * fEdge * (ambientRadiance * 0.22 + 0.003);
  float fres = pow(clamp(1.0 - dot(geomN, V), 0.0, 1.0), 3.0);
  vec3 rimDiffuse = base * ambientRadiance * fres * mix(2.5, 1.6, fSoft);
  vec3 color = Lo + ambient + rimDiffuse + structural;

  if (u_debugViewMode == 1) {
    outColor = vec4(geomN * 0.5 + 0.5, alphaAC);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }
  if (u_debugViewMode == 2) {
    float linD = clamp(length(u_cameraPos - v_worldPos) / max(u_cameraFar, 1.0), 0.0, 1.0);
    float vis = 1.0 - clamp(log(1.0 + linD * 24.0) / log(25.0), 0.0, 1.0);
    outColor = vec4(vec3(vis), alphaAC);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }
  if (alphaAC < 0.02) discard;
  color = applyWorldOverlay(color, v_worldPos);
  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(min(color, vec3(65504.0)), alphaAC);
  outSurface = vec4(encodeOctNormal(geomN), roughV, 0.0);
}
`;
