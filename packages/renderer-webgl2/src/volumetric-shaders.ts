import { LINEAR_DEPTH_CHUNK, OCT_NORMAL_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 shaders for Shadow-Coupled Volumetric Sun Shafts (God Rays), Height/Distance Fog,
 * Local Fog Volumes, Depth-Bilateral Upsample, and Screen-Space Contact Shadows (ADR-0020).
 */

export const VOLUMETRIC_DEPTH_HALF_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_sceneDepth;
uniform vec2 u_fullSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
${LINEAR_DEPTH_CHUNK}
void main() {
  ivec2 maxCoord = max(ivec2(u_fullSize) - ivec2(1), ivec2(0));
  ivec2 coord = clamp(ivec2(floor(v_uv * u_fullSize)), ivec2(0), maxCoord);
  float rawDepth = texelFetch(u_sceneDepth, coord, 0).r;
  float linZ = linearizeSceneDepth(rawDepth, u_cameraNearFar, u_isOrtho);
  float normZ = clamp(linZ / max(u_cameraNearFar.y, 1.0), 0.0, 1.0);
  outColor = vec4(normZ, rawDepth, 0.0, 1.0);
}
`;

export const VOLUMETRIC_RAYMARCH_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

const int MAX_LOCAL_VOLUMES = 4;
const float PI = 3.14159265359;

uniform sampler2D u_depthHalf;
uniform sampler2D u_shadowMap;

uniform mat4 u_invViewProjection;
uniform vec3 u_cameraPos;
uniform vec2 u_cameraNearFar;
uniform vec4 u_viewRow2;

uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec3 u_fogColor;

uniform int u_shadowEnabled;
uniform mat4 u_lightViewProjection;
uniform int u_csmCascadeCount;
uniform mat4 u_csmMatrices[4];
uniform vec4 u_csmSplits;
uniform float u_shadowBias;

uniform float u_density;
uniform float u_baseHeight;
uniform float u_heightFalloff;
uniform float u_heightFloor;
uniform float u_maxDistance;
uniform float u_farHazeDensity;
uniform float u_sunScattering;
uniform float u_ambientIntensity;
uniform vec3 u_anisotropy;
uniform float u_nearBoost;
uniform int u_steps;

uniform int u_volCount;
uniform vec4 u_volCenterShape[MAX_LOCAL_VOLUMES];
uniform vec4 u_volHalfExtentsSoft[MAX_LOCAL_VOLUMES];
uniform vec2 u_volScale[MAX_LOCAL_VOLUMES];
uniform vec3 u_volTint[MAX_LOCAL_VOLUMES];

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.001);
  return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

float sampleHardShadow(vec3 p) {
  if (u_shadowEnabled == 0) return 1.0;
  float bias = max(u_shadowBias * 1.6, 0.0012);
  if (u_csmCascadeCount > 1) {
    float viewZ = -dot(vec4(p, 1.0), u_viewRow2);
    int c = u_csmCascadeCount - 1;
    if (viewZ <= u_csmSplits.x) c = 0;
    else if (u_csmCascadeCount > 1 && viewZ <= u_csmSplits.y) c = 1;
    else if (u_csmCascadeCount > 2 && viewZ <= u_csmSplits.z) c = 2;
    vec4 sc = u_csmMatrices[c] * vec4(p, 1.0);
    vec3 proj = sc.xyz / max(sc.w, 0.0001);
    proj = proj * 0.5 + 0.5;
    if (proj.x <= 0.004 || proj.x >= 0.996 || proj.y <= 0.004 || proj.y >= 0.996 || proj.z <= 0.0 || proj.z >= 1.0) {
      return 1.0;
    }
    vec2 texel = 1.0 / vec2(textureSize(u_shadowMap, 0));
    vec2 origin = vec2(float(c & 1), float((c >> 1) & 1)) * 0.5;
    vec2 uv = clamp(origin + proj.xy * 0.5, origin + texel, origin + vec2(0.5) - texel);
    return (proj.z - bias * (1.0 + float(c) * 0.35)) > texture(u_shadowMap, uv).r ? 0.0 : 1.0;
  }
  vec4 sc = u_lightViewProjection * vec4(p, 1.0);
  vec3 proj = sc.xyz / max(sc.w, 0.0001);
  proj = proj * 0.5 + 0.5;
  if (proj.x <= 0.003 || proj.x >= 0.997 || proj.y <= 0.003 || proj.y >= 0.997 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  return (proj.z - bias) > texture(u_shadowMap, proj.xy).r ? 0.0 : 1.0;
}

void main() {
  vec2 depthSample = texture(u_depthHalf, v_uv).rg;
  float rawDepth = depthSample.g;

  vec4 farClip = u_invViewProjection * vec4(v_uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 farWorld = farClip.xyz / max(abs(farClip.w), 1e-5);
  vec3 rayVec = farWorld - u_cameraPos;
  vec3 rd = normalize(rayVec);

  float hitDist = u_cameraNearFar.y;
  if (rawDepth < 0.9998) {
    vec4 hitClip = u_invViewProjection * vec4(v_uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec3 hitWorld = hitClip.xyz / max(abs(hitClip.w), 1e-5);
    hitDist = length(hitWorld - u_cameraPos);
  }

  vec3 sunL = normalize(u_sunDir);
  float cosTheta = dot(rd, sunL);
  float hgDual = mix(henyeyGreenstein(cosTheta, u_anisotropy.x), henyeyGreenstein(cosTheta, u_anisotropy.y), 0.35);
  float phase = min(hgDual * PI, u_anisotropy.z);

  int steps = clamp(u_steps, 0, 48);
  float maxD = min(hitDist, u_maxDistance);
  float jit = ign(gl_FragCoord.xy);
  float t0 = 0.0;
  vec3 acc = vec3(0.0);
  float T = 1.0;

  for (int i = 0; i < 48; i++) {
    if (i >= steps) break;
    float f = (float(i) + 1.0) / float(steps);
    float t1 = maxD * f * (0.35 + 0.65 * f);
    float dt = max(t1 - t0, 0.0);
    float tm = t0 + dt * (0.25 + 0.5 * jit);
    vec3 p = u_cameraPos + rd * tm;

    float h = max(p.y - u_baseHeight, 0.0);
    float hShape = mix(u_heightFloor, 1.0, exp(-h / max(u_heightFalloff, 0.25)));
    float localMult = 1.0;
    float ambScale = 1.0;
    vec3 volTint = vec3(1.0);

    for (int v = 0; v < MAX_LOCAL_VOLUMES; v++) {
      if (v >= u_volCount) break;
      vec3 rel = p - u_volCenterShape[v].xyz;
      vec3 he = max(u_volHalfExtentsSoft[v].xyz, vec3(0.05));
      float soft = max(u_volHalfExtentsSoft[v].w, 0.05);
      float inside = 0.0;
      if (u_volCenterShape[v].w > 0.5) {
        inside = 1.0 - smoothstep(1.0 - soft, 1.0, length(rel / he));
      } else {
        vec3 q = abs(rel) / he;
        inside = 1.0 - smoothstep(1.0 - soft, 1.0, max(q.x, max(q.y, q.z)));
      }
      if (inside > 0.001) {
        localMult = max(localMult, mix(1.0, u_volScale[v].x, inside));
        ambScale = min(ambScale, mix(1.0, u_volScale[v].y, inside));
        volTint = mix(volTint, u_volTint[v], inside * 0.72);
      }
    }

    float nearF = mix(u_nearBoost, 1.0, smoothstep(5.0, max(u_maxDistance * 0.62, 12.0), tm));
    float sigma = u_density * hShape * localMult;
    float vis = sampleHardShadow(p);
    vec3 sunIn = u_sunColor * (u_sunIntensity * u_sunScattering * phase * nearF * vis) * volTint;
    vec3 ambIn = u_fogColor * (u_ambientIntensity * ambScale) * volTint;
    float Ti = exp(-sigma * dt);
    acc += T * (sunIn + ambIn) * (1.0 - Ti);
    T *= Ti;
    t0 = t1;
    if (T < 0.02) break;
  }

  // Analytic far-haze tail beyond maxDistance (also provides zero-step analytic height fog)
  float startFar = steps > 0 ? maxD : 0.0;
  float farRem = max(hitDist - startFar, 0.0);
  if (farRem > 0.01 && (u_farHazeDensity > 0.001 || steps == 0)) {
    float span = min(farRem, 130.0);
    float midH = max((u_cameraPos + rd * (startFar + span * 0.5)).y - u_baseHeight, 0.0);
    float hFac = mix(u_heightFloor, 1.0, exp(-midH / max(u_heightFalloff, 0.25)));
    float mult = steps == 0 ? 1.0 : u_farHazeDensity;
    float Tfar = exp(-u_density * mult * hFac * span);
    vec3 farCol = u_fogColor * (0.52 + u_ambientIntensity) + u_sunColor * (u_sunIntensity * 0.14 * phase);
    acc += T * farCol * (1.0 - Tfar);
    T *= Tfar;
  }

  outColor = vec4(max(acc, vec3(0.0)), clamp(T, 0.0, 1.0));
}
`;

export const VOLUMETRIC_BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_volTex;
uniform sampler2D u_depthHalf;
uniform vec2 u_texelDirection;
uniform float u_depthTolerance;
uniform float u_cameraFar;

void main() {
  vec4 center = texture(u_volTex, v_uv);
  float zc = texture(u_depthHalf, v_uv).r * u_cameraFar;
  float invSigmaZ = 1.0 / max(u_depthTolerance * u_depthTolerance * 0.22, 0.001);

  vec4 acc = center;
  float wSum = 1.0;

  for (int i = -3; i <= 3; i++) {
    if (i == 0) continue;
    vec2 uv = clamp(v_uv + u_texelDirection * float(i), vec2(0.001), vec2(0.999));
    float zs = texture(u_depthHalf, uv).r * u_cameraFar;
    float dz = abs(zs - zc) / max(zc, 0.25);
    float wd = exp(-(dz * dz) * invSigmaZ);
    float ws = exp(-float(i * i) * 0.19);
    float w = ws * wd;
    acc += texture(u_volTex, uv) * w;
    wSum += w;
  }

  outColor = acc / max(wSum, 1e-4);
}
`;

export const VOLUMETRIC_COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneDepth;
uniform sampler2D u_sceneSurface;
uniform sampler2D u_volTex;
uniform sampler2D u_depthHalf;

uniform mat4 u_viewProjection;
uniform mat4 u_invViewProjection;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform vec2 u_halfTexelSize;

uniform int u_volEnabled;
uniform int u_debugView;

uniform int u_contactShadowsEnabled;
uniform int u_hasSurfaceTex;
uniform vec3 u_sunDir;
uniform float u_contactLength;
uniform float u_contactIntensity;
uniform float u_contactMaxDistance;
uniform float u_contactThickness;

${LINEAR_DEPTH_CHUNK}
${OCT_NORMAL_CHUNK}

float evaluateContactShadow(vec3 worldPos, vec3 N, float linZ, vec3 sunL) {
  float ndotl = dot(N, sunL);
  float maxDist = max(0.1, u_contactMaxDistance);
  float baseThick = max(1e-4, u_contactThickness);
  float scale = baseThick / 0.14;
  if (ndotl <= 0.06 || linZ > maxDist) return 0.0;
  float distFade = 1.0 - smoothstep(maxDist * (24.0 / 42.0), maxDist, linZ);
  float facingFade = smoothstep(0.06, 0.28, ndotl);
  float stepLen = u_contactLength / 10.0;
  vec3 startPos = worldPos + vec3(0.0, 0.022 * scale, 0.0) + N * (0.015 * scale);
  float maxOcc = 0.0;

  for (int i = 1; i <= 10; i++) {
    float dist = stepLen * float(i);
    vec3 sp = startPos + sunL * dist;
    vec4 clip = u_viewProjection * vec4(sp, 1.0);
    if (clip.w <= 0.001) continue;
    vec3 ndc = clip.xyz / clip.w;
    vec2 suv = ndc.xy * 0.5 + 0.5;
    if (suv.x < 0.005 || suv.x > 0.995 || suv.y < 0.005 || suv.y > 0.995) break;
    float rayLin = linearizeSceneDepth(ndc.z * 0.5 + 0.5, u_cameraNearFar, u_isOrtho);
    float bufRaw = texture(u_sceneDepth, suv).r;
    if (bufRaw >= 0.9998) continue;
    float bufLin = linearizeSceneDepth(bufRaw, u_cameraNearFar, u_isOrtho);
    float diff = rayLin - bufLin;
    float thickness = baseThick + linZ * 0.006;
    float minDiff = 0.014 * scale;
    float softDiff = 0.04 * scale;
    if (diff > minDiff && diff < thickness) {
      float falloff = 1.0 - float(i) / 11.0;
      float soft = smoothstep(minDiff, softDiff, diff) * (1.0 - smoothstep(thickness * 0.55, thickness, diff));
      maxOcc = max(maxOcc, falloff * soft);
    }
  }

  return clamp(maxOcc * distFade * facingFade, 0.0, 1.0);
}

void main() {
  vec4 sceneSample = texture(u_sceneColor, v_uv);
  vec3 col = sceneSample.rgb;
  float rawDepth = texture(u_sceneDepth, v_uv).r;
  float zc = linearizeSceneDepth(rawDepth, u_cameraNearFar, u_isOrtho);

  if (u_contactShadowsEnabled == 1 && u_hasSurfaceTex == 1 && rawDepth < 0.9998) {
    vec4 hitClip = u_invViewProjection * vec4(v_uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec3 worldPos = hitClip.xyz / max(abs(hitClip.w), 1e-5);
    vec3 N = decodeOctNormal(texture(u_sceneSurface, v_uv).rg);
    float occ = evaluateContactShadow(worldPos, N, zc, normalize(u_sunDir));
    col *= mix(1.0, 1.0 - u_contactIntensity, occ);
  }

  if (u_volEnabled == 1) {
    // 4-tap depth-bilateral upsample eliminating bright/dark halos around pillar silhouettes
    vec2 baseUv = clamp(v_uv, u_halfTexelSize * 0.5, vec2(1.0) - u_halfTexelSize * 0.5);
    vec2 offsets[4] = vec2[4](
      vec2(-0.5, -0.5),
      vec2( 0.5, -0.5),
      vec2(-0.5,  0.5),
      vec2( 0.5,  0.5)
    );
    vec4 volAcc = vec4(0.0);
    float wSum = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 rawSuv = clamp(baseUv + offsets[i] * u_halfTexelSize, vec2(0.001), vec2(0.999));
      vec2 suv = (floor(rawSuv / u_halfTexelSize) + 0.5) * u_halfTexelSize;
      float zh = texture(u_depthHalf, suv).r * u_cameraNearFar.y;
      float w = 1.0 / (0.015 + abs(zh - zc) / max(zc, 0.25));
      volAcc += texture(u_volTex, suv) * w;
      wSum += w;
    }
    vec4 vol = volAcc / max(wSum, 1e-4);
    if (u_debugView == 1) {
      outColor = vec4(vol.rgb, 1.0);
      return;
    }
    col = col * clamp(vol.a, 0.0, 1.0) + vol.rgb;
  }

  outColor = vec4(max(col, vec3(0.0)), sceneSample.a);
}
`;
