import { LIGHT_PROBE_GI_CHUNK } from './gi-shader-chunk';
import {
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { SURFACE_FX_CHUNK } from './surface-fx-chunk';

/**
 * GLSL ES 3.00 GPU-Instanced Interactive Grass Meadow Shaders (ADR-0023).
 *
 * Features:
 * - Single-draw-call rendering of 15,000+ curved 3D grass blades
 * - Rolling global gust waves + localized radial wind shockwave impulses
 * - Up to 8 real-time sphere interactors parting & flattening blades with preserved arc length
 * - Root-to-tip ambient occlusion, backlit SSS translucency, 3-cascade CSM shadows,
 *   world cloud shadows, 3D L2 SH Light Probe GI, WorldOverlay Fog-of-War, and MRT surface output.
 */
export const GRASS_VERTEX_SHADER = `#version 300 es
precision highp float;

#define MAX_GRASS_INTERACTORS 8

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
// Per-instance attributes (divisor = 1)
layout(location = 3) in vec4 a_instPosYaw;   // xyz = world root, w = yaw radians
layout(location = 4) in vec4 a_instScaleVar; // x = height, y = width, z = colorVar, w = leanBias

uniform mat4 u_viewProjection;
uniform mat4 u_lightViewProjection;
uniform float u_shadowNormalBias;
uniform vec3 u_windDir;
uniform vec4 u_windParams;      // x=speed, y=gustStrength, z=gustFreq, w=time
uniform float u_grassWindStrength;
uniform vec4 u_windImpulses[2]; // xyz=center, w=radius
uniform vec2 u_windImpData[2];  // x=strength, y=progress
uniform int u_interactorCount;
uniform vec4 u_interactors[MAX_GRASS_INTERACTORS]; // xyz=pos, w=radius

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec4 v_shadowCoord;
out float v_bladeH;
out float v_colorVar;
out float v_trampled;

void main() {
  float h = clamp(a_texcoord.y, 0.0, 1.0);
  float bladeH = a_instScaleVar.x;
  float bladeW = a_instScaleVar.y;
  float yaw = a_instPosYaw.w;
  float lean = a_instScaleVar.w;

  // Local scaled curved blade with subtle per-blade forward lean
  vec3 lp = vec3(a_position.x * bladeW, a_position.y * bladeH, (a_position.z + h * h * lean * 0.28) * bladeH);
  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 rotP = vec3(lp.x * cy - lp.z * sy, lp.y, lp.x * sy + lp.z * cy);
  vec3 rotN = normalize(vec3(a_normal.x * cy - a_normal.z * sy, a_normal.y, a_normal.x * sy + a_normal.z * cy));

  vec3 rootPos = a_instPosYaw.xyz;
  vec3 wDir = normalize(u_windDir + vec3(1e-4, 0.0, 0.0));
  vec3 wPerp = vec3(-wDir.z, 0.0, wDir.x);

  // Rolling meadow gust wave traveling smoothly along wind direction
  float speed = u_windParams.x;
  float gustStr = u_windParams.y;
  float gustFreq = u_windParams.z;
  float t = u_windParams.w;
  float along = dot(rootPos.xz, wDir.xz);
  float crossW = dot(rootPos.xz, wPerp.xz);
  float waveA = sin(along * 0.32 - t * (2.1 + speed * 0.34) * gustFreq + cos(crossW * 0.24 - t * 0.9));
  float waveB = sin(along * 0.85 + crossW * 0.62 - t * (3.6 + speed * 0.42));
  float gustAmt = (0.48 + 0.52 * waveA) * (1.0 + gustStr * 0.55) + 0.16 * waveB;

  float bendWeight = pow(h, 1.85);
  float windAmp = min(bladeH * 0.82, speed * 0.075 * u_grassWindStrength * bladeH);
  vec3 bendXZ = wDir * (windAmp * gustAmt) + wPerp * (windAmp * 0.22 * waveB);

  // Localized radial wind shockwave impulses
  for (int i = 0; i < 2; i++) {
    float r = u_windImpulses[i].w;
    float str = u_windImpData[i].x;
    if (r > 0.05 && str > 0.001) {
      vec2 d = rootPos.xz - u_windImpulses[i].xz;
      float dist = length(d);
      if (dist < r && dist > 1e-4) {
        float prog = u_windImpData[i].y;
        float front = prog * r;
        float offset = (dist - front) / max(r * 0.26, 0.25);
        float ring = exp(-offset * offset);
        float push = str * ring * (1.0 - prog) * bladeH * 0.16;
        bendXZ.xz += (d / dist) * push;
      }
    }
  }

  // Real-time interactive entity trampling & radial parting (up to 8 live spheres / elastic trail)
  float trampleAmt = 0.0;
  for (int i = 0; i < MAX_GRASS_INTERACTORS; i++) {
    if (i >= u_interactorCount) break;
    float r = u_interactors[i].w;
    if (r <= 0.02) continue;
    vec3 diff = rootPos - u_interactors[i].xyz;
    float distXZ = length(diff.xz);
    float vertMask = 1.0 - smoothstep(r * 0.65, r * 1.9, abs(diff.y));
    if (distXZ < r && vertMask > 0.001) {
      float tPush = pow(1.0 - distXZ / r, 1.45) * vertMask;
      vec2 pushDir = distXZ > 1e-4 ? (diff.xz / distXZ) : vec2(cy, sy);
      bendXZ.xz += pushDir * (tPush * bladeH * 1.05);
      trampleAmt = max(trampleAmt, tPush);
    }
  }

  // Preserve arc length as the blade bends laterally so trampled/wind-blown grass droops naturally
  float horizDisp = length(bendXZ.xz);
  float clampedH = min(horizDisp, bladeH * 0.92);
  vec2 finalXZ = horizDisp > 1e-4 ? (bendXZ.xz * (clampedH / horizDisp)) : vec2(0.0);
  float droopY = (bladeH - sqrt(max(0.04, bladeH * bladeH - clampedH * clampedH * 0.85))) * bendWeight;

  vec3 worldPos = rootPos + rotP;
  worldPos.x += finalXZ.x * bendWeight;
  worldPos.z += finalXZ.y * bendWeight;
  worldPos.y -= droopY;

  // Tilt shading normal gently with blade bend + upward skylight bias so meadows look velvety, not noisy
  vec3 bendNormal = normalize(rotN + vec3(finalXZ.x * 0.45, 0.55 + (1.0 - h) * 0.35, finalXZ.y * 0.45));
  v_worldPos = worldPos;
  v_worldNormal = bendNormal;
  v_shadowCoord = u_lightViewProjection * vec4(worldPos + vec3(0.0, u_shadowNormalBias, 0.0), 1.0);
  v_bladeH = h;
  v_colorVar = a_instScaleVar.z;
  v_trampled = trampleAmt;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const GRASS_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec4 v_shadowCoord;
in float v_bladeH;
in float v_colorVar;
in float v_trampled;

uniform vec3 u_grassBaseColor;
uniform vec3 u_grassTipColor;
uniform vec3 u_grassSssColor;
uniform float u_grassSssStrength;
uniform float u_grassRoughness;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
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

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${OCT_NORMAL_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${WORLD_OVERLAY_CHUNK}
${LIGHT_PROBE_GI_CHUNK}
${SURFACE_FX_CHUNK}
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 sunL = normalize(u_sunDir);

  // Lush root-to-tip botanical color gradient + per-patch warm/cool tint variation + subtle root AO
  vec3 warmShift = mix(vec3(0.86, 0.96, 0.84), vec3(1.16, 1.04, 0.78), v_colorVar);
  vec3 albedo = mix(u_grassBaseColor, u_grassTipColor * warmShift, pow(v_bladeH, 0.78));
  float rootAo = mix(0.32, 1.0, pow(v_bladeH, 0.65)) * mix(1.0, 0.82, v_trampled * (1.0 - v_bladeH));

  float ndotl = max(dot(N, sunL), 0.0);
  float wrapDiff = clamp((dot(N, sunL) + 0.42) / 1.42, 0.0, 1.0);

  float shadow = 1.0;
  if (u_shadowEnabled == 1) {
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      shadow = sampleCsmShadow(
        u_shadowMap,
        v_worldPos,
        vec3(0.0, 1.0, 0.0),
        u_shadowNormalBias,
        viewZ,
        u_csmMatrices,
        u_csmSplits,
        u_csmCascadeCount,
        u_csmBlendFraction,
        u_shadowBias,
        max(ndotl, 0.25),
        u_shadowPcf
      );
    } else {
      shadow = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, max(ndotl, 0.25), u_shadowPcf);
    }
  }
  shadow *= evaluateWorldCloudShadow(v_worldPos, sunL);

  // Direct sunlight + silky blade-ridge specular glint + golden backlit SSS tip translucency
  vec3 H = normalize(sunL + V);
  float spec = pow(max(dot(N, H), 0.0), mix(18.0, 56.0, 1.0 - u_grassRoughness)) * (0.14 * v_bladeH);
  vec3 direct = (albedo * wrapDiff + vec3(spec)) * u_sunColor * (u_sunIntensity * shadow);

  float backTrans = pow(clamp(dot(V, -normalize(sunL + N * 0.32)), 0.0, 1.0), 3.0);
  vec3 sss = u_grassSssColor * u_sunColor * (backTrans * u_grassSssStrength * u_sunIntensity * v_bladeH * (0.28 + 0.72 * shadow));

  // L2 SH Light Probe GI + hemisphere ambient sky/ground bounce
  vec3 ambient;
  if (u_giEnabled == 1) {
    float giSkyVis = 1.0;
    vec3 giIrr = sampleLightProbeGi(v_worldPos, N, giSkyVis);
    ambient = giIrr * albedo * rootAo;
  } else {
    float hemi = N.y * 0.5 + 0.5;
    ambient = mix(u_ambientGround, u_ambientSky, hemi) * (u_ambientIntensity * rootAo) * albedo;
  }

  vec3 color = applyWorldOverlay(ambient + direct + sss, v_worldPos);
  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(color, 1.0);
  outSurface = vec4(encodeOctNormal(N), u_grassRoughness, 0.05);
}
`;
