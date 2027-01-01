/**
 * GLSL ES 3.00 procedural feather vertex + shadow vertex shaders (ADR-0107).
 */
import { SKINNING_UBO_CHUNK } from './gl-skinning-ubo';
import { SCENE_UBO_CHUNK } from './gl-scene-ubo';

const FEATHER_VERTEX_UNIFORMS = /* glsl */ `
${SCENE_UBO_CHUNK}
uniform mat4 u_model;
uniform mat4 u_lightViewProjection;
uniform mat3 u_normalMatrix;
uniform int u_skinningEnabled;
uniform vec4 u_featherParams; // fluff, gorget, crest, flash
uniform float u_featherLift[8];
uniform vec4 u_featherWing; // spread.L, spread.R, lift.L, lift.R
uniform vec4 u_featherWingOut;
uniform vec3 u_featherPivot;
uniform vec3 u_featherSpan;
uniform vec3 u_featherChord;
uniform mat3 u_featherPal[4];
`;

const FEATHER_DEFORM_CHUNK = /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;
layout(location = 7) in vec4 a_featherRoot;
layout(location = 8) in vec4 a_featherHinge;
layout(location = 9) in vec4 a_featherData;
layout(location = 10) in vec4 a_featherIriN;
layout(location = 11) in vec4 a_featherBase;
layout(location = 13) in vec4 a_featherTip;
layout(location = 14) in vec4 a_featherIri;
layout(location = 15) in vec4 a_featherIri2;

vec3 featherRot(vec3 v, vec3 k, float c, float s) {
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
vec3 featherWingSwing(vec3 v, bool right) {
  vec2 a = right
    ? vec2(u_featherWingOut.z, -u_featherWingOut.w)
    : vec2(-u_featherWingOut.x, u_featherWingOut.y);
  vec3 m = vec3(right ? -1.0 : 1.0, 1.0, 1.0);
  v = featherRot(v, u_featherSpan * m, cos(a.y), sin(a.y));
  return featherRot(v, u_featherChord * m, cos(a.x), sin(a.x));
}
struct FeatherDeformed {
  vec3 position;
  vec3 normal;
  vec3 iriNormal;
  vec3 base;
  vec3 tip;
  vec3 iri;
  vec3 iri2;
  float baseIriStrength;
  float loose;
  float cover;
  float rend;
  float channel;
  float liftAngle;
};
FeatherDeformed featherDeform() {
  float fRand = a_featherRoot.w;
  float fRawCoord = a_featherHinge.w;
  float fCoord = clamp(fRawCoord, 0.0, 1.0) * 7.0;
  int fI = int(min(floor(min(fCoord, 6.0)), 6.0));
  float fWave = mix(u_featherLift[fI], u_featherLift[fI + 1], fCoord - float(fI));
  float fGain = a_featherData.x;
  float fChannel = a_featherData.y;
  float fLoose = a_featherTip.w;
  float fCover = a_featherIri2.w;
  float fAng = fGain * (u_featherParams.x + fWave) * (0.6 + 0.8 * fRand);
  if (fChannel > 0.5 && fChannel < 1.5) fAng += u_featherParams.y;
  if (fChannel > 1.5 && fChannel < 2.5) fAng += u_featherParams.z;
  bool fRest = fRawCoord > 1.5 && fRawCoord < 3.5;
  bool fReal = fRawCoord > 3.5;
  bool fRight = (fRawCoord > 2.5 && fRawCoord < 3.5) || fRawCoord > 4.5;
  float fSpread = fRight ? u_featherWing.y : u_featherWing.x;
  float fUnfold = smoothstep(0.03, 0.35, fSpread);
  float fBeat = 1.0 - smoothstep(1.2, 1.6, fSpread);
  if (fRest) fAng += (fRight ? u_featherWing.w : u_featherWing.z) * (0.5 + fRand);
  float fC = cos(fAng);
  float fS = sin(fAng);
  vec3 root = a_featherRoot.xyz;
  vec3 hinge = a_featherHinge.xyz;
  vec3 normal = normalize(a_normal);
  vec3 transformed = fChannel > 3.5
    ? a_position + normal * max(fAng, -0.1) * 0.05
    : root + featherRot(a_position - root, hinge, fC, fS);
  vec3 objectNormal = featherRot(normal, hinge, fC, fS);
  vec3 fIriN = normalize(featherRot(a_featherIriN.xyz, hinge, fC, fS));
  if (fRest) {
    vec3 fPivot = vec3(fRight ? -u_featherPivot.x : u_featherPivot.x, u_featherPivot.yz);
    transformed = fPivot + featherWingSwing(transformed - fPivot, fRight);
    objectNormal = featherWingSwing(objectNormal, fRight);
    fIriN = featherWingSwing(fIriN, fRight);
    transformed = mix(transformed, root - normal * 0.03, fUnfold);
  }
  if (fReal) transformed = mix(root, transformed, fUnfold * fBeat);
  vec4 base = vec4(a_featherBase.rgb, a_featherBase.a);
  vec4 tip = vec4(a_featherTip.rgb, fLoose);
  vec4 iri = vec4(a_featherIri.rgb, a_featherIri.w);
  vec4 iri2 = vec4(a_featherIri2.rgb, fCover);
  if (fChannel > 0.5 && fChannel < 2.5) {
    mat3 m = fChannel < 1.5 ? u_featherPal[0] : u_featherPal[1];
    base.rgb = max(m * base.rgb, vec3(0.0));
    tip.rgb = max(m * tip.rgb, vec3(0.0));
    iri.rgb = max(m * iri.rgb, vec3(0.0));
    iri2.rgb = max(m * iri2.rgb, vec3(0.0));
  } else {
    base.rgb = max(u_featherPal[2] * base.rgb, vec3(0.0));
    tip.rgb = max(u_featherPal[2] * tip.rgb, vec3(0.0));
    iri.rgb = max(u_featherPal[3] * iri.rgb, vec3(0.0));
    iri2.rgb = max(u_featherPal[3] * iri2.rgb, vec3(0.0));
  }
  vec4 localPos = vec4(transformed, 1.0);
  vec3 localNorm = objectNormal;
  if (u_skinningEnabled == 1) {
    ivec4 j = clamp(ivec4(a_joints + 0.5), ivec4(0), ivec4(MAX_SKIN_JOINTS - 1));
    mat4 skinMat =
      a_weights.x * u_jointMatrices[j.x] +
      a_weights.y * u_jointMatrices[j.y] +
      a_weights.z * u_jointMatrices[j.z] +
      a_weights.w * u_jointMatrices[j.w];
    mat3 skin3 = mat3(skinMat);
    localPos = skinMat * localPos;
    localNorm = skin3 * localNorm;
    fIriN = skin3 * fIriN;
  }
  FeatherDeformed o;
  o.position = localPos.xyz;
  o.normal = localNorm;
  o.iriNormal = fIriN;
  o.base = base.rgb;
  o.tip = tip.rgb;
  o.iri = iri.rgb;
  o.iri2 = iri2.rgb;
  o.baseIriStrength = base.a;
  o.loose = fLoose;
  o.cover = fCover;
  o.rend = fRand;
  o.channel = fChannel;
  o.liftAngle = fAng;
  return o;
}
`;

export const FEATHER_VERTEX_SHADER = `#version 300 es
precision highp float;
${SKINNING_UBO_CHUNK}
${FEATHER_VERTEX_UNIFORMS}
${FEATHER_DEFORM_CHUNK}
out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec3 v_iriNormal;
out vec2 v_uv;
out vec4 v_shadowCoord;
out vec4 v_base;
out vec4 v_tip;
out vec4 v_iri;
out vec4 v_iri2;
out vec4 v_fdata;

void main() {
  FeatherDeformed f = featherDeform();
  vec4 worldPos = u_model * vec4(f.position, 1.0);
  vec3 wn = normalize(u_normalMatrix * f.normal);
  vec3 inrm = normalize(u_normalMatrix * f.iriNormal);
  v_worldPos = worldPos.xyz;
  v_worldNormal = wn;
  v_iriNormal = inrm;
  v_uv = a_texcoord;
  v_base = vec4(f.base, f.baseIriStrength);
  v_tip = vec4(f.tip, f.loose);
  v_iri = vec4(f.iri, a_featherIri.w);
  v_iri2 = vec4(f.iri2, f.cover);
  v_fdata = vec4(f.rend, f.channel, f.liftAngle, f.loose);
  v_shadowCoord = u_lightViewProjection * vec4(worldPos.xyz + wn * u_shadowNormalBias, 1.0);
  gl_Position = u_viewProjection * worldPos;
}
`;

export const FEATHER_SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;
${SKINNING_UBO_CHUNK}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;
layout(location = 7) in vec4 a_featherRoot;
layout(location = 8) in vec4 a_featherHinge;
layout(location = 9) in vec4 a_featherData;
uniform mat4 u_model;
uniform mat4 u_lightViewProjection;
uniform int u_skinningEnabled;
uniform vec4 u_featherParams;
uniform float u_featherLift[8];
uniform vec4 u_featherWing;
uniform vec4 u_featherWingOut;
uniform vec3 u_featherPivot;
uniform vec3 u_featherSpan;
uniform vec3 u_featherChord;
out vec3 v_worldPos;
out vec2 v_uv;

vec3 featherRot(vec3 v, vec3 k, float c, float s) {
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}
vec3 featherWingSwing(vec3 v, bool right) {
  vec2 a = right
    ? vec2(u_featherWingOut.z, -u_featherWingOut.w)
    : vec2(-u_featherWingOut.x, u_featherWingOut.y);
  vec3 m = vec3(right ? -1.0 : 1.0, 1.0, 1.0);
  v = featherRot(v, u_featherSpan * m, cos(a.y), sin(a.y));
  return featherRot(v, u_featherChord * m, cos(a.x), sin(a.x));
}
void main() {
  float fRand = a_featherRoot.w;
  float fRawCoord = a_featherHinge.w;
  float fCoord = clamp(fRawCoord, 0.0, 1.0) * 7.0;
  int fI = int(min(floor(min(fCoord, 6.0)), 6.0));
  float fWave = mix(u_featherLift[fI], u_featherLift[fI + 1], fCoord - float(fI));
  float fGain = a_featherData.x;
  float fChannel = a_featherData.y;
  float fAng = fGain * (u_featherParams.x + fWave) * (0.6 + 0.8 * fRand);
  if (fChannel > 0.5 && fChannel < 1.5) fAng += u_featherParams.y;
  if (fChannel > 1.5 && fChannel < 2.5) fAng += u_featherParams.z;
  bool fRest = fRawCoord > 1.5 && fRawCoord < 3.5;
  bool fReal = fRawCoord > 3.5;
  bool fRight = (fRawCoord > 2.5 && fRawCoord < 3.5) || fRawCoord > 4.5;
  float fSpread = fRight ? u_featherWing.y : u_featherWing.x;
  float fUnfold = smoothstep(0.03, 0.35, fSpread);
  float fBeat = 1.0 - smoothstep(1.2, 1.6, fSpread);
  if (fRest) fAng += (fRight ? u_featherWing.w : u_featherWing.z) * (0.5 + fRand);
  float fC = cos(fAng);
  float fS = sin(fAng);
  vec3 root = a_featherRoot.xyz;
  vec3 hinge = a_featherHinge.xyz;
  vec3 normal = normalize(a_normal);
  vec3 transformed = fChannel > 3.5
    ? a_position + normal * max(fAng, -0.1) * 0.05
    : root + featherRot(a_position - root, hinge, fC, fS);
  if (fRest) {
    vec3 fPivot = vec3(fRight ? -u_featherPivot.x : u_featherPivot.x, u_featherPivot.yz);
    transformed = fPivot + featherWingSwing(transformed - fPivot, fRight);
    transformed = mix(transformed, root - normal * 0.03, fUnfold);
  }
  if (fReal) transformed = mix(root, transformed, fUnfold * fBeat);
  vec4 localPos = vec4(transformed, 1.0);
  if (u_skinningEnabled == 1) {
    ivec4 j = clamp(ivec4(a_joints + 0.5), ivec4(0), ivec4(MAX_SKIN_JOINTS - 1));
    mat4 skinMat =
      a_weights.x * u_jointMatrices[j.x] +
      a_weights.y * u_jointMatrices[j.y] +
      a_weights.z * u_jointMatrices[j.z] +
      a_weights.w * u_jointMatrices[j.w];
    localPos = skinMat * localPos;
  }
  vec4 worldPos = u_model * localPos;
  v_worldPos = worldPos.xyz;
  v_uv = a_texcoord;
  gl_Position = u_lightViewProjection * worldPos;
}
`;
